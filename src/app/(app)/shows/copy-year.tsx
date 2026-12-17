"use client";

import { useState, useTransition } from "react";
import { copyShowsToNextYear } from "@/app/actions/shows";
import { Button } from "@/components/ui";

export function CopyYear({ year, count, lang }: { year: number; count: number; lang: "en" | "it" }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [msg, setMsg] = useState("");
  const [busy, start] = useTransition();
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-dashed border-line bg-white px-4 py-3 text-sm">
      <p className="min-w-0 flex-1">{L(`Start the ${year + 1} calendar from the ${count} shows of ${year}. Same weeks and budgets; you then fix dates and drop what you skip.`, `Prepara el calendario ${year + 1} con las ${count} ferias de ${year}. Mismas semanas y presupuesto; luego corrige las fechas y quita las que no harás.`)}</p>
      <Button size="sm" variant="secondary" disabled={busy} onClick={() => start(async () => { const r = await copyShowsToNextYear(year); setMsg("error" in r ? r.error : r.added ? L(`${r.added} shows added to ${year + 1}.`, `${r.added} ferias agregadas a ${year + 1}.`) : L(`${year + 1} already has them all.`, `${year + 1} ya las tiene todas.`)); })}>{L(`Plan ${year + 1}`, `Planificar ${year + 1}`)}</Button>
      {msg && <p className="w-full text-xs text-muted">{msg}</p>}
    </div>
  );
}
