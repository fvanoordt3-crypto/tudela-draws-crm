"use client";

import { useState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import { setSampleResult } from "@/app/actions/samples";
import { SAMPLE_RESULTS } from "@/lib/samples-log";

/** The rep's answer after the tasting and a line of feedback, saved on the spot. */
export function SampleResultCell({ id, result, feedback, lang, canEdit }: { id: string; result: string; feedback: string; lang: "en" | "it"; canEdit: boolean }) {
  const [r, setR] = useState(result);
  const [fb, setFb] = useState(feedback);
  const [saved, setSaved] = useState(feedback);
  const [err, setErr] = useState("");
  const [busy, start] = useTransition();
  const save = (nextR: string, nextFb?: string) => start(async () => {
    setErr("");
    const res = await setSampleResult(id, nextR, nextFb).catch(() => ({ ok: false as const, error: "Not saved." }));
    if (!res.ok) { setErr(res.error); return; }
    if (nextFb !== undefined) setSaved(nextFb);
  });
  if (!canEdit) return <span className="text-xs">{SAMPLE_RESULTS.find((x) => x.value === r)?.[lang]}{fb && <span className="block text-muted">{fb}</span>}</span>;
  return (
    <div className="min-w-[10rem] space-y-1">
      <div className="flex items-center gap-1">
        <select value={r} disabled={busy} aria-label={lang === "it" ? "Resultado" : "Result"} onChange={(e) => { setR(e.target.value); save(e.target.value); }}
          className="w-full rounded-lg border border-line bg-white px-1.5 py-1 text-xs">
          {SAMPLE_RESULTS.map((x) => <option key={x.value} value={x.value}>{x[lang]}</option>)}
        </select>
        {busy && <Loader2 size={13} className="shrink-0 animate-spin text-muted" aria-hidden />}
      </div>
      <input value={fb} onChange={(e) => setFb(e.target.value)} onBlur={() => { if (fb.trim() !== saved.trim()) save(r, fb); }}
        placeholder={lang === "it" ? "¿Qué dijeron?" : "What did they say?"} maxLength={4000}
        className="w-full rounded-lg border border-line bg-white px-1.5 py-1 text-xs" />
      {err && <p className="text-xs text-red-700">{err}</p>}
    </div>
  );
}
