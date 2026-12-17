"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Camera, Image as ImageIcon, Loader2, Nfc, SwitchCamera, X } from "lucide-react";

/**
 * Full-screen camera that reads a QR code (show badge, business card) as soon as it
 * is in view. Uses the phone's built-in reader where there is one (Android Chrome)
 * and a small free reader that runs on the phone otherwise (iPhone). Nothing is sent
 * anywhere. A photo already on the phone can be read too.
 */
type Detector = { detect: (src: CanvasImageSource) => Promise<{ rawValue: string }[]> };

function nativeDetector(): Detector | null {
  const BD = (globalThis as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => Detector }).BarcodeDetector;
  // Show badges use more than QR: the long stacked PDF417, Data Matrix, Aztec, or a plain barcode.
  try { return BD ? new BD({ formats: ["qr_code", "pdf417", "data_matrix", "aztec", "code_128", "code_39"] }) : null; } catch {
    try { return BD ? new BD({ formats: ["qr_code"] }) : null; } catch { return null; }
  }
}

/** Read a QR code from pixels on a canvas (the free reader). */
async function readCanvas(canvas: HTMLCanvasElement, thorough = true): Promise<string | null> {
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const { decodeCode } = await import("@/lib/qr-image");
  return decodeCode({ data, width, height }, thorough);
}

/** Read the QR code in a photo: full size first, then smaller (the free reader likes ~1000px). */
export async function readQrPhoto(file: Blob): Promise<string | null> {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" } as ImageBitmapOptions);
  const native = nativeDetector();
  if (native) {
    const hit = await native.detect(bmp).catch(() => []);
    if (hit[0]?.rawValue) return hit[0].rawValue;
  }
  for (const max of [1600, 1000, 700]) {
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * scale);
    c.height = Math.round(bmp.height * scale);
    c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
    const text = await readCanvas(c);
    if (text) return text;
  }
  return null;
}

/** Find a QR code on the pages of a PDF (an emailed badge, a digital card saved as PDF): first 5 pages. */
async function readQrPdf(file: Blob): Promise<string | null> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs";
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  for (let n = 1; n <= Math.min(doc.numPages, 5); n++) {
    const page = await doc.getPage(n);
    for (const scale of [2, 3]) {
      const vp = page.getViewport({ scale });
      const c = document.createElement("canvas");
      c.width = Math.round(vp.width); c.height = Math.round(vp.height);
      const ctx = c.getContext("2d", { willReadFrequently: true })!;
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
      await page.render({ canvasContext: ctx, viewport: vp, canvas: c } as Parameters<typeof page.render>[0]).promise;
      const native = nativeDetector();
      const hit = native ? (await native.detect(c).catch(() => []))[0]?.rawValue : null;
      const text = hit || (await readCanvas(c));
      if (text) return text;
    }
  }
  return null;
}

/**
 * A photo (JPEG, PNG, screenshot), a PDF, a contact file (.vcf) or a phone-wallet card (.pkpass):
 * the QR code's text, or the contact card itself as text. For a PDF made as a business card
 * (Canva, Word) with no QR code, its printed text, which the card reader then reads like a card.
 */
export async function readQrFile(file: File): Promise<string | null> {
  const name = file.name.toLowerCase();
  if (/vcard/.test(file.type) || name.endsWith(".vcf")) {
    const text = await file.text();
    return /BEGIN:VCARD/i.test(text) ? text.slice(text.search(/BEGIN:VCARD/i)) : null;
  }
  if (name.endsWith(".pkpass") || file.type === "application/vnd.apple.pkpass") {
    const JSZip = (await import("jszip")).default;
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    const json = await zip.file("pass.json")?.async("string");
    if (!json) return null;
    const { readPassJson } = await import("@/lib/wallet-pass");
    const pass = readPassJson(JSON.parse(json.replace(/^﻿/, "")));
    // A contact card or a card link in the pass's code is exact; else the pass's own details.
    if (pass.code && (/^(BEGIN:VCARD|MECARD:|BIZCARD:|https?:\/\/|www\.)/i.test(pass.code.trim()) || !pass.text)) return pass.code;
    return pass.text || null;
  }
  if (file.type === "application/pdf" || name.endsWith(".pdf")) {
    const code = await readQrPdf(file);
    if (code) return code;
    const { pdfCardText } = await import("@/lib/read-document");
    const text = await pdfCardText(file).catch(() => "");
    return text.split("\n").length >= 2 ? text : null;
  }
  return readQrPhoto(file);
}

/** Every camera on the device (phones: front and back; laptops: built-in and USB). */
async function cameras(): Promise<MediaDeviceInfo[]> {
  try { return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput"); } catch { return []; }
}

/**
 * Is there a picture? Some phones and laptops give a camera that "works" but shows only black:
 * a closed privacy cover, the camera busy in Teams/Zoom, or the browser not allowed to use it in
 * the system settings. Then the rep gets a clear way out instead of a black screen.
 */
function pictureState(v: HTMLVideoElement, probe: HTMLCanvasElement): "ok" | "none" | "black" {
  if (v.readyState < 2 || !v.videoWidth) return "none";
  probe.width = 32; probe.height = 24;
  const ctx = probe.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(v, 0, 0, 32, 24);
  const d = ctx.getImageData(0, 0, 32, 24).data;
  let max = 0, sum = 0;
  for (let i = 0; i < d.length; i += 4) { const g = (d[i] + d[i + 1] + d[i + 2]) / 3; sum += g; if (g > max) max = g; }
  return max < 18 && sum / (d.length / 4) < 8 ? "black" : "ok";
}

export function QrScanner({ lang, onRead, onCancel, onNoCode }: {
  lang: "en" | "it";
  onRead: (text: string) => void;
  onCancel: () => void;
  /** A photo or PDF with no QR code in it: read it as a business card instead. */
  onNoCode?: (image: Blob) => void;
}) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const video = useRef<HTMLVideoElement>(null);
  const pick = useRef<HTMLInputElement>(null);
  const snap = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<"starting" | "looking" | "nocamera" | "black">("starting");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [camList, setCamList] = useState<MediaDeviceInfo[]>([]);
  const [camIdx, setCamIdx] = useState(-1); // -1: the back camera (the phone's choice)
  const [pasted, setPasted] = useState("");
  const done = useRef(false);
  const read = useRef(onRead);
  read.current = onRead;

  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;
    let native = nativeDetector();
    void import("@/lib/barcode-zxing").then((m) => m.warmZxing());
    const canvas = document.createElement("canvas");
    const probe = document.createElement("canvas");
    let frames = 0;
    const started = Date.now();
    let lastPicture = 0;
    setState("starting");
    const finish = (text: string) => {
      if (done.current) return;
      done.current = true;
      try { navigator.vibrate?.(60); } catch { /* iPhone */ }
      read.current(text);
    };
    const tick = async () => {
      if (stopped || done.current) return;
      const v = video.current;
      frames++;
      // Every few frames: is there really a picture? No picture for 4 seconds: say so, keep trying.
      if (v && frames % 5 === 1) {
        const pic = pictureState(v, probe);
        if (pic === "ok") { lastPicture = Date.now(); setState((s) => (s === "nocamera" ? s : "looking")); }
        else if (Date.now() - Math.max(started, lastPicture) > 4000) setState((s) => (s === "nocamera" ? s : "black"));
      }
      if (v && v.readyState >= 2 && v.videoWidth) {
        try {
          // The phone's own reader (Android) when it works; some phones have one that never finds
          // anything, so the free reader runs too, every third frame.
          if (native) {
            const hit = await native.detect(v).catch(() => { native = null; return []; });
            if (hit[0]?.rawValue) return finish(hit[0].rawValue);
          }
          if (!native || frames % 3 === 0) {
            // The middle of the picture, at a size the free reader handles quickly.
            const side = Math.min(v.videoWidth, v.videoHeight) * 0.85;
            const scale = Math.min(1, 720 / side);
            canvas.width = canvas.height = Math.round(side * scale);
            canvas.getContext("2d", { willReadFrequently: true })!.drawImage(v, (v.videoWidth - side) / 2, (v.videoHeight - side) / 2, side, side, 0, 0, canvas.width, canvas.height);
            // Every 4th frame, the slower clean-up passes too (grainy light, dense contact-card codes, phone screens).
            const text = await readCanvas(canvas, frames % 4 === 0);
            if (text) return finish(text);
          }
        } catch { /* next frame */ }
      }
      timer = setTimeout(tick, native ? 120 : 160);
    };
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("no camera");
        const chosen = camIdx >= 0 ? camList[camIdx]?.deviceId : undefined;
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: chosen ? { deviceId: { exact: chosen }, width: { ideal: 1920 }, height: { ideal: 1080 } } : { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        });
        if (stopped) { stream.getTracks().forEach((t) => t.stop()); return; }
        stream.getVideoTracks()[0]?.applyConstraints({ advanced: [{ focusMode: "continuous" } as MediaTrackConstraintSet] }).catch(() => {});
        const v = video.current;
        if (v) {
          v.muted = true;
          v.setAttribute("playsinline", "");
          v.srcObject = stream;
          // Don't wait for play(): on some phones it never settles, which left the screen black.
          void v.play().catch(() => {});
        }
        // Names of the cameras are known only once one is allowed.
        if (!camList.length) void cameras().then((l) => { if (!stopped && l.length > 1) setCamList(l); });
        void tick();
      } catch {
        if (!stopped) setState("nocamera");
      }
    })();
    return () => { stopped = true; if (timer) clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camIdx]);

  const nextCamera = () => setCamIdx((i) => (camList.length ? (i + 1) % camList.length : -1));

  const fromPhoto = async (file: File) => {
    setBusy(true);
    setMsg(L("Reading the file…", "Leyendo el archivo…"));
    try {
      const text = await readQrFile(file).catch(() => null);
      if (text) { done.current = true; onRead(text); return; }
      if (onNoCode && /^image\//.test(file.type)) { done.current = true; onNoCode(file); return; }
      if (onNoCode && (file.type === "application/pdf" || /\.pdf$/i.test(file.name))) {
        const { pdfFirstPageImage } = await import("@/lib/read-document");
        const img = await pdfFirstPageImage(file).catch(() => null);
        if (img) { done.current = true; onNoCode(img); return; }
      }
      setMsg(L("Nothing to read in this file. For a photo, get closer so the code fills more of the picture.", "Nada que leer en el archivo. Para una foto, acércate para que el código llene más la imagen."));
    } finally {
      setBusy(false);
      if (pick.current) pick.current.value = "";
      if (snap.current) snap.current.value = "";
    }
  };

  // NFC business cards (Popl, V1CE, Blinq, Linq, OVOU, Mobilo tap cards, or a phone with a tap card):
  // Android Chrome can read them straight from the back of the phone (Web NFC). Free, on the phone.
  const canNfc = typeof window !== "undefined" && "NDEFReader" in window;
  const nfcStop = useRef<AbortController | null>(null);
  useEffect(() => () => nfcStop.current?.abort(), []);
  const tapNfc = async () => {
    type Rec = { recordType: string; mediaType?: string; encoding?: string; data?: DataView };
    const NDEF = (window as unknown as { NDEFReader: new () => { scan: (o: { signal: AbortSignal }) => Promise<void>; onreading: ((e: { message: { records: Rec[] } }) => void) | null; onreadingerror: (() => void) | null } }).NDEFReader;
    try {
      nfcStop.current?.abort();
      const ac = new AbortController();
      nfcStop.current = ac;
      const reader = new NDEF();
      await reader.scan({ signal: ac.signal });
      setMsg(L("Hold their card (or phone) flat against the back of your phone.", "Apoya su tarjeta (o celular) en la parte de atrás de tu celular."));
      reader.onreadingerror = () => setMsg(L("Couldn't read that tag. Hold it still against the back of the phone.", "Etiqueta no leída. Mantenla quieta en la parte de atrás del celular."));
      reader.onreading = (e) => {
        const texts: string[] = [];
        for (const r of e.message.records) {
          if (!r.data) continue;
          const t = new TextDecoder(r.encoding || "utf-8").decode(r.data);
          if (r.recordType === "url" || r.recordType === "absolute-url") texts.unshift(t);
          else if (r.recordType === "mime" && /vcard/i.test(r.mediaType ?? "")) texts.unshift(t);
          else if (r.recordType === "text") texts.push(t);
        }
        const best = texts.find((t) => /^BEGIN:VCARD/i.test(t.trim())) ?? texts[0];
        if (best) { ac.abort(); done.current = true; onRead(best.trim()); }
        else setMsg(L("This tag holds nothing we can use.", "Esta etiqueta no contiene datos útiles."));
      };
    } catch {
      setMsg(L("NFC is off or not allowed. Turn on NFC in the phone's settings and try again.", "NFC apagado o no permitido. Activa NFC en la configuración e intenta de nuevo."));
    }
  };

  // A link or text pasted by hand (a LinkedIn or Indeed profile link copied on a laptop, a card's text).
  const submitPasted = () => {
    const t = pasted.trim();
    if (!t) return;
    done.current = true;
    onRead(t);
  };

  const hint = state === "starting"
    ? L("Starting the camera… If your phone or browser asks, tap Allow.", "Iniciando la cámara… Si el celular o el navegador lo pide, toca Permitir.")
    : state === "looking"
      ? L("Hold the code inside the square. It reads by itself.", "Mantén el código en el cuadro. Se lee solo.")
      : "";

  return createPortal(
    <div className="fixed inset-0 z-[80] flex flex-col bg-black text-white">
      <div className="flex items-center justify-between px-4 py-3">
        <p className="text-sm font-medium">{L("Scan the QR code (badge, card, phone screen, LinkedIn, wallet card)", "Encuadra el código QR (gafete, tarjeta, pantalla, Instagram, wallet)")}</p>
        <button type="button" onClick={onCancel} aria-label={L("Close", "Cerrar")} className="rounded-full p-2 hover:bg-white/10"><X size={22} /></button>
      </div>
      <div className="relative flex-1 overflow-hidden">
        <video ref={video} playsInline muted autoPlay className="absolute inset-0 h-full w-full object-cover" />
        {state !== "nocamera" && state !== "black" && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="aspect-square w-[70vmin] rounded-3xl border-4 border-white/90 shadow-[0_0_0_100vmax_rgba(0,0,0,0.45)]" />
          </div>
        )}
        {(state === "nocamera" || state === "black") && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center text-sm">
            <p className="max-w-sm">
              {state === "nocamera"
                ? L("The camera can't be used here (not allowed, or no camera). Take a photo of the code instead, or choose a screenshot.", "La cámara no se puede usar aquí (no permitida o no existe). Toma una foto del código, o elige una captura.")
                : L("The camera shows no picture. Check that nothing covers it and that Teams or Zoom isn't using it, or try another camera. You can also take a photo of the code.", "La cámara no muestra imágenes. Revisa que no esté tapada y que Teams o Zoom no la estén usando, o prueba otra cámara. También puedes tomar una foto del código.")}
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              <button type="button" onClick={() => snap.current?.click()} className="inline-flex items-center gap-2 rounded-full bg-white px-4 py-2 font-semibold text-black"><Camera size={16} /> {L("Take a photo of the code", "Fotografía el código")}</button>
              {camList.length > 1 && <button type="button" onClick={nextCamera} className="inline-flex items-center gap-2 rounded-full bg-white/15 px-4 py-2 font-medium hover:bg-white/25"><SwitchCamera size={16} /> {L("Try another camera", "Prueba otra cámara")}</button>}
            </div>
          </div>
        )}
        {camList.length > 1 && state === "looking" && (
          <button type="button" onClick={nextCamera} aria-label={L("Switch camera", "Cambiar cámara")} className="absolute bottom-3 right-3 rounded-full bg-black/50 p-3 hover:bg-black/70"><SwitchCamera size={20} /></button>
        )}
      </div>
      <div className="space-y-2 px-4 py-4 text-center">
        <p className="text-xs text-white/80" role="status">{msg || hint}</p>
        <input ref={pick} type="file" accept="image/*,application/pdf,.pdf,.vcf,text/vcard,text/x-vcard,.pkpass,application/vnd.apple.pkpass" className="hidden" onChange={(e) => e.target.files?.[0] && fromPhoto(e.target.files[0])} />
        <input ref={snap} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => e.target.files?.[0] && fromPhoto(e.target.files[0])} />
        <button type="button" disabled={busy} onClick={() => pick.current?.click()} className="inline-flex items-center gap-2 rounded-full bg-white/15 px-4 py-2 text-sm font-medium hover:bg-white/25 disabled:opacity-50">
          {busy ? <Loader2 size={16} className="animate-spin" /> : <ImageIcon size={16} />} {L("Photo, screenshot, PDF, wallet card or contact file", "Foto, captura, PDF, wallet o archivo de contacto")}
        </button>
        {canNfc && (
          <button type="button" onClick={() => void tapNfc()} className="ml-2 inline-flex items-center gap-2 rounded-full bg-white/15 px-4 py-2 text-sm font-medium hover:bg-white/25">
            <Nfc size={16} /> {L("Tap an NFC card", "Acerca una tarjeta NFC")}
          </button>
        )}
        <form onSubmit={(e) => { e.preventDefault(); submitPasted(); }} className="mx-auto flex max-w-md gap-2">
          <input value={pasted} onChange={(e) => setPasted(e.target.value)} data-no-dictate placeholder={L("…or paste a link (LinkedIn, Indeed, digital card)", "…o pega un enlace (Instagram, LinkedIn, tarjeta digital)")} className="min-w-0 flex-1 rounded-full bg-white/10 px-4 py-2 text-sm text-white placeholder:text-white/50 focus:outline-none focus:ring-2 focus:ring-white/40" />
          <button type="submit" disabled={!pasted.trim()} className="rounded-full bg-white px-4 py-2 text-sm font-semibold text-black disabled:opacity-40">{L("Use", "Usar")}</button>
        </form>
      </div>
    </div>,
    document.body,
  );
}
