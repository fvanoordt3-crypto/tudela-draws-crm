"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Flashlight, RectangleHorizontal, RectangleVertical, RotateCcw, X } from "lucide-react";
import { CRISP_MIN, cardReady, crispness, glareShare, lookForCard, movement } from "@/lib/card-detect";
import { warmCardReader } from "@/lib/card-reader";

/**
 * Full-screen camera with a card-shaped frame in the middle, like the passport
 * scan at an airline check-in. The rep lines the card up in the frame; when the
 * camera sees the card, steady and sharp, it says "Hold still", scans, and takes
 * the photo by itself. Then the same for the back (optional). The shutter button
 * still works for a card it can't spot. Only what is inside the frame is kept,
 * at the camera's full detail, so the reader sees big, sharp letters.
 */
type Side = "front" | "back";
const CARD = 3.5 / 2; // US business card, 3.5 x 2 inches
const MARGIN = 0.05; // keep a little around the frame in case the card is held slightly large

export function CardCamera({ lang, onDone, onCancel, onUnavailable }: {
  lang: "en" | "it";
  onDone: (sides: Blob[]) => void;
  onCancel: () => void;
  /** No camera here (or permission refused): fall back to the phone's own camera screen. */
  onUnavailable: () => void;
}) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const video = useRef<HTMLVideoElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const [ready, setReady] = useState(false);
  const [side, setSide] = useState<Side>("front");
  const [shots, setShots] = useState<{ blob: Blob; url: string }[]>([]);
  const [vertical, setVertical] = useState(false);
  const [torch, setTorch] = useState<boolean | null>(null); // null: this camera has no light
  const [flash, setFlash] = useState(false);

  useEffect(() => {
    let stopped = false;
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("no camera");
        const s = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: "environment" }, width: { ideal: 3840 }, height: { ideal: 2160 } },
        });
        if (stopped) { s.getTracks().forEach((t) => t.stop()); return; }
        stream.current = s;
        const track = s.getVideoTracks()[0];
        // Keep focusing on the card as it moves (where the phone allows it).
        track.applyConstraints({ advanced: [{ focusMode: "continuous" } as MediaTrackConstraintSet] }).catch(() => {});
        const caps = (track.getCapabilities?.() ?? {}) as MediaTrackCapabilities & { torch?: boolean };
        if (caps.torch) setTorch(false);
        if (video.current) { video.current.srcObject = s; await video.current.play().catch(() => {}); }
        setReady(true);
      } catch {
        if (!stopped) unavailable.current();
      }
    })();
    return () => { stopped = true; stream.current?.getTracks().forEach((t) => t.stop()); };
  }, []);


  const urls = useRef<string[]>([]);
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);
  const unavailable = useRef(onUnavailable);
  unavailable.current = onUnavailable;

  const toggleTorch = async () => {
    const track = stream.current?.getVideoTracks()[0];
    if (!track || torch === null) return;
    try { await track.applyConstraints({ advanced: [{ torch: !torch } as MediaTrackConstraintSet] }); setTorch(!torch); } catch { setTorch(null); }
  };

  /** The frame's rectangle on screen. */
  const frame = useCallback(() => {
    const el = box.current;
    const cw = el?.clientWidth ?? 360, ch = el?.clientHeight ?? 640;
    const aspect = vertical ? 1 / CARD : CARD;
    // Not the whole width: a card filling the screen means the phone is so close that
    // many phones (iPhone Pro models especially) can't focus. At this size the phone
    // sits about 15-20 cm (6-8 in) away, where every camera is sharp.
    let fw = cw * (vertical ? 0.62 : 0.74), fh = fw / aspect;
    if (fh > ch * 0.62) { fh = ch * 0.62; fw = fh * aspect; }
    return { cw, ch, fw, fh, fx: (cw - fw) / 2, fy: (ch - fh) / 2 - ch * 0.04 };
  }, [vertical]);

  /** The frame (plus `margin` around it) in camera pixels. The video fills the screen (cover). */
  const region = useCallback((margin: number) => {
    const v = video.current!;
    const { cw, ch, fw, fh, fx, fy } = frame();
    const s = Math.max(cw / v.videoWidth, ch / v.videoHeight);
    const ox = (cw - v.videoWidth * s) / 2, oy = (ch - v.videoHeight * s) / 2;
    const mx = fw * margin, my = fh * margin;
    const sx = Math.max(0, (fx - mx - ox) / s), sy = Math.max(0, (fy - my - oy) / s);
    const sw = Math.min(v.videoWidth - sx, (fw + 2 * mx) / s), sh = Math.min(v.videoHeight - sy, (fh + 2 * my) / s);
    return { sx, sy, sw, sh, s };
  }, [frame]);

  // Latest values for the detection loop.
  const shotsRef = useRef(shots); shotsRef.current = shots;
  const sideRef = useRef(side); sideRef.current = side;
  const busy = useRef(false);

  const capture = useCallback(async () => {
    const v = video.current;
    if (!v || !v.videoWidth || busy.current) return;
    busy.current = true;
    try {
      const { sx, sy, sw, sh } = region(MARGIN);
      // Take a few frames in half a second and keep the sharpest: one shaky or
      // out-of-focus frame is what makes a card unreadable.
      let canvas: HTMLCanvasElement | null = null, best = -1;
      for (let k = 0; k < 4; k++) {
        if (k) await new Promise((r) => setTimeout(r, 110));
        const c = document.createElement("canvas");
        c.width = Math.round(sw);
        c.height = Math.round(sh);
        const ctx = c.getContext("2d", { willReadFrequently: true })!;
        ctx.drawImage(v, sx, sy, sw, sh, 0, 0, c.width, c.height);
        const score = crispOf(c);
        if (score > best) { best = score; canvas = c; }
      }
      if (!canvas) return;
      const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", 0.95));
      if (!blob) return;
      setFlash(true); setTimeout(() => setFlash(false), 150);
      try { navigator.vibrate?.(40); } catch { /* not on iPhone */ }
      const url = URL.createObjectURL(blob);
      urls.current.push(url);
      const next = [...shotsRef.current, { blob, url }];
      setShots(next);
      if (sideRef.current === "front") {
        setPhase("done");
        // Show "Got it" for a moment, then ask for the back.
        setTimeout(() => { setSide("back"); setPhase("find"); }, 900);
      } else {
        setPhase("done");
        setTimeout(() => finishRef.current(next), 500);
      }
    } finally {
      busy.current = false;
    }
  }, [region]);

  const finish = (list = shots) => {
    stream.current?.getTracks().forEach((t) => t.stop());
    onDone(list.map((s) => s.blob));
  };
  const finishRef = useRef(finish); finishRef.current = finish;
  const retake = () => { setShots([]); setSide("front"); setPhase("find"); };

  // Start the reader while the rep lines up the card, so reading starts at once.
  useEffect(() => { warmCardReader(); }, []);

  // Watch the frame a few times a second: card there, steady, sharp -> "Hold still" -> photo.
  const [phase, setPhase] = useState<"find" | "hold" | "done">("find");
  const [hint, setHint] = useState<"fit" | "steady" | "focus" | "flip">("fit");
  // A reflection on a glossy card: ask the rep to tilt it, and wait a little longer before the photo.
  const [glare, setGlare] = useState(false);
  const phaseRef = useRef(phase); phaseRef.current = phase;
  useEffect(() => {
    if (!ready) return;
    const W = 200;
    const c = document.createElement("canvas");
    const ctx = c.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;
    let prev: Uint8ClampedArray | null = null;
    let steadySince = 0, holdSince = 0, misses = 0;
    // The back must not be taken from the front still in view: wait until the card leaves or changes.
    let armed = sideRef.current === "front";
    let lastSide = sideRef.current;
    let frontLook: Uint8ClampedArray | null = null;
    const tick = () => {
      const v = video.current;
      if (!v || !v.videoWidth || busy.current || phaseRef.current === "done") return;
      const r = region(0.2);
      const H = Math.max(40, Math.round((W * r.sh) / r.sw));
      c.width = W; c.height = H;
      ctx.drawImage(v, r.sx, r.sy, r.sw, r.sh, 0, 0, W, H);
      const px = ctx.getImageData(0, 0, W, H).data;
      const g = new Uint8ClampedArray(W * H);
      for (let i = 0, j = 0; j < g.length; i += 4, j++) g[j] = (px[i] * 3 + px[i + 1] * 6 + px[i + 2]) / 10;
      const moved = prev && prev.length === g.length ? movement(prev, g) : 255;
      prev = g;
      const now = performance.now();
      if (moved > 6) steadySince = now;
      if (sideRef.current !== lastSide) { lastSide = sideRef.current; armed = false; steadySince = now; }
      // Where the frame sits in this small picture (20% margin around it).
      const fx0 = W * (0.2 / 1.4), fy0 = H * (0.2 / 1.4);
      const look = lookForCard(g, W, H, { x0: fx0, y0: fy0, x1: W - fx0, y1: H - fy0 });
      let ok = cardReady(look, moved, now - steadySince);
      const shine = glareShare(g, W, H, { x0: fx0, y0: fy0, x1: W - fx0, y1: H - fy0 }) > 0;
      setGlare(shine);
      // The small picture can't tell soft focus from sharp: check the card at reading size.
      let soft = false;
      if (ok) {
        const full = document.createElement("canvas");
        const fr = region(0);
        full.width = Math.round(fr.sw); full.height = Math.round(fr.sh);
        full.getContext("2d")!.drawImage(v, fr.sx, fr.sy, fr.sw, fr.sh, 0, 0, full.width, full.height);
        soft = crispOf(full) < CRISP_MIN;
        if (soft) ok = false;
      }
      if (sideRef.current === "back" && !armed) {
        if (!frontLook) frontLook = g;
        // Armed once the card leaves the frame, or the picture clearly changes (flipped).
        if ((look.ink < 0.01 && look.sides <= 1) || (frontLook.length === g.length && movement(frontLook, g) > 28)) armed = true;
        else { setHint("flip"); return; }
      }
      if (ok) {
        misses = 0;
        if (phaseRef.current !== "hold") { holdSince = now; setPhase("hold"); }
        // With glare, give the rep 2.5 s to tilt the card away from the light; then take it anyway.
        else if (now - holdSince > (shine ? 2500 : 900)) void capture();
      } else {
        // A single blurry frame doesn't cancel the hold.
        if (phaseRef.current === "hold" && ++misses < 3) return;
        if (phaseRef.current === "hold") setPhase("find");
        setHint(look.ink > 0.012 ? (moved > 6 ? "steady" : soft || look.sharp < 45 ? "focus" : "fit") : "fit");
      }
    };
    const id = setInterval(tick, 120);
    return () => clearInterval(id);
  }, [ready, region, capture]);

  const f = frame();
  const tone = phase === "done" ? "#22c55e" : phase === "hold" ? "#fbbf24" : "#ffffff";
  const corner = "absolute h-7 w-7 transition-colors";
  const message =
    phase === "done" ? (side === "front" && shots.length === 1 ? L("Front saved", "Frente guardado") : L("Got it", "Hecho"))
    : glare && hint !== "flip" ? L("Glare on the card: tilt it a little away from the light", "Reflejo en la tarjeta: inclínala un poco respecto a la luz")
    : phase === "hold" ? L("Hold still… scanning", "Quieto… estoy leyendo")
    : hint === "flip" ? L("Now turn the card over", "Ahora voltea la tarjeta")
    : hint === "steady" ? L("Hold the phone steady", "Mantén quieto el celular")
    : hint === "focus" ? L("Blurry: move the phone a little farther away", "Borroso: aleja un poco el celular")
    : L("Fit the card inside the frame", "Encuadra la tarjeta en el recuadro");
  return createPortal(
    <div className="fixed inset-0 z-[60] flex flex-col bg-black text-white" role="dialog" aria-modal="true">
      <style>{`@keyframes mc-scan{0%{top:4%}50%{top:92%}100%{top:4%}}`}</style>
      <div ref={box} className="relative flex-1 overflow-hidden">
        <video ref={video} playsInline muted autoPlay className="absolute inset-0 h-full w-full object-cover" />
        {/* Dark around the frame, clear inside it */}
        <div className="pointer-events-none absolute overflow-hidden rounded-2xl" style={{ left: f.fx, top: f.fy, width: f.fw, height: f.fh, boxShadow: "0 0 0 100vmax rgba(0,0,0,0.55)" }}>
          <span className={`${corner} left-0 top-0 rounded-tl-2xl border-l-4 border-t-4`} style={{ borderColor: tone }} />
          <span className={`${corner} right-0 top-0 rounded-tr-2xl border-r-4 border-t-4`} style={{ borderColor: tone }} />
          <span className={`${corner} bottom-0 left-0 rounded-bl-2xl border-b-4 border-l-4`} style={{ borderColor: tone }} />
          <span className={`${corner} bottom-0 right-0 rounded-br-2xl border-b-4 border-r-4`} style={{ borderColor: tone }} />
          {phase === "hold" && <span className="absolute inset-x-3 h-0.5 rounded-full bg-amber-300 shadow-[0_0_12px_4px_rgba(251,191,36,0.6)]" style={{ animation: "mc-scan 1.1s ease-in-out infinite" }} />}
          {phase === "done" && <span className="absolute inset-0 flex items-center justify-center bg-emerald-500/20"><span className="rounded-full bg-emerald-500 p-3"><Check size={32} strokeWidth={3} /></span></span>}
        </div>
        <div className="absolute inset-x-0 px-6 text-center" style={{ top: Math.max(12, f.fy - 76) }}>
          <p className="text-lg font-semibold">{side === "front" ? L("Front of the card", "Frente de la tarjeta") : L("Now the back (optional)", "Ahora el reverso (opcional)")}</p>
          <p className="text-sm text-white/80">{L("Hold the phone about 6 in (15 cm) away, in good light. It takes the photo by itself.", "Sostén el celular a unos 15 cm, con buena luz. Toma la foto solo.")}</p>
        </div>
        <div className="absolute inset-x-0 flex justify-center px-6" style={{ top: f.fy + f.fh + 16 }}>
          <span className="rounded-full px-4 py-2 text-sm font-semibold transition-colors" style={{ background: phase === "find" ? "rgba(0,0,0,0.6)" : tone, color: phase === "find" ? "#fff" : "#111" }} aria-live="polite">{message}</span>
        </div>
        {flash && <div className="absolute inset-0 bg-white/70" />}
        {!ready && <p className="absolute inset-x-0 top-1/2 text-center text-sm text-white/80">{L("Opening the camera…", "Abriendo la cámara…")}</p>}
        <div className="absolute right-3 top-[max(12px,env(safe-area-inset-top))] flex gap-2">
          <button type="button" onClick={onCancel} className="rounded-full bg-black/50 p-2.5" aria-label={L("Close", "Cerrar")}><X size={22} /></button>
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 bg-black px-6 pb-[max(20px,env(safe-area-inset-bottom))] pt-4">
        <div className="flex w-28 items-center gap-2">
          {shots[0] ? (
            <button type="button" onClick={retake} className="relative h-12 w-16 overflow-hidden rounded-lg border border-white/40" aria-label={L("Retake", "Repetir")}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={shots[0].url} alt="" className="h-full w-full object-cover" />
              <RotateCcw size={16} className="absolute inset-0 m-auto drop-shadow" />
            </button>
          ) : (
            <button type="button" onClick={() => setVertical((x) => !x)} className="rounded-full bg-white/15 p-2.5" aria-label={vertical ? L("Horizontal card", "Tarjeta horizontal") : L("Vertical card", "Tarjeta vertical")} title={vertical ? L("Horizontal card", "Tarjeta horizontal") : L("Vertical card", "Tarjeta vertical")}>
              {vertical ? <RectangleHorizontal size={20} /> : <RectangleVertical size={20} />}
            </button>
          )}
          {torch !== null && <button type="button" onClick={toggleTorch} className={`rounded-full p-2.5 ${torch ? "bg-amber-400 text-black" : "bg-white/15"}`} aria-label={L("Light", "Luz")}><Flashlight size={20} /></button>}
        </div>
        <button type="button" onClick={() => void capture()} disabled={!ready || phase === "done"} className="flex h-[72px] w-[72px] items-center justify-center rounded-full border-4 border-white disabled:opacity-40" aria-label={L("Take the photo", "Tomar foto")}>
          <span className="h-14 w-14 rounded-full bg-white" />
        </button>
        <div className="flex w-28 justify-end">
          {side === "back" && phase !== "done" && (
            <button type="button" onClick={() => finish()} className="flex items-center gap-1 whitespace-nowrap rounded-full bg-brand-600 px-3 py-2 text-sm font-semibold">
              <Check size={16} /> {L("No back", "Sin reverso")}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** How crisp the card in this picture is (see crispness), measured at reading size. */
function crispOf(src: HTMLCanvasElement): number {
  const w = Math.min(900, src.width), h = Math.max(8, Math.round((src.height * w) / src.width));
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const cx = c.getContext("2d", { willReadFrequently: true })!;
  cx.drawImage(src, 0, 0, w, h);
  const d = cx.getImageData(0, 0, w, h).data;
  const g = new Uint8ClampedArray(w * h);
  for (let i = 0, j = 0; j < g.length; i += 4, j++) g[j] = (d[i] * 3 + d[i + 1] * 6 + d[i + 2]) / 10;
  return crispness(g, w, h);
}
