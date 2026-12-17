"use client";

import { zoneYmd } from "@/lib/time-zones";
import { useEffect, useRef, useState, type ReactNode } from "react";
import clsx from "clsx";
import { useFitInView } from "@/components/use-fit";
import { CalendarDays, ChevronLeft, ChevronRight, Clock } from "lucide-react";

type Lang = "en" | "it";
const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseYmd = (s: string) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, (m || 1) - 1, d || 1); };

/** A small floating panel under a trigger button; closes on outside tap or Escape. */
function Pop({ label, icon, children, open, setOpen, wide }: { label: ReactNode; icon: ReactNode; children: ReactNode; open: boolean; setOpen: (v: boolean) => void; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useFitInView(panel, open);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent | TouchEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", off); document.addEventListener("touchstart", off); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", off); document.removeEventListener("touchstart", off); document.removeEventListener("keydown", esc); };
  }, [open, setOpen]);
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}
        className={clsx("inline-flex items-center gap-2 rounded-xl border bg-white px-3.5 py-2 text-sm font-medium text-ink transition",
          open ? "border-brand-500 ring-2 ring-brand-100" : "border-line hover:border-stone-300 hover:bg-stone-50")}>
        <span className="text-brand-600">{icon}</span>{label}
      </button>
      {open && <div ref={panel} className={clsx("absolute left-0 z-40 mt-2 rounded-2xl border border-line bg-white p-3 shadow-xl", wide ? "w-72" : "w-44")}>{children}</div>}
    </div>
  );
}

/**
 * Month calendar: today ringed, chosen day filled, past days dimmed but still selectable.
 * With `min`, days before it are crossed out and can't be picked (tapping one calls onBlocked).
 */
export function MonthGrid({ value, onPick, lang, min, max, onBlocked }: { value: string; onPick: (v: string) => void; lang: Lang; min?: string; max?: string; onBlocked?: () => void }) {
  const loc = lang === "it" ? "es-PE" : "en-US";
  const sel = parseYmd(value || min || ymd(new Date()));
  const [view, setView] = useState(new Date(sel.getFullYear(), sel.getMonth(), 1));
  const today = zoneYmd(new Date());
  const mondayFirst = lang === "it";
  const lead = (view.getDay() + (mondayFirst ? 6 : 0)) % 7;
  const days = new Date(view.getFullYear(), view.getMonth() + 1, 0).getDate();
  const cells: (Date | null)[] = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => new Date(view.getFullYear(), view.getMonth(), i + 1))];
  const heads = Array.from({ length: 7 }, (_, i) => new Intl.DateTimeFormat(loc, { weekday: "narrow" }).format(new Date(2024, 0, (mondayFirst ? 1 : 7) + i)));
  const move = (n: number) => setView(new Date(view.getFullYear(), view.getMonth() + n, 1));
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <button type="button" onClick={() => move(-1)} className="rounded-lg p-1.5 text-muted hover:bg-stone-100" aria-label="Previous month"><ChevronLeft size={16} /></button>
        <span className="text-sm font-semibold capitalize">{new Intl.DateTimeFormat(loc, { month: "long", year: "numeric" }).format(view)}</span>
        <button type="button" onClick={() => move(1)} className="rounded-lg p-1.5 text-muted hover:bg-stone-100" aria-label="Next month"><ChevronRight size={16} /></button>
      </div>
      <div className="grid grid-cols-7 gap-0.5 text-center">
        {heads.map((h, i) => <span key={i} className="py-1 text-[10px] font-semibold uppercase text-stone-400">{h}</span>)}
        {cells.map((d, i) => {
          if (!d) return <span key={i} />;
          const k = ymd(d);
          const on = k === value, now = k === today, past = k < today;
          const blocked = (!!min && k < min) || (!!max && k > max);
          return (
            <button key={i} type="button" onClick={() => (blocked ? onBlocked?.() : onPick(k))} aria-disabled={blocked || undefined}
              className={clsx("tabular mx-auto flex h-8 w-8 items-center justify-center rounded-full text-sm transition",
                blocked ? "cursor-not-allowed text-stone-300 line-through decoration-stone-300" : on ? "bg-brand-600 font-semibold text-white" : now ? "font-semibold text-brand-700 ring-1 ring-brand-500" : past ? "text-stone-300 hover:bg-stone-100" : "text-ink hover:bg-brand-50")}>
              {d.getDate()}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * When and how long, in the CRM's own style instead of the browser's old date and time boxes:
 * a calendar for the day (with Today / Tomorrow), a list of times every 15 minutes, and
 * one-tap lengths. Values stay "YYYY-MM-DD", "HH:MM" and minutes, as before.
 */
export function WhenPicker({ day, setDay, time, setTime, minutes, setMinutes, lang, showLength = true }: {
  day: string; setDay: (v: string) => void; time: string; setTime: (v: string) => void;
  minutes?: number; setMinutes?: (v: number) => void; lang: Lang; showLength?: boolean;
}) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const loc = lang === "it" ? "es-PE" : "en-US";
  const [openD, setOpenD] = useState(false);
  const [openT, setOpenT] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const today = zoneYmd(new Date()), tomorrow = zoneYmd(new Date(Date.now() + 86400000));
  const dayLabel = day === today ? L("Today", "Hoy") : day === tomorrow ? L("Tomorrow", "Mañana")
    : new Intl.DateTimeFormat(loc, { weekday: "short", day: "numeric", month: "short" }).format(parseYmd(day));
  const fmtTime = (hm: string) => { const [h, m] = hm.split(":").map(Number); return new Intl.DateTimeFormat(loc, { hour: "numeric", minute: "2-digit" }).format(new Date(2024, 0, 1, h || 0, m || 0)); };
  const slots: string[] = [];
  for (let m = 0; m < 24 * 60; m += 15) slots.push(`${pad(Math.floor(m / 60))}:${pad(m % 60)}`);
  if (time && !slots.includes(time)) { slots.push(time); slots.sort(); }

  useEffect(() => {
    if (openT) listRef.current?.querySelector<HTMLElement>("[data-on='1']")?.scrollIntoView({ block: "center" });
  }, [openT]);

  const lengths = Array.from(new Set([15, 30, 45, 60, 90, 120, 180, ...(minutes ? [minutes] : [])])).sort((a, b) => a - b);
  const lenLabel = (m: number) => (m < 60 ? `${m} min` : m % 60 === 0 ? `${m / 60} h` : m % 60 === 30 ? `${Math.floor(m / 60)}½ h` : `${Math.floor(m / 60)} h ${m % 60}`);

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <Pop open={openD} setOpen={setOpenD} wide icon={<CalendarDays size={16} />} label={<span className="capitalize">{dayLabel}</span>}>
          <div className="mb-2 flex gap-1.5">
            {[{ k: today, t: L("Today", "Hoy") }, { k: tomorrow, t: L("Tomorrow", "Mañana") }].map((x) => (
              <button key={x.k} type="button" onClick={() => { setDay(x.k); setOpenD(false); }}
                className={clsx("flex-1 rounded-lg px-2 py-1.5 text-xs font-medium", day === x.k ? "bg-brand-600 text-white" : "bg-stone-100 text-stone-700 hover:bg-stone-200")}>{x.t}</button>
            ))}
          </div>
          <MonthGrid value={day} lang={lang} onPick={(v) => { setDay(v); setOpenD(false); }} />
        </Pop>
        <Pop open={openT} setOpen={setOpenT} icon={<Clock size={16} />} label={<span className="tabular">{fmtTime(time)}</span>}>
          <div ref={listRef} className="-m-1 max-h-64 overflow-auto">
            {slots.map((s) => (
              <button key={s} type="button" data-on={s === time ? "1" : undefined} onClick={() => { setTime(s); setOpenT(false); }}
                className={clsx("tabular block w-full rounded-lg px-3 py-1.5 text-left text-sm", s === time ? "bg-brand-600 font-semibold text-white" : s.endsWith(":00") ? "text-ink hover:bg-brand-50" : "text-stone-500 hover:bg-brand-50")}>
                {fmtTime(s)}
              </button>
            ))}
          </div>
        </Pop>
      </div>
      {showLength && minutes != null && setMinutes && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-xs text-muted">{L("Length", "Duración")}</span>
          {lengths.map((m) => (
            <button key={m} type="button" onClick={() => setMinutes(m)} aria-pressed={m === minutes}
              className={clsx("tabular rounded-full px-3 py-1 text-xs font-medium transition", m === minutes ? "bg-brand-600 text-white shadow-sm" : "bg-stone-100 text-stone-700 hover:bg-stone-200")}>
              {lenLabel(m)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
