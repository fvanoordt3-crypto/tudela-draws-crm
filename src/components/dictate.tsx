"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { Mic, Square } from "lucide-react";
import { useT } from "@/components/i18n-provider";
import { dictLang, dictationAvailable, insertDictation, startDictation, type Session } from "@/lib/dictation";

/** Labelled mic button next to a big notes box. Every other box gets the floating mic (DictateEverywhere). */
export function Dictate({ target }: { target: RefObject<HTMLTextAreaElement | HTMLInputElement | null> }) {
  const { lang } = useT();
  const [supported, setSupported] = useState(false);
  const [on, setOn] = useState(false);
  const rec = useRef<Session | null>(null);
  useEffect(() => setSupported(dictationAvailable()), []);
  // This box has its own button, so the floating mic stays away from it.
  useEffect(() => { target.current?.setAttribute("data-own-dictate", ""); });
  useEffect(() => () => rec.current?.stop(), []);
  if (!supported) return null;

  const toggle = () => {
    if (on) { rec.current?.stop(); return; }
    const spoken = dictLang(lang);
    rec.current = startDictation(spoken, {
      onFinal: (t) => { const el = target.current; if (el) insertDictation(el, t, spoken); },
      onState: (s) => setOn(s !== "idle"),
      onError: () => setOn(false),
    });
  };

  return (
    <button
      type="button"
      onClick={toggle}
      className={`mb-1 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs ${on ? "animate-pulse bg-red-50 text-red-700" : "text-muted hover:bg-stone-100 hover:text-ink"}`}
      aria-pressed={on}
    >
      {on ? <Square size={11} /> : <Mic size={13} />} {on ? "Stop" : lang === "it" ? "Dictar" : "Dictate"}
    </button>
  );
}
