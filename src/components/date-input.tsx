"use client";

import { useEffect, useRef, useState } from "react";
import clsx from "clsx";
import { AlertTriangle, CalendarDays, X } from "lucide-react";
import { useT } from "@/components/i18n-provider";
import { MonthGrid } from "@/components/when-picker";
import { useFitInView } from "@/components/use-fit";
import { addDays } from "@/lib/dates";
import { deviceToday, formatDay, pastDateMessage } from "@/lib/date-box";

type Lang = "en" | "it";

/**
 * The one date box used everywhere in the CRM: shows the day in words with a calendar icon,
 * and opens the CRM's own month calendar (the same on iPhone, Android and laptop).
 * `future` = only today or later (delivery dates, follow-ups, due dates): past days are crossed out,
 * and tapping one shows a short warning instead of picking it. `notAfterToday` = the opposite (logging what happened).
 * Works in plain forms (`name` + `defaultValue`) and in React state (`value` + `onChange`).
 */
export function DateInput({
  name, value, defaultValue, onChange, min, max, future, notAfterToday, required, disabled, placeholder, label,
  size = "md", className, clearable = true, lang: langProp, pastWarning,
}: {
  name?: string; value?: string; defaultValue?: string | null; onChange?: (v: string) => void;
  min?: string; max?: string; future?: boolean; notAfterToday?: boolean; required?: boolean; disabled?: boolean;
  placeholder?: string; label?: string; size?: "sm" | "md"; className?: string; clearable?: boolean; lang?: Lang;
  /** what the warning says when a blocked past day is tapped */
  pastWarning?: string;
}) {
  const ctx = useT();
  const lang: Lang = langProp ?? (ctx.lang as Lang);
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const today = deviceToday();
  const lo = future ? (min && min > today ? min : today) : min;
  const hi = notAfterToday ? (max && max < today ? max : today) : max;

  const [own, setOwn] = useState(defaultValue ?? "");
  const v = value !== undefined ? value : own;
  const [open, setOpen] = useState(false);
  const [warn, setWarn] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useFitInView(panel, open);

  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent | TouchEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", off); document.addEventListener("touchstart", off); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", off); document.removeEventListener("touchstart", off); document.removeEventListener("keydown", esc); };
  }, [open]);
  useEffect(() => {
    if (!warn) return;
    const t = setTimeout(() => setWarn(""), 5000);
    return () => clearTimeout(t);
  }, [warn]);

  const set = (next: string) => {
    if (value === undefined) setOwn(next);
    onChange?.(next);
  };
  const pick = (d: string) => {
    if (lo && d < lo) { setWarn(pastWarning ?? pastDateMessage(lang, lo === today)); return; }
    if (hi && d > hi) { setWarn(L("That day is in the future. Pick today or an earlier day.", "Ese día está en el futuro. Elige hoy o un día anterior.")); return; }
    setWarn(""); set(d); setOpen(false);
  };
  // A saved date that is already in the past (e.g. an old follow-up) still shows, with a hint.
  const stale = !!v && !!lo && v < lo;
  const sm = size === "sm";

  return (
    <div ref={box} className={clsx("relative", sm ? "inline-block" : "block w-full", className)}>
      {name && <input type="hidden" name={name} value={v} />}
      {required && (
        <input tabIndex={-1} aria-hidden required value={v} onChange={() => {}} onInvalid={() => setOpen(true)}
          className="pointer-events-none absolute bottom-0 left-4 h-px w-px opacity-0" />
      )}
      <div className={clsx("flex items-center rounded-lg border bg-white text-ink transition",
        open ? "border-brand-500 ring-2 ring-brand-100" : stale ? "border-amber-400" : "border-line",
        disabled && "opacity-50")}>
        <button type="button" disabled={disabled} onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="dialog"
          aria-label={label ?? L("Pick a date", "Elige una fecha")}
          className={clsx("flex min-w-0 flex-1 items-center gap-2 text-left", sm ? "px-2 py-1 text-xs" : "px-3 py-2 text-base sm:text-sm")}>
          <CalendarDays size={sm ? 14 : 17} className="shrink-0 text-brand-600" aria-hidden />
          <span className={clsx("truncate", !v && "text-stone-400")}>{v ? formatDay(v, lang) : placeholder ?? L("Pick a date", "Elige una fecha")}</span>
        </button>
        {clearable && v && !disabled && (
          <button type="button" onClick={() => set("")} aria-label={L("Clear date", "Borrar fecha")}
            className={clsx("shrink-0 rounded-md text-stone-400 hover:bg-stone-100 hover:text-ink", sm ? "mr-0.5 p-1" : "mr-1 p-1.5")}>
            <X size={sm ? 12 : 15} />
          </button>
        )}
      </div>
      {open && (
        <div ref={panel} role="dialog" aria-label={label ?? L("Pick a date", "Elige una fecha")}
          className="absolute left-0 z-50 mt-2 w-72 rounded-2xl border border-line bg-white p-3 shadow-xl">
          <MonthGrid value={v} onPick={pick} lang={lang} min={lo} max={hi}
            onBlocked={() => setWarn(pastWarning ?? (lo ? pastDateMessage(lang, lo === today) : L("That day can't be picked here.", "Ese día no se puede elegir aquí.")))} />
          {warn && (
            <p role="alert" className="mt-2 flex items-start gap-1.5 rounded-lg bg-amber-50 px-2 py-1.5 text-xs text-amber-900">
              <AlertTriangle size={14} className="mt-px shrink-0" /> {warn}
            </p>
          )}
          <div className="mt-2 flex flex-wrap gap-1.5 border-t border-line pt-2">
            {(!hi || today <= hi) && (!lo || today >= lo) && (
              <button type="button" onClick={() => pick(today)} className="rounded-full border border-line px-2.5 py-1 text-xs hover:border-brand-500">{L("Today", "Hoy")}</button>
            )}
            {(!hi || addDays(today, 1) <= hi) && (
              <button type="button" onClick={() => pick(addDays(today, 1))} className="rounded-full border border-line px-2.5 py-1 text-xs hover:border-brand-500">{L("Tomorrow", "Mañana")}</button>
            )}
            {notAfterToday && (
              <button type="button" onClick={() => pick(addDays(today, -1))} className="rounded-full border border-line px-2.5 py-1 text-xs hover:border-brand-500">{L("Yesterday", "Ayer")}</button>
            )}
            {future && (
              <button type="button" onClick={() => pick(addDays(today, 7))} className="rounded-full border border-line px-2.5 py-1 text-xs hover:border-brand-500">{L("In 1 week", "En 1 semana")}</button>
            )}
            <button type="button" onClick={() => setOpen(false)} className="ml-auto rounded-full bg-stone-800 px-3 py-1 text-xs font-medium text-white">{L("Done", "Hecho")}</button>
          </div>
        </div>
      )}
      {warn && !open && <p role="alert" className="mt-1 flex items-center gap-1 text-xs text-amber-800"><AlertTriangle size={12} /> {warn}</p>}
      {stale && !open && !warn && <p className="mt-1 text-xs text-amber-800">{L("This day is in the past. Pick a new one.", "Este día ya pasó. Elige uno nuevo.")}</p>}
    </div>
  );
}

/** Date + time in one, for "when" boxes (form value "YYYY-MM-DDTHH:MM", like the old browser box). */
export function DateTimeInput({ name, defaultValue, future, notAfterToday, lang, className }: {
  name: string; defaultValue?: string; future?: boolean; notAfterToday?: boolean; lang?: Lang; className?: string;
}) {
  const ctx = useT();
  const l: Lang = lang ?? (ctx.lang as Lang);
  const [day, setDay] = useState(defaultValue?.slice(0, 10) ?? "");
  const [time, setTime] = useState(defaultValue?.slice(11, 16) ?? "");
  const out = day ? `${day}T${time || "09:00"}` : "";
  return (
    <div className={clsx("flex gap-2", className)}>
      <input type="hidden" name={name} value={out} />
      <DateInput value={day} onChange={setDay} future={future} notAfterToday={notAfterToday} lang={l} className="min-w-0 flex-1" clearable={false} />
      <input type="time" value={time} onChange={(e) => setTime(e.target.value)} step={900} aria-label={l === "it" ? "Hora" : "Time"}
        className="w-28 shrink-0 rounded-lg border border-line bg-white px-2 py-2 text-base sm:text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100" />
    </div>
  );
}
