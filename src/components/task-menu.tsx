"use client";

import { myZone } from "@/lib/time-zones";
import { CloseX } from "@/components/modal";
import { DateInput } from "@/components/date-input";
import { useState, useTransition } from "react";
import { CalendarClock } from "lucide-react";
import { dismissTask, rescheduleTask } from "@/app/actions/contacts";
import { localDate, addDays } from "@/lib/dates";

/** Move a task to another day or drop it, right from the My day row. */
export function TaskMenu({ id, lang }: { id: string; lang: "en" | "it" }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState("");
  const [busy, start] = useTransition();
  const run = (f: () => Promise<{ error?: string } | { ok: boolean }>) => start(async () => {
    try {
      const r = await f();
      if ("error" in r && r.error) setMsg(r.error);
      else setOpen(false);
    } catch { setMsg(L("Couldn't save it. Reload and try again.", "No guardado. Recarga e intenta de nuevo.")); }
  });
  const today = localDate(new Date(), myZone());
  if (!open) return (
    <button type="button" onClick={() => { setOpen(true); setMsg(""); }} title={L("Change date or dismiss", "Cambiar fecha o eliminar")} aria-label={L("Change date or dismiss", "Cambiar fecha o eliminar")} className="shrink-0 text-stone-400 hover:text-brand-700">
      <CalendarClock size={16} />
    </button>
  );
  return (
    <span className="flex shrink-0 flex-wrap items-center justify-end gap-1 text-xs">
      <button type="button" disabled={busy} onClick={() => run(() => rescheduleTask(id, addDays(today, 1)))} className="rounded-full border border-line bg-white px-2 py-0.5 hover:text-brand-700">{L("Tomorrow", "Mañana")}</button>
      <button type="button" disabled={busy} onClick={() => run(() => rescheduleTask(id, addDays(today, 7)))} className="rounded-full border border-line bg-white px-2 py-0.5 hover:text-brand-700">{L("+1 week", "+1 semana")}</button>
      <DateInput future size="sm" disabled={busy} value="" onChange={(v) => v && run(() => rescheduleTask(id, v))} lang={lang} label={L("Pick a day", "Elige un día")} placeholder={L("Pick a day", "Elige un día")} clearable={false} />
      <button type="button" disabled={busy} onClick={() => run(() => dismissTask(id))} className="rounded-full border border-line bg-white px-2 py-0.5 text-stone-600 hover:text-red-700">{L("Dismiss", "Eliminar")}</button>
      <CloseX small onClick={() => setOpen(false)} />
      {msg && <span className="basis-full text-right text-red-700">{msg}</span>}
    </span>
  );
}
