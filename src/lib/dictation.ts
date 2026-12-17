"use client";
// One dictation engine for every box in the CRM.
// 1) The browser's own speech recognition (Chrome, Edge, Safari): free, live, words appear as you talk.
// 2) Where the browser has none (Firefox), Whisper runs inside the browser (same engine as Record
//    meeting): tap to talk, tap to stop, then it types. Private, nothing leaves the device.
// Whatever is heard goes through cleanDictation (spoken punctuation, capitals, spacing).

import { boxKindOf, cleanDictation, type DictLang } from "@/lib/dictation-clean";

export type Box = HTMLInputElement | HTMLTextAreaElement;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Recognition = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const speechCtor = (): (new () => Recognition) | null => (typeof window === "undefined" ? null : ((window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition ?? null));
export const canRecord = () => typeof window !== "undefined" && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined";
export const dictationAvailable = () => !!speechCtor() || canRecord();

const LANG_KEY = "mc-dictate-lang";
/** The rep's spoken language: their last choice on the mic, else the CRM language. */
export function dictLang(uiLang: string): DictLang {
  try {
    const v = localStorage.getItem(LANG_KEY);
    if (v === "en" || v === "it" || v === "es") return v;
  } catch {}
  return uiLang === "it" ? "it" : "en";
}
export function setDictLang(l: DictLang) {
  try { localStorage.setItem(LANG_KEY, l); } catch {}
}

/** Puts heard text into the box at the cursor, tidied, so React-controlled boxes see it too. */
export function insertDictation(el: Box, raw: string, lang: DictLang) {
  if (!el || !raw.trim()) return;
  let start = el.value.length, end = el.value.length;
  try {
    if (el.selectionStart != null && el.selectionEnd != null) { start = el.selectionStart; end = el.selectionEnd; }
  } catch { /* email boxes have no cursor position */ }
  const kind = boxKindOf(el);
  const before = el.value.slice(0, start);
  let piece = cleanDictation(raw, { lang, kind, before });
  if (!piece) return;
  if (kind === "email" || kind === "tel" || kind === "url" || kind === "number") piece = piece.trim();
  const next = el.value.slice(0, start) + piece + el.value.slice(end);
  const max = el.maxLength > 0 ? el.maxLength : Infinity;
  const value = next.length > max ? next.slice(0, max) : next;
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  const caret = Math.min(start + piece.length, value.length);
  try { el.setSelectionRange(caret, caret); } catch {}
}

export type Session = { stop: () => void };
export type Hooks = {
  onInterim?: (text: string) => void;
  onFinal: (text: string) => void;
  onState?: (s: "listening" | "typing" | "idle", info?: string) => void;
  onError?: (msg: string) => void;
};

/** Starts listening. Returns a handle; call stop() to finish. */
export function startDictation(lang: DictLang, h: Hooks): Session | null {
  const Ctor = speechCtor();
  if (Ctor) return startLive(Ctor, lang, h);
  if (canRecord()) return startWhisper(lang, h);
  return null;
}

function startLive(Ctor: new () => Recognition, lang: DictLang, h: Hooks): Session {
  const r = new Ctor();
  r.lang = lang === "it" ? "es-PE" : lang === "es" ? "es-US" : "en-US";
  r.continuous = true;
  r.interimResults = true;
  let stopped = false;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  r.onresult = (e: any) => {
    let interim = "";
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const t = e.results[i][0].transcript;
      if (e.results[i].isFinal) h.onFinal(t);
      else interim += t;
    }
    h.onInterim?.(interim);
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  r.onerror = (e: any) => {
    const code = e?.error;
    if (code === "no-speech" || code === "aborted") return;
    h.onError?.(code === "not-allowed" || code === "service-not-allowed" ? "mic" : String(code || "error"));
  };
  r.onend = () => { h.onInterim?.(""); h.onState?.("idle"); stopped = true; };
  r.start();
  h.onState?.("listening");
  return { stop: () => { if (!stopped) { try { r.stop(); } catch { h.onState?.("idle"); } } } };
}

function startWhisper(lang: DictLang, h: Hooks): Session {
  let rec: MediaRecorder | null = null;
  let stream: MediaStream | null = null;
  let cancelled = false;
  const chunks: Blob[] = [];
  navigator.mediaDevices.getUserMedia({ audio: true }).then((s) => {
    stream = s;
    if (cancelled) { s.getTracks().forEach((t) => t.stop()); h.onState?.("idle"); return; }
    rec = new MediaRecorder(s);
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = async () => {
      stream?.getTracks().forEach((t) => t.stop());
      if (!chunks.length) { h.onState?.("idle"); return; }
      h.onState?.("typing");
      try {
        const { decodeTo16k, stripLangMarks, transcribeOnDevice } = await import("@/lib/whisper");
        const audio = await decodeTo16k(new Blob(chunks, { type: rec?.mimeType || "audio/webm" }));
        // Whisper hears English, Italian and Spanish by itself (Auto), whatever the switch says.
        const text = stripLangMarks(await transcribeOnDevice(audio, null, (p) => {
          if (p.stage === "download") h.onState?.("typing", `${Math.round(p.percent)}%`);
        }));
        h.onFinal(text);
      } catch (err) {
        h.onError?.(String((err as Error)?.message || err));
      }
      h.onState?.("idle");
    };
    rec.start();
    h.onState?.("listening");
  }).catch(() => { h.onError?.("mic"); h.onState?.("idle"); });
  return {
    stop: () => {
      cancelled = true;
      if (rec && rec.state !== "inactive") rec.stop();
    },
  };
}
