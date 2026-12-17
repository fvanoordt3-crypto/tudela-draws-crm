// Google-style calendar on My day (11 Dec): Day, Week, Month and List views, a time grid, free time.
// Pure helpers (YYYY-MM-DD strings, no React, no database), so they are tested in __tests__/cal-grid.test.ts.
import { dtf } from "@/lib/intl-cache";
import { addDays, weekStart } from "./dates";

export type CalView = "day" | "week" | "month" | "list";
export const CAL_VIEWS: CalView[] = ["day", "week", "month", "list"];
type Lang = "en" | "it";

export function parseView(v: string | undefined | null): CalView {
  return CAL_VIEWS.includes(v as CalView) ? (v as CalView) : "week";
}

const ymd = (d: string | undefined | null, today: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d ?? "") ? d! : today);

/** First day of the month holding `day`. */
export const monthStart = (day: string) => `${day.slice(0, 7)}-01`;

/** Same day-of-month `n` months away (clamped to the month's last day). */
export function addMonths(day: string, n: number): string {
  const y = Number(day.slice(0, 4)), m = Number(day.slice(5, 7)) - 1 + n, d = Number(day.slice(8, 10));
  const first = new Date(Date.UTC(y, m, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(d, last))).toISOString().slice(0, 10);
}

/**
 * The days a view shows. Day = that day; Week and List = Monday to Sunday;
 * Month = whole weeks (Monday first) from the week of the 1st to the week of the last day, as Google does.
 */
export function viewRange(view: CalView, anchorIn: string | undefined | null, today: string): { anchor: string; dates: string[]; from: string; to: string } {
  const anchor = ymd(anchorIn, today);
  let from: string, n: number;
  if (view === "day") { from = anchor; n = 1; }
  else if (view === "month") {
    const first = monthStart(anchor);
    const last = addDays(addMonths(first, 1), -1);
    from = weekStart(first);
    const end = addDays(weekStart(last), 7);
    n = Math.round((Date.parse(end) - Date.parse(from)) / 86400000);
  } else { from = weekStart(anchor); n = 7; }
  const dates = Array.from({ length: n }, (_, i) => addDays(from, i));
  return { anchor, dates, from, to: addDays(from, n) };
}

/** Where the arrows go: one day, one week or one month. */
export function stepAnchor(view: CalView, anchor: string, dir: -1 | 1): string {
  if (view === "day") return addDays(anchor, dir);
  if (view === "month") return addMonths(monthStart(anchor), dir);
  return addDays(weekStart(anchor), 7 * dir);
}

/** Does the view hold today? (lights up the Today button like Google) */
export function viewHasToday(view: CalView, anchor: string, today: string): boolean {
  if (view === "day") return anchor === today;
  if (view === "month") return monthStart(anchor) === monthStart(today);
  return weekStart(anchor) === weekStart(today);
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const fmt = (day: string, lang: Lang, o: Intl.DateTimeFormatOptions) =>
  dtf(lang === "it" ? "es-PE" : "en-US", { ...o, timeZone: "UTC" }).format(new Date(`${day}T12:00:00Z`));

/** "Thursday, December 11, 2026" (day) / "December 2026" (month). Week titles use monthTitle in week-view.ts. */
export function dayTitle(day: string, lang: Lang) {
  return cap(fmt(day, lang, { weekday: "long", day: "numeric", month: "long", year: "numeric" }));
}
export function monthName(day: string, lang: Lang) {
  return cap(fmt(day, lang, { month: "long", year: "numeric" }));
}

/** Minutes after midnight of an instant in a time zone (0–1439). */
export function minutesIn(iso: string, tz: string): number {
  const parts = dtf("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(iso));
  const h = Number(parts.find((p) => p.type === "hour")?.value ?? 0) % 24;
  const m = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return h * 60 + m;
}

export interface Placed { id: string; start: number; end: number }
export interface Laid { id: string; col: number; cols: number }

/**
 * Side-by-side columns for overlapping blocks in one day, as Google lays them out.
 * Blocks that touch (one ends when the next starts) don't overlap.
 */
export function layoutDay(items: Placed[]): Map<string, Laid> {
  const out = new Map<string, Laid>();
  const sorted = [...items].sort((a, b) => a.start - b.start || b.end - a.end);
  let group: { id: string; col: number; end: number }[] = [];
  let groupEnd = -1;
  const flush = () => {
    const cols = group.reduce((m, g) => Math.max(m, g.col + 1), 0);
    for (const g of group) out.set(g.id, { id: g.id, col: g.col, cols });
    group = [];
  };
  for (const it of sorted) {
    const end = Math.max(it.end, it.start + 15);
    if (group.length && it.start >= groupEnd) { flush(); groupEnd = -1; }
    // first column whose last block has ended
    const colEnds: number[] = [];
    for (const g of group) colEnds[g.col] = Math.max(colEnds[g.col] ?? -1, g.end);
    let col = colEnds.findIndex((e) => e <= it.start);
    if (col < 0) col = colEnds.length;
    group.push({ id: it.id, col, end });
    groupEnd = Math.max(groupEnd, end);
  }
  if (group.length) flush();
  return out;
}

/** Working hours used to show free time: 8 AM to 6 PM. */
export const WORK_FROM = 8 * 60, WORK_TO = 18 * 60;

/**
 * Free stretches inside working hours, after taking out busy blocks.
 * Only stretches of at least `min` minutes count (default 30), as a meeting needs room.
 */
export function freeSlots(busy: { start: number; end: number }[], from = WORK_FROM, to = WORK_TO, min = 30): { start: number; end: number }[] {
  const b = busy.map((x) => ({ start: Math.max(from, x.start), end: Math.min(to, x.end) })).filter((x) => x.end > x.start).sort((x, y) => x.start - y.start);
  const out: { start: number; end: number }[] = [];
  let at = from;
  for (const x of b) {
    if (x.start - at >= min) out.push({ start: at, end: x.start });
    at = Math.max(at, x.end);
  }
  if (to - at >= min) out.push({ start: at, end: to });
  return out;
}

/** "3h 30m" / "45m" / "3 h 30 min" */
export function hoursLabel(mins: number, lang: Lang): string {
  const h = Math.floor(mins / 60), m = mins % 60;
  if (lang === "it") return [h ? `${h} h` : "", m ? `${m} min` : ""].filter(Boolean).join(" ") || "0 min";
  return [h ? `${h}h` : "", m ? `${m}m` : ""].filter(Boolean).join(" ") || "0m";
}

/** Snap a minute of the day to the grid step (15 min), down. */
export const snap = (min: number, step = 15) => Math.max(0, Math.min(24 * 60 - step, Math.floor(min / step) * step));

export const hm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
