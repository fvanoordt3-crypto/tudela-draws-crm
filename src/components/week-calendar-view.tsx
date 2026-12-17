"use client";

import { useState, type ReactNode } from "react";
import clsx from "clsx";
import { Check, MapPin, Video } from "lucide-react";
import { EventSheet } from "./calendar-day";
import type { CalRow } from "@/app/actions/calendar";
import { meetingName } from "@/lib/meeting-link";

type Lang = "en" | "it";

export interface StripDay {
  date: string;
  weekday: string;
  weekdayLong: string;
  dayNum: number;
  month: string;
  isToday: boolean;
  isPast: boolean;
  isWeekend: boolean;
  meetings: number;
  done: number;
  open: number;
}

/**
 * The week strip and the chosen day. Opens on today (or Monday of another week); "Whole week" lists every day.
 * The day panels are built on the server and only switched here.
 */
export function WeekCalendarView({ days, panels, initial, lang }: { days: StripDay[]; panels: Record<string, ReactNode>; initial: string; lang: Lang }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [day, setDay] = useState(initial);
  const [all, setAll] = useState(false);
  const chosen = days.find((d) => d.date === day) ?? days[0];
  const head = (d: StripDay) => (
    <h3 className="text-sm font-semibold">
      {d.isToday ? `${L("Today", "Hoy")}, ` : ""}{d.weekdayLong} <span className="font-normal text-muted">{d.dayNum} {d.month}</span>
    </h3>
  );
  return (
    <div>
      <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
        {days.map((d) => {
          const on = !all && d.date === day;
          return (
            <button key={d.date} type="button" onClick={() => { setDay(d.date); setAll(false); }} aria-pressed={on}
              className={clsx(
                "flex flex-col items-center rounded-xl border px-0.5 py-1.5 text-center transition",
                on ? "border-brand-600 bg-brand-50 ring-1 ring-brand-500/30" : d.isToday ? "border-brand-500/50 bg-white" : d.isWeekend ? "border-line bg-stone-50" : "border-line bg-white hover:border-brand-500/40",
              )}>
              <span className={clsx("text-[11px] font-semibold uppercase tracking-wide", d.isToday ? "text-brand-700" : "text-muted")}>{d.weekday}</span>
              <span className={clsx("tabular text-lg font-semibold leading-tight sm:text-xl", d.isToday ? "text-brand-700" : d.isPast ? "text-stone-500" : "text-ink")}>{d.dayNum}</span>
              <span className="mt-0.5 flex h-4 flex-wrap items-center justify-center gap-0.5 text-[10px] font-medium">
                {d.meetings > 0 && <span className="rounded-full bg-brand-100 px-1.5 text-brand-700" title={L("Meetings", "Reuniones")}>{d.meetings}</span>}
                {d.done > 0 && <span className="rounded-full bg-emerald-100 px-1.5 text-emerald-800" title={L("Done", "Hecho")}>{d.done}</span>}
                {d.open > 0 && <span className={clsx("rounded-full px-1.5", d.isPast ? "bg-red-100 text-red-700" : "bg-amber-100 text-amber-800")} title={L("Still to do", "Por hacer")}>{d.open}</span>}
              </span>
            </button>
          );
        })}
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
        <span className="flex flex-wrap gap-x-3 gap-y-1">
          <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-brand-500" />{L("meetings", "reuniones")}</span>
          <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-emerald-500" />{L("done", "hecho")}</span>
          <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-amber-500" />{L("to do", "por hacer")}</span>
        </span>
        <button type="button" onClick={() => setAll((x) => !x)} className="rounded-full border border-line px-2.5 py-1 font-medium text-stone-700 hover:border-brand-500/40">
          {all ? L("One day", "Un día") : L("Whole week", "Toda la semana")}
        </button>
      </div>

      {all ? (
        <div className="mt-3 space-y-3">
          {days.map((d) => (
            <section key={d.date} className={clsx("rounded-xl border px-3 py-2", d.isToday ? "border-brand-500/60" : "border-line")}>
              {head(d)}
              {panels[d.date]}
            </section>
          ))}
        </div>
      ) : (
        <div className="mt-3">
          {head(chosen)}
          {panels[chosen.date]}
        </div>
      )}
    </div>
  );
}

/** One meeting in the day list: tap it for details, guests and (if I organise it) changing time, place or agenda. */
export function EventRow(p: {
  r: CalRow; time: string; over: boolean; done: boolean; lang: Lang; tz: string;
  provider: "google" | "microsoft" | null; readOnly: boolean; selfEmails: string[];
  /** right-hand action (Log button) when it happened and isn't logged yet */
  action?: ReactNode;
  /** what was logged from it: outcome and notes */
  children?: ReactNode;
}) {
  const { r, lang } = p;
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [open, setOpen] = useState(false);
  const who = r.contacts.length
    ? r.contacts.map((c) => c.name).join(", ") + (r.contacts[0].company ? ` · ${r.contacts[0].company}` : "")
    : r.unknown.length ? L(`${r.unknown.length} guest(s) not in the CRM`, `${r.unknown.length} invitados no están en el CRM`) : "";
  return (
    <li className={clsx("flex items-start gap-3 py-2", p.over && !p.done && "opacity-80")}>
      <span className="tabular w-12 shrink-0 pt-0.5 text-xs text-muted">{p.time}</span>
      <span className={clsx("mt-1.5 h-2 w-2 shrink-0 rounded-full", p.done ? "bg-emerald-500" : "bg-brand-500")} />
      <button type="button" onClick={() => setOpen(true)} className="min-w-0 flex-1 rounded-lg text-left hover:bg-stone-50">
        <span className="block truncate text-sm font-medium">{r.ev.title || L("(no title)", "(sin título)")}</span>
        <span className="block truncate text-xs text-muted">
          {who}
          {r.ev.video ? <span className="ml-1.5 inline-flex items-center gap-0.5"><Video size={11} />{meetingName(r.ev.video)}</span> : r.ev.location ? <span className="ml-1.5 inline-flex items-center gap-0.5"><MapPin size={11} />{r.ev.location}</span> : null}
        </span>
        {p.children}
      </button>
      {p.done ? <span className="flex shrink-0 items-center gap-1 pt-0.5 text-xs text-emerald-700"><Check size={13} /> {L("Done", "Hecho")}</span> : p.action}
      {open && <EventSheet r={r} lang={lang} tz={p.tz} provider={p.provider} readOnly={p.readOnly} selfEmails={p.selfEmails} onClose={() => setOpen(false)} />}
    </li>
  );
}
