"use client";

import { useState, useTransition } from "react";
import { MapPinCheck } from "lucide-react";
import { logVisit } from "@/app/actions/plan-day";

/** A planned visit: one tap logs it on the account (seen by everyone there) and ticks it off. */
export function VisitDone({ taskId, lang, compact = false }: { taskId: string; lang: "en" | "it"; compact?: boolean }) {
  const [pending, start] = useTransition();
  const [err, setErr] = useState("");
  const label = lang === "it" ? "Visitado" : "Visited";
  return (
    <button
      type="button"
      onClick={() => start(async () => { setErr(""); const r = await logVisit({ taskId }); if (r.error) setErr(r.error); })}
      disabled={pending}
      title={err || (lang === "it" ? "Registrar la visita en la empresa y cerrar" : "Log the visit on the company and tick it off")}
      className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium disabled:opacity-50 ${err ? "border-red-200 bg-red-50 text-red-700" : "border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"}`}
    >
      <MapPinCheck size={13} /> {compact ? null : label}
    </button>
  );
}
