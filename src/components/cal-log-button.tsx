"use client";

import { useState, useTransition } from "react";
import { Check } from "lucide-react";
import { logCalendarEvent } from "@/app/actions/calendar";
import type { Lang } from "@/lib/i18n";

export function CalLogButton(p: { contactId: string; uid: string; start: string; title: string; type: string; lang: Lang }) {
  const [done, setDone] = useState(false);
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();
  if (done) return <span className="flex items-center gap-1 text-xs text-emerald-700"><Check size={14} /> {p.lang === "it" ? "Registrado" : "Logged"}</span>;
  return (
    <button
      disabled={pending}
      title={err}
      onClick={() => start(async () => { const r = await logCalendarEvent(p); if ("error" in r && r.error) setErr(r.error); else setDone(true); })}
      className="shrink-0 rounded-lg bg-brand-600 px-2.5 py-1.5 text-xs font-medium text-white disabled:opacity-50"
    >{err ? "!" : p.lang === "it" ? "Registrar" : "Log it"}</button>
  );
}
