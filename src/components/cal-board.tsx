"use client";

import { useEffect, useMemo, useRef, useState, type MouseEvent as RMouseEvent, type PointerEvent as RPointerEvent } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { Check, CheckCircle2, Circle, Clock, MapPin, User } from "lucide-react";
import Link from "@/components/link";
import { Modal } from "@/components/modal";
import { Badge, Button } from "@/components/ui";
import { TaskCheck } from "@/components/task-check";
import { NewEvent } from "@/components/new-event";
import { zonedIso } from "@/lib/time-zones";
import { EventSheet } from "@/components/calendar-day";
import { WalkInCard } from "@/components/walk-in-card";
import { updateCalendarEvent, type CalRow } from "@/app/actions/calendar";
import { freeSlots, hm, hoursLabel, layoutDay, minutesIn, snap, WORK_FROM, WORK_TO, type CalView } from "@/lib/cal-grid";

type Lang = "en" | "it";

/** One thing on the calendar: a meeting from Google/Outlook, something done, or something still to do. */
export interface BoardItem {
  id: string;
  kind: "meeting" | "done" | "todo";
  /** meeting: logged already; todo: past its day */
  done?: boolean;
  late?: boolean;
  title: string;
  who?: string;
  where?: string;
  day: string;
  /** minutes after midnight in the rep's zone; null = all day / no time (shown on top) */
  start: number | null;
  end: number | null;
  href?: string;
  /** index into `rows` (meetings): opens the full meeting sheet */
  row?: number;
  /** a task that can be ticked off here */
  taskId?: string;
  /** the account/person a to-do or visit is about: feeds the "Before you walk in" card */
  companyId?: string;
  contactId?: string;
  /** a meeting I organise in a connected calendar: can be dragged to another time */
  canMove?: boolean;
}

export interface BoardDay {
  date: string;
  weekday: string;
  dayNum: number;
  month: string;
  isToday: boolean;
  isPast: boolean;
  isWeekend: boolean;
  /** month view: belongs to the month on show */
  inMonth: boolean;
}

const HOUR = 48; // px per hour
/** "11:58" (IT) / "11:58" without AM/PM (EN) so it fits the hours column. */
const nowLabel = (min: number, lang: Lang) => { const h = Math.floor(min / 60), m = String(min % 60).padStart(2, "0"); return lang === "it" ? `${h}:${m}` : `${h % 12 || 12}:${m}`; };
const GUTTER = 44; // px, hour labels

const TONE: Record<string, string> = {
  meeting: "border-brand-600 bg-brand-50 text-brand-900",
  meetingDone: "border-emerald-600 bg-emerald-50 text-emerald-900",
  done: "border-emerald-500 bg-emerald-50/80 text-emerald-900",
  todo: "border-amber-500 bg-amber-50 text-amber-900",
  late: "border-red-500 bg-red-50 text-red-900",
};
const tone = (i: BoardItem) => (i.kind === "meeting" ? (i.done ? TONE.meetingDone : TONE.meeting) : i.kind === "done" ? TONE.done : i.late ? TONE.late : TONE.todo);
const dot = (i: BoardItem) => (i.kind === "meeting" ? (i.done ? "bg-emerald-500" : "bg-brand-500") : i.kind === "done" ? "bg-emerald-500" : i.late ? "bg-red-500" : "bg-amber-500");

/**
 * My day's calendar grid (11 Dec), built to work like Google Calendar:
 * Day and Week show hours down the side with meetings as blocks of their real length, all-day items on top,
 * a red line for now and the free time in working hours (8–6). Click or tap an empty slot to book right there;
 * with a mouse, drag down to set the length, or drag a meeting you organise to move it.
 * Month shows the whole month; click a day number to open that day. Keys: T today, D/W/M/A views, ←/→ or J/K.
 */
export function CalBoard(p: {
  view: Exclude<CalView, "list">;
  days: BoardDay[];
  items: BoardItem[];
  rows: CalRow[];
  lang: Lang;
  tz: string;
  provider: "google" | "microsoft" | null;
  /** can book from the grid (own calendar, not read-only) */
  canCreate: boolean;
  readOnly: boolean;
  selfEmails: string[];
  /** show free time (only honest when this is my own, linked calendar) */
  showFree: boolean;
  canTick: boolean;
  /** "<base>?" or "<base>&": hrefs are built as `${hrefBase}cv=<view>&week=<day>#week` */
  hrefBase: string;
  nav: { prev: string; next: string; today: string };
}) {
  const { lang, view, days } = p;
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const router = useRouter();
  const href = (v: CalView, d: string) => `${p.hrefBase}cv=${v}&week=${d}#week`;
  const [slot, setSlot] = useState<{ day: string; start: number; end: number } | null>(null);
  const [sheet, setSheet] = useState<BoardItem | null>(null);
  const [freeOn, setFreeOn] = useState(true);

  // Google's keyboard shortcuts, when no box or dialog has focus.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || slot || sheet) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.closest("input, textarea, select, [contenteditable=true], [role=dialog]"))) return;
      const anchor = days.find((d) => d.inMonth)?.date ?? days[0].date;
      const go: Record<string, string> = {
        t: p.nav.today, j: p.nav.next, n: p.nav.next, ArrowRight: p.nav.next, k: p.nav.prev, p: p.nav.prev, ArrowLeft: p.nav.prev,
        d: href("day", anchor), w: href("week", anchor), m: href("month", anchor), a: href("list", anchor),
      };
      const to = go[e.key];
      if (to) { e.preventDefault(); router.push(to); return; }
      if (e.key === "c" && p.canCreate) { e.preventDefault(); setSlot({ day: days.find((d) => d.isToday)?.date ?? anchor, start: 600, end: 630 }); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const openItem = (i: BoardItem) => setSheet(i);
  const sheetRow = sheet && sheet.row !== undefined ? p.rows[sheet.row] : null;

  return (
    <div>
      {view === "month" ? (
        <MonthGrid {...p} href={href} onSlot={setSlot} onItem={openItem} L={L} />
      ) : (
        <TimeGrid {...p} href={href} slot={slot} onSlot={setSlot} onItem={openItem} freeOn={freeOn && p.showFree} L={L} />
      )}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
        <span className="flex flex-wrap gap-x-3 gap-y-1">
          <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-brand-500" />{L("meetings", "reuniones")}</span>
          <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-emerald-500" />{L("done", "hecho")}</span>
          <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-amber-500" />{L("to do", "por hacer")}</span>
          <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-red-500" />{L("overdue", "atrasado")}</span>
          {view !== "month" && p.showFree && <span className="flex items-center gap-1"><span className="h-2 w-3 rounded-sm border border-dashed border-emerald-400 bg-emerald-50" />{L("free (8–6)", "libre (8–18)")}</span>}
        </span>
        <span className="flex items-center gap-2">
          {view !== "month" && p.showFree && (
            <button type="button" onClick={() => setFreeOn((x) => !x)} className="rounded-full border border-line px-2.5 py-1 font-medium text-stone-700 hover:border-brand-500/40">
              {freeOn ? L("Hide free time", "Ocultar tiempo libre") : L("Show free time", "Mostrar tiempo libre")}
            </button>
          )}
          {p.canCreate && <span className="hidden sm:inline">{view === "month" ? L("Click a day to book", "Haz clic en un día para agendar") : L("Click a slot to book · drag to set length", "Haz clic en un espacio para agendar · arrastra para la duración")}</span>}
        </span>
      </div>

      {slot && p.canCreate && (
        <NewEvent key={`${slot.day}-${slot.start}-${slot.end}`} lang={lang} provider={p.provider}
          at={{ day: slot.day, time: hm(slot.start), minutes: Math.max(15, slot.end - slot.start) }} onClose={() => setSlot(null)} />
      )}
      {sheetRow && <EventSheet r={sheetRow} lang={lang} tz={p.tz} provider={p.provider} readOnly={p.readOnly} selfEmails={p.selfEmails} onClose={() => setSheet(null)} />}
      {sheet && !sheetRow && <ItemSheet i={sheet} lang={lang} canTick={p.canTick} onClose={() => setSheet(null)} />}
    </div>
  );
}

type GridProps = Parameters<typeof CalBoard>[0] & {
  href: (v: CalView, d: string) => string;
  onSlot: (s: { day: string; start: number; end: number }) => void;
  onItem: (i: BoardItem) => void;
  L: (en: string, it: string) => string;
};

function TimeGrid(p: GridProps & { slot: { day: string; start: number; end: number } | null; freeOn: boolean }) {
  const { days, items, L, lang, view } = p;
  const router = useRouter();
  const scroller = useRef<HTMLDivElement>(null);
  const cols = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ day: string; from: number; to: number } | null>(null);
  const [move, setMove] = useState<{ item: BoardItem; dx: number; dy: number; x0: number; y0: number; moved: boolean } | null>(null);
  const [confirm, setConfirm] = useState<{ item: BoardItem; day: string; start: number } | null>(null);
  const [allOpen, setAllOpen] = useState(false);
  const [nowMin, setNowMin] = useState<number | null>(null);

  const byDay = useMemo(() => {
    const m = new Map<string, { timed: BoardItem[]; top: BoardItem[] }>();
    for (const d of days) m.set(d.date, { timed: [], top: [] });
    for (const i of items) {
      const b = m.get(i.day);
      if (!b) continue;
      (i.start === null ? b.top : b.timed).push(i);
    }
    return m;
  }, [days, items]);

  // The red "now" line, kept current; and open the grid near the first thing of the day (or now), like Google.
  useEffect(() => {
    const tick = () => setNowMin(minutesIn(new Date().toISOString(), p.tz));
    tick();
    const t = setInterval(tick, 60_000);
    return () => clearInterval(t);
  }, [p.tz]);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const firsts = items.filter((i) => i.start !== null && days.some((d) => d.date === i.day)).map((i) => i.start!);
    const hasToday = days.some((d) => d.isToday);
    const now = minutesIn(new Date().toISOString(), p.tz);
    const target = hasToday ? Math.min(now - 60, firsts.length ? Math.min(...firsts) : WORK_FROM) : firsts.length ? Math.min(WORK_FROM, Math.min(...firsts)) : WORK_FROM;
    el.scrollTop = Math.max(0, (Math.max(0, target - 30) / 60) * HOUR);
    // only when the days on show change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [days.map((d) => d.date).join()]);

  const minuteAt = (e: { clientY: number }, el: HTMLElement) => ((e.clientY - el.getBoundingClientRect().top) / HOUR) * 60;
  const dayAtX = (clientX: number): string | null => {
    const el = cols.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const i = Math.floor(((clientX - r.left - GUTTER) / (r.width - GUTTER)) * days.length);
    return days[Math.max(0, Math.min(days.length - 1, i))]?.date ?? null;
  };

  // Empty slot: tap/click = 30 minutes there; mouse drag = exactly the stretch dragged.
  const down = (day: string) => (e: RPointerEvent<HTMLDivElement>) => {
    if (!p.canCreate || e.button !== 0 || e.target !== e.currentTarget) return;
    const m = snap(minuteAt(e, e.currentTarget), 15);
    if (e.pointerType === "mouse") { e.currentTarget.setPointerCapture(e.pointerId); setDrag({ day, from: m, to: m + 15 }); }
  };
  const over = (e: RPointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    const m = snap(minuteAt(e, e.currentTarget), 15) + 15;
    setDrag({ ...drag, to: Math.max(drag.from + 15, Math.min(24 * 60, m)) });
  };
  const up = (day: string) => (e: RPointerEvent<HTMLDivElement>) => {
    if (!p.canCreate) return;
    if (drag) {
      const long = drag.to - drag.from > 15;
      p.onSlot(long ? { day: drag.day, start: drag.from, end: drag.to } : { day: drag.day, start: snap(drag.from, 30), end: snap(drag.from, 30) + 30 });
      setDrag(null);
      return;
    }
    if (e.pointerType !== "mouse" && e.target === e.currentTarget) {
      const m = snap(minuteAt(e, e.currentTarget), 30);
      p.onSlot({ day, start: m, end: m + 30 });
    }
  };

  // Drag a meeting I organise to another time or day (mouse only; on a phone, open it and change the time).
  const itemDown = (i: BoardItem) => (e: RPointerEvent<HTMLButtonElement>) => {
    if (!i.canMove || e.pointerType !== "mouse" || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setMove({ item: i, dx: 0, dy: 0, x0: e.clientX, y0: e.clientY, moved: false });
  };
  const itemMove = (e: RPointerEvent<HTMLButtonElement>) => {
    if (!move) return;
    const dx = e.clientX - move.x0, dy = e.clientY - move.y0;
    setMove({ ...move, dx, dy, moved: move.moved || Math.abs(dx) > 4 || Math.abs(dy) > 4 });
  };
  const itemUp = (i: BoardItem) => (e: RPointerEvent<HTMLButtonElement>) => {
    if (move && move.item.id === i.id && move.moved) {
      const deltaMin = Math.round(((move.dy / HOUR) * 60) / 15) * 15;
      const start = Math.max(0, Math.min(24 * 60 - 15, (i.start ?? 0) + deltaMin));
      const day = dayAtX(e.clientX) ?? i.day;
      setMove(null);
      if (start !== i.start || day !== i.day) setConfirm({ item: i, day, start });
      return;
    }
    setMove(null);
    p.onItem(i);
  };

  const multi = days.length > 1;
  const template = { gridTemplateColumns: `${GUTTER}px repeat(${days.length}, minmax(0, 1fr))` };
  const tops = days.map((d) => byDay.get(d.date)!.top);
  const maxTop = Math.max(0, ...tops.map((t) => t.length));
  const TOP_MAX = 3;

  const free = (d: BoardDay) => {
    if (!p.freeOn || d.isWeekend || d.isPast) return [];
    const busy = byDay.get(d.date)!.timed.filter((i) => i.kind !== "done").map((i) => ({ start: i.start!, end: i.end ?? i.start! + 30 }));
    if (d.isToday && nowMin !== null) busy.push({ start: 0, end: Math.ceil(nowMin / 15) * 15 });
    return freeSlots(busy);
  };

  const nowShown = nowMin !== null && days.some((d) => d.isToday);
  return (
    <div className="overflow-hidden rounded-xl border border-line">
      <div ref={scroller} className="relative max-h-[min(72vh,680px)] overflow-y-auto overscroll-contain">
        {/* Day headers + all-day row, pinned while the hours scroll */}
        <div className="sticky top-0 z-40 border-b border-line bg-white">
          <div className="grid" style={template}>
            <div className="flex items-end justify-center pb-1 text-[10px] text-muted">{p.tz.split("/").pop()?.replace("_", " ").slice(0, 8)}</div>
            {days.map((d) => {
              const f = free(d).reduce((n, s) => n + s.end - s.start, 0);
              return (
                <div key={d.date} className={clsx("border-l border-line px-0.5 py-1.5 text-center", d.isWeekend && "bg-stone-50/70")}>
                  <Link href={p.href("day", d.date)} className="group inline-flex flex-col items-center" title={L("Open this day", "Abrir este día")}>
                    <span className={clsx("text-[10px] font-semibold uppercase tracking-wide sm:text-[11px]", d.isToday ? "text-brand-700" : "text-muted")}>{d.weekday}</span>
                    <span className={clsx("tabular flex h-8 min-w-8 items-center justify-center rounded-full px-1 text-base font-semibold sm:text-lg", d.isToday ? "bg-brand-600 text-white" : d.isPast ? "text-stone-500 group-hover:bg-stone-100" : "text-ink group-hover:bg-stone-100")}>{d.dayNum}</span>
                    {!multi && <span className="text-[11px] text-muted">{d.month}</span>}
                  </Link>
                  {p.freeOn && !d.isWeekend && !d.isPast && (
                    <p className={clsx("mt-0.5 truncate text-[10px] font-medium", f >= 120 ? "text-emerald-700" : f > 0 ? "text-amber-700" : "text-red-700")}>
                      {f > 0 ? `${hoursLabel(f, lang)} ${L("free", "libre")}` : L("full", "lleno")}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
          {maxTop > 0 && (
            <div className="grid border-t border-line" style={template}>
              <div className="pt-1 text-center text-[10px] text-muted">{L("all day", "día")}</div>
              {days.map((d, k) => {
                const list = tops[k];
                const shown = allOpen ? list : list.slice(0, TOP_MAX);
                return (
                  <div key={d.date} className={clsx("min-w-0 space-y-0.5 border-l border-line p-0.5", d.isWeekend && "bg-stone-50/70")}>
                    {shown.map((i) => (
                      <button key={i.id} type="button" onClick={() => p.onItem(i)} title={i.title + (i.who ? ` · ${i.who}` : "")}
                        className={clsx("block w-full truncate rounded border-l-[3px] px-1 py-0.5 text-left text-[10px] leading-tight sm:text-[11px]", tone(i), i.done && i.kind !== "meeting" && "line-through decoration-emerald-400")}>
                        {i.title}
                      </button>
                    ))}
                    {list.length > TOP_MAX && (
                      <button type="button" onClick={() => setAllOpen((x) => !x)} className="block w-full rounded px-1 text-left text-[10px] font-medium text-muted hover:bg-stone-100">
                        {allOpen ? L("less", "menos") : `+${list.length - TOP_MAX} ${L("more", "otros")}`}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Hours */}
        <div ref={cols} className="relative isolate grid" style={template}>
          <div className="relative" style={{ height: 24 * HOUR }}>
            {Array.from({ length: 24 }, (_, h) => (
              <span key={h} className={clsx("tabular absolute right-1.5 -translate-y-1/2 text-[10px] text-muted", nowShown && Math.abs(h * 60 - nowMin!) < 20 && "invisible")} style={{ top: h * HOUR }}>
                {h === 0 ? "" : lang === "it" ? `${h}:00` : `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`}
              </span>
            ))}
            {/* What time it is now, in the hours column like Google Calendar */}
            {nowShown && (
              <span className="tabular absolute right-0.5 z-20 -translate-y-1/2 rounded bg-red-500 px-1 text-[10px] font-semibold leading-4 text-white" style={{ top: (nowMin! / 60) * HOUR }}>
                {nowLabel(nowMin!, lang)}
              </span>
            )}
          </div>
          <div className="contents">
            {days.map((d) => {
              const timed = byDay.get(d.date)!.timed;
              const lay = layoutDay(timed.map((i) => ({ id: i.id, start: i.start!, end: i.end ?? i.start! + 30 })));
              const slots = free(d);
              const ghost = drag && drag.day === d.date ? drag : p.slot && p.slot.day === d.date ? { from: p.slot.start, to: p.slot.end } : null;
              return (
                <div key={d.date}
                  onPointerDown={down(d.date)} onPointerMove={over} onPointerUp={up(d.date)} onPointerCancel={() => setDrag(null)}
                  className={clsx("relative touch-pan-y border-l border-line", p.canCreate && "cursor-cell")}
                  style={{ height: 24 * HOUR, background: `linear-gradient(to bottom, rgba(245,245,244,.7) 0, rgba(245,245,244,.7) ${(WORK_FROM / 60) * HOUR}px, transparent ${(WORK_FROM / 60) * HOUR}px, transparent ${(WORK_TO / 60) * HOUR}px, rgba(245,245,244,.7) ${(WORK_TO / 60) * HOUR}px)` }}>
                  {Array.from({ length: 24 }, (_, h) => (
                    <div key={h} className="pointer-events-none absolute inset-x-0 border-t border-line/70" style={{ top: h * HOUR }}>
                      <div className="border-t border-dashed border-line/40" style={{ marginTop: HOUR / 2 - 1 }} />
                    </div>
                  ))}
                  {slots.map((s) => (
                    <div key={s.start} className="pointer-events-none absolute inset-x-0.5 rounded-md border border-dashed border-emerald-300 bg-emerald-50/60"
                      style={{ top: (s.start / 60) * HOUR + 1, height: ((s.end - s.start) / 60) * HOUR - 2 }}>
                      {s.end - s.start >= 45 && <span className="block truncate px-1 pt-0.5 text-[10px] font-medium text-emerald-700">{L("Free", "Libre")} {hoursLabel(s.end - s.start, lang)}</span>}
                    </div>
                  ))}
                  {timed.map((i) => {
                    const l = lay.get(i.id)!;
                    const end = i.end ?? i.start! + 30;
                    const h = Math.max(18, ((end - i.start!) / 60) * HOUR - 2);
                    const moving = move?.item.id === i.id && move.moved;
                    return (
                      <button key={i.id} type="button"
                        onPointerDown={itemDown(i)} onPointerMove={itemMove} onPointerUp={itemUp(i)} onPointerCancel={() => setMove(null)}
                        onClick={(e) => { if (e.detail === 0) p.onItem(i); /* keyboard Enter */ }}
                        title={`${hm(i.start!)}–${hm(Math.min(end, 1439))} ${i.title}${i.who ? ` · ${i.who}` : ""}`}
                        className={clsx("absolute z-10 overflow-hidden rounded-md border-l-[3px] px-1 py-0.5 text-left text-[10px] leading-tight shadow-sm sm:text-[11px]", tone(i), i.canMove && "cursor-grab", moving && "z-30 cursor-grabbing opacity-80 ring-2 ring-brand-500")}
                        style={{
                          top: (i.start! / 60) * HOUR + 1, height: h,
                          left: `calc(${(l.col / l.cols) * 100}% + 1px)`, width: `calc(${100 / l.cols}% - 3px)`,
                          transform: moving ? `translate(${move.dx}px, ${move.dy}px)` : undefined,
                        }}>
                        <span className={clsx("block truncate font-semibold", i.kind === "done" && "font-medium")}>
                          {i.kind === "done" || (i.kind === "meeting" && i.done) ? <Check size={10} className="mr-0.5 inline" strokeWidth={3} /> : null}{i.title}
                        </span>
                        {h > 30 && <span className="block truncate opacity-80">{hm(i.start!)}{i.who ? ` · ${i.who}` : ""}</span>}
                        {h > 46 && i.where && <span className="block truncate opacity-70">{i.where}</span>}
                      </button>
                    );
                  })}
                  {ghost && (
                    <div className="pointer-events-none absolute inset-x-0.5 z-20 rounded-md bg-brand-600/85 px-1 py-0.5 text-[11px] font-medium text-white shadow"
                      style={{ top: (ghost.from / 60) * HOUR + 1, height: Math.max(16, ((ghost.to - ghost.from) / 60) * HOUR - 2) }}>
                      {L("(no title)", "(sin título)")} · {hm(ghost.from)}–{hm(Math.min(ghost.to, 1439))}
                    </div>
                  )}
                  {d.isToday && nowMin !== null && (
                    <div className="pointer-events-none absolute inset-x-0 z-20 border-t-2 border-red-500" style={{ top: (nowMin / 60) * HOUR }}>
                      <span className="absolute -top-[5px] left-0 h-2 w-2 -translate-x-1/2 rounded-full bg-red-500" />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
      {view === "day" && byDay.get(days[0].date)!.timed.length + byDay.get(days[0].date)!.top.length === 0 && (
        <p className="border-t border-line px-3 py-2 text-xs text-muted">{days[0].isPast ? L("Nothing logged this day.", "Nada registrado este día.") : L("Nothing planned yet.", "Nada programado.")}</p>
      )}

      {confirm && <MoveConfirm c={confirm} row={p.rows[confirm.item.row!]} lang={lang} tz={p.tz} onDone={(ok) => { setConfirm(null); if (ok) router.refresh(); }} />}
    </div>
  );
}

/** After dragging a meeting: confirm the new time, and whether Google/Outlook emails the guests (as Google asks). */
function MoveConfirm({ c, row, lang, tz, onDone }: { c: { item: BoardItem; day: string; start: number }; row: CalRow; lang: Lang; tz: string; onDone: (ok: boolean) => void }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [notify, setNotify] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const len = Math.max(15, (c.item.end ?? (c.item.start ?? 0) + 30) - (c.item.start ?? 0));
  const startIso = zonedIso(c.day, hm(c.start), tz); // the board is drawn on the AE's clock
  const when = new Date(startIso).toLocaleString(lang === "it" ? "es-PE" : "en-US", { timeZone: tz, weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" });
  const guests = row.ev.attendees.length > 1;
  const save = async () => {
    setBusy(true); setErr(null);
    const r = await updateCalendarEvent({ id: row.ev.id!, oldNotes: row.ev.notes ?? row.ev.description, oldStartIso: row.ev.start, oldTitle: row.ev.title, startIso, minutes: len, notify: notify && guests, lang });
    setBusy(false);
    if ("error" in r) { setErr(r.error); return; }
    onDone(true);
  };
  return (
    <Modal onClose={() => onDone(false)} className="max-w-sm" align="center">
      <h2 className="text-base font-semibold">{L("Move this meeting?", "¿Mover esta reunión?")}</h2>
      <p className="mt-1 text-sm">{c.item.title}</p>
      <p className="mt-2 flex items-center gap-2 text-sm text-stone-700"><Clock size={14} className="text-muted" />{when} · {len} min</p>
      {guests && <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} /> {L("Email the guests the new time", "Enviar a los invitados el nuevo horario")}</label>}
      {err && <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-800">{err}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="secondary" onClick={() => onDone(false)}>{L("Cancel", "Cancelar")}</Button>
        <Button onClick={save} disabled={busy}>{busy ? L("Saving…", "Guardando…") : L("Move", "Mover")}</Button>
      </div>
    </Modal>
  );
}

function MonthGrid(p: GridProps) {
  const { days, items, L } = p;
  const MAX = 3;
  const byDay = new Map<string, BoardItem[]>();
  for (const i of items) byDay.set(i.day, [...(byDay.get(i.day) ?? []), i]);
  for (const l of byDay.values()) l.sort((a, b) => (a.start ?? -1) - (b.start ?? -1));
  const names = days.slice(0, 7);
  const click = (d: BoardDay) => (e: RMouseEvent<HTMLDivElement>) => {
    if (!p.canCreate || e.target !== e.currentTarget) return;
    p.onSlot({ day: d.date, start: 600, end: 630 });
  };
  return (
    <div className="overflow-hidden rounded-xl border border-line">
      <div className="grid grid-cols-7 border-b border-line bg-stone-50/60">
        {names.map((d) => <div key={d.date} className="py-1 text-center text-[10px] font-semibold uppercase tracking-wide text-muted sm:text-[11px]">{d.weekday}</div>)}
      </div>
      <div className="grid grid-cols-7">
        {days.map((d, k) => {
          const list = byDay.get(d.date) ?? [];
          return (
            <div key={d.date} onClick={click(d)}
              className={clsx("min-h-[72px] min-w-0 border-line p-0.5 sm:min-h-[104px] sm:p-1", k % 7 && "border-l", k >= 7 && "border-t", !d.inMonth && "bg-stone-50/80", p.canCreate && "cursor-cell")}>
              <div className="pointer-events-none flex justify-center">
                <Link href={p.href("day", d.date)} className={clsx("pointer-events-auto tabular flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-xs font-semibold",
                  d.isToday ? "bg-brand-600 text-white" : d.inMonth ? "text-ink hover:bg-stone-100" : "text-stone-400 hover:bg-stone-100")}>
                  {d.dayNum === 1 ? `${d.dayNum} ${d.month}` : d.dayNum}
                </Link>
              </div>
              <div className="mt-0.5 space-y-px">
                {list.slice(0, MAX).map((i) => (
                  <button key={i.id} type="button" onClick={() => p.onItem(i)} title={i.title + (i.who ? ` · ${i.who}` : "")}
                    className={clsx("flex w-full min-w-0 items-center gap-1 rounded px-0.5 text-left text-[10px] leading-4 hover:bg-stone-100 sm:text-[11px]",
                      i.start === null && clsx("border-l-2", tone(i)))}>
                    {i.start !== null && <span className={clsx("h-1.5 w-1.5 shrink-0 rounded-full", dot(i))} />}
                    {i.start !== null && <span className="tabular hidden shrink-0 text-muted sm:inline">{hm(i.start)}</span>}
                    <span className={clsx("truncate", i.kind === "done" && "text-stone-500")}>{i.title}</span>
                  </button>
                ))}
                {list.length > MAX && (
                  <Link href={p.href("day", d.date)} className="block rounded px-0.5 text-[10px] font-medium text-muted hover:bg-stone-100 sm:text-[11px]">
                    +{list.length - MAX} {L("more", "otros")}
                  </Link>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** A logged activity or a to-do: what, when, with whom, and tick it off. */
function ItemSheet({ i, lang, canTick, onClose }: { i: BoardItem; lang: Lang; canTick: boolean; onClose: () => void }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const date = new Intl.DateTimeFormat(lang === "it" ? "es-PE" : "en-US", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${i.day}T12:00:00Z`));
  return (
    <Modal onClose={onClose} className={i.kind === "todo" && (i.companyId || i.contactId) ? "max-w-lg" : "max-w-sm"}>
      <div className="space-y-3 text-sm">
        <div className="flex items-start justify-between gap-3">
          <h2 className="flex items-start gap-2 text-base font-semibold">
            {i.kind === "done" ? <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-emerald-600" /> : <Circle size={18} className={clsx("mt-0.5 shrink-0", i.late ? "text-red-500" : "text-amber-500")} />}
            {i.title}
          </h2>
          <Badge tone={i.kind === "done" ? "green" : i.late ? "red" : "neutral"}>{i.kind === "done" ? L("Done", "Hecho") : i.late ? L("Overdue", "Atrasado") : L("To do", "Por hacer")}</Badge>
        </div>
        <p className="flex items-center gap-2 text-stone-700"><Clock size={15} className="text-muted" />{date}{i.start !== null ? ` · ${hm(i.start)}` : ""}</p>
        {i.who && <p className="flex items-center gap-2 text-stone-700"><User size={15} className="text-muted" />{i.href ? <Link href={i.href} className="text-brand-700 hover:underline">{i.who}</Link> : i.who}</p>}
        {i.where && <p className="flex items-center gap-2 text-stone-700"><MapPin size={15} className="text-muted" />{i.where}</p>}
        {i.kind === "todo" && (i.companyId || i.contactId) && <WalkInCard companyId={i.companyId} contactIds={i.contactId ? [i.contactId] : []} lang={lang} />}
        <div className="flex items-center justify-end gap-2 pt-1">
          {i.taskId && canTick && i.kind === "todo" && <span className="mr-auto flex items-center gap-2 text-xs text-muted"><TaskCheck id={i.taskId} title={L("Done", "Hecho")} /> {L("Tick when done", "Marca cuando esté hecho")}</span>}
          {i.href && <Link href={i.href} className="rounded-lg border border-line px-3 py-1.5 text-xs font-medium hover:bg-stone-50">{L("Open", "Abrir")}</Link>}
          <Button onClick={onClose}>{L("Close", "Cerrar")}</Button>
        </div>
      </div>
    </Modal>
  );
}
