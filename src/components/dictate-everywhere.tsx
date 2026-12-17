"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Mic, Square, Loader2 } from "lucide-react";
import { useT } from "@/components/i18n-provider";
import { DICTATE_TYPES } from "@/lib/dictation-clean";
import { dictLang, dictationAvailable, insertDictation, setDictLang, startDictation, type Box, type Session } from "@/lib/dictation";
import type { DictLang } from "@/lib/dictation-clean";

/** Can this element take dictation? Text boxes and notes, not dates, passwords, checkboxes or locked boxes. */
export function canDictateInto(el: Element | null): el is Box {
  if (!el) return false;
  if (el instanceof HTMLTextAreaElement) { /* ok */ }
  else if (el instanceof HTMLInputElement) { if (!DICTATE_TYPES.has((el.getAttribute("type") || "").toLowerCase())) return false; }
  else return false;
  if (el.readOnly || el.disabled) return false;
  if (el.hasAttribute("data-own-dictate") || el.closest("[data-no-dictate]")) return false;
  return true;
}

const SIZE = 28;

/**
 * Mounted once in the app layout: whatever text box the rep taps, a small mic appears at its right
 * edge. Tap it and talk; words go in at the cursor, tidied (spoken commas/periods, capitals).
 */
export function DictateEverywhere() {
  const { lang } = useT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [ready, setReady] = useState(false);
  const [box, setBox] = useState<Box | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const [state, setState] = useState<"idle" | "listening" | "typing">("idle");
  const [info, setInfo] = useState("");
  const [interim, setInterim] = useState("");
  const [err, setErr] = useState("");
  const [spoken, setSpoken] = useState<DictLang>("en");
  const session = useRef<Session | null>(null);
  const target = useRef<Box | null>(null);
  const busy = state !== "idle";
  const busyRef = useRef(false);
  busyRef.current = busy;

  useEffect(() => { setReady(dictationAvailable()); setSpoken(dictLang(lang)); }, [lang]);

  const stop = useCallback(() => { session.current?.stop(); }, []);

  // Follow focus: show the mic on the text box in use.
  useEffect(() => {
    if (!ready) return;
    const onIn = (e: FocusEvent) => {
      const el = e.target as Element;
      if (el instanceof Element && el.closest("[data-dictate-ui]")) return;
      if (canDictateInto(el)) {
        if (busyRef.current && target.current !== el) session.current?.stop();
        setBox(el);
        setErr("");
      } else if (!busyRef.current) setBox(null);
    };
    const onOut = () => {
      window.setTimeout(() => {
        const a = document.activeElement;
        if (busyRef.current) return;
        if (a instanceof Element && a.closest("[data-dictate-ui]")) return;
        if (!canDictateInto(a)) setBox(null);
      }, 150);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && busyRef.current) session.current?.stop(); };
    document.addEventListener("focusin", onIn);
    document.addEventListener("focusout", onOut);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("focusin", onIn);
      document.removeEventListener("focusout", onOut);
      document.removeEventListener("keydown", onKey);
    };
  }, [ready]);

  // Keep the mic on the box's right edge while pages scroll, pop-ups slide, boxes grow.
  useEffect(() => {
    if (!box) { setPos(null); return; }
    let raf = 0;
    let last = "";
    const tick = () => {
      if (!box.isConnected) { setBox(null); session.current?.stop(); return; }
      const r = box.getBoundingClientRect();
      const tall = box instanceof HTMLTextAreaElement && r.height > SIZE * 1.8;
      const top = tall ? r.bottom - SIZE - 4 : r.top + (r.height - SIZE) / 2;
      const left = r.right - SIZE - 4;
      const visible = r.width > SIZE * 2 && r.bottom > 0 && r.top < window.innerHeight;
      const key = visible ? `${Math.round(top)}:${Math.round(left)}` : "x";
      if (key !== last) { last = key; setPos(visible ? { top, left } : null); }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [box]);

  useEffect(() => () => session.current?.stop(), []);

  const begin = (l: DictLang) => {
    if (!box) return;
    target.current = box;
    setErr("");
    setInterim("");
    session.current = startDictation(l, {
      onInterim: setInterim,
      onFinal: (t) => { const el = target.current; if (el && el.isConnected) insertDictation(el, t, l); },
      onState: (s, i) => { setState(s); setInfo(i ?? ""); if (s === "idle") setInterim(""); },
      onError: (m) => setErr(m === "mic" ? L("Allow the microphone for this site to dictate.", "Permite el micrófono para este sitio para dictar.") : L("Dictation stopped. Tap the mic to try again.", "Dictado interrumpido. Toca el micrófono para intentar de nuevo.")),
    });
    if (!session.current) setErr(L("This browser can't dictate. Try Chrome, Edge or Safari.", "Este navegador no puede dictar. Prueba Chrome, Edge o Safari."));
  };

  const toggle = () => (busy ? stop() : begin(spoken));
  const switchLang = (l: DictLang) => {
    setSpoken(l);
    setDictLang(l);
    if (state === "listening") {
      session.current?.stop();
      window.setTimeout(() => begin(l), 250);
    }
  };

  if (!ready || !box || !pos) return null;
  const keep = (e: React.PointerEvent | React.MouseEvent) => e.preventDefault(); // keep the cursor in the box
  const bubbleTop = pos.top > 90;

  return createPortal(
    <div data-dictate-ui className="pointer-events-none fixed inset-0 z-[70]">
      <button
        type="button"
        onPointerDown={keep}
        onMouseDown={keep}
        onClick={toggle}
        aria-pressed={busy}
        aria-label={busy ? L("Stop dictating", "Detener dictado") : L("Dictate", "Dictar")}
        title={busy ? L("Stop dictating", "Detener dictado") : L("Dictate: tap and talk", "Dictar: toca y habla")}
        style={{ top: pos.top, left: pos.left, width: SIZE, height: SIZE }}
        className={`pointer-events-auto absolute flex items-center justify-center rounded-full border shadow-sm transition-colors ${state === "listening" ? "animate-pulse border-red-200 bg-red-50 text-red-700" : state === "typing" ? "border-brand-200 bg-white text-brand-700" : "border-line bg-white/90 text-stone-500 hover:text-brand-700"}`}
      >
        {state === "listening" ? <Square size={12} /> : state === "typing" ? <Loader2 size={14} className="animate-spin" /> : <Mic size={14} />}
      </button>
      {(busy || err) && (
        <div
          onPointerDown={keep}
          onMouseDown={keep}
          style={{ top: bubbleTop ? undefined : pos.top + SIZE + 6, bottom: bubbleTop ? window.innerHeight - pos.top + 6 : undefined, left: Math.max(8, Math.min(pos.left + SIZE - 280, window.innerWidth - 288)) }}
          className="pointer-events-auto absolute w-[280px] rounded-xl border border-line bg-white p-2.5 text-xs text-stone-700 shadow-lg"
        >
          {err ? (
            <p className="text-red-700">{err}</p>
          ) : state === "typing" ? (
            <p>{L("Typing what you said…", "Escribo lo que dijiste…")} {info}</p>
          ) : (
            <>
              <p className="min-h-[1.25rem] italic text-ink">{interim || L("Listening… talk now.", "Te escucho… habla ahora.")}</p>
              <p className="mt-1 text-muted">{spoken === "es" ? "Di \"coma\", \"punto\", \"signo de interrogación\", \"nueva línea\"." : L("Say \"comma\", \"full stop\", \"question mark\", \"new line\".", "Di \"coma\", \"punto\", \"signo de interrogación\", \"nueva línea\".")}</p>
            </>
          )}
          <div className="mt-2 flex items-center justify-between">
            <span className="text-muted">{L("I speak:", "Hablo:")}</span>
            <span className="flex gap-1">
              {(["en", "it", "es"] as const).map((l) => (
                <button key={l} type="button" onClick={() => switchLang(l)} className={`rounded-full px-2 py-0.5 ${spoken === l ? "bg-brand-600 text-white" : "bg-stone-100 text-stone-600"}`}>
                  {l === "en" ? "English" : l === "it" ? "Español" : "Español"}
                </button>
              ))}
            </span>
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}
