/**
 * The date range behind My Day, the dashboards, deals and contacts: this calendar
 * week ("week", Monday to today), the last 7 / 28 / 90 days, a whole calendar year
 * ("2026") or a single month ("2026-11"). Each period
 * knows the one to compare with: the days before, the month before, the year before.
 * A year or month still in progress is compared with the same number of days of
 * the one before, so "this year so far" is never set against a whole year.
 */
import { addDays, localDate, localDayStart, weekStart } from "@/lib/dates";

export type PeriodKind = "week" | "days" | "month" | "year";

export interface Period {
  key: string;
  kind: PeriodKind;
  /** First and last day (YYYY-MM-DD, inclusive). `to` is today for a period still running. */
  from: string; to: string;
  prevFrom: string; prevTo: string;
  /** The same as timestamps: `fromIso` inclusive, `toIso` exclusive (start of the day after `to`). */
  fromIso: string; toIso: string; prevFromIso: string; prevToIso: string;
  year: number;
  month: number | null;
  days: number;
}

const DAY_KEYS: Record<string, number> = { "7d": 7, "28d": 28, "90d": 90 };
export const DAY_PRESETS = ["7d", "28d", "90d"] as const;

const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const pad = (n: number) => String(n).padStart(2, "0");
const diff = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

function build(key: string, kind: PeriodKind, from: string, fullTo: string, prevFrom: string, prevFullTo: string, today: string, year: number, month: number | null): Period {
  const to = fullTo > today ? today : fullTo;
  const span = diff(from, to);
  // Only a period still running is compared with the same number of days; a finished one with the whole.
  const prevTo = fullTo > today && addDays(prevFrom, span) < prevFullTo ? addDays(prevFrom, span) : prevFullTo;
  return {
    key, kind, from, to, prevFrom, prevTo,
    fromIso: localDayStart(from), toIso: localDayStart(addDays(to, 1)),
    prevFromIso: localDayStart(prevFrom), prevToIso: localDayStart(addDays(prevTo, 1)),
    year, month, days: span + 1,
  };
}

export function parsePeriod(raw: string | undefined, def = "28d", today = localDate()): Period {
  const key = raw ?? def;
  if (key === "week") {
    const mon = weekStart(today);
    return build(key, "week", mon, addDays(mon, 6), addDays(mon, -7), addDays(mon, -1), today, Number(today.slice(0, 4)), null);
  }
  const n = DAY_KEYS[key];
  if (n) return build(key, "days", addDays(today, -(n - 1)), today, addDays(today, -(2 * n - 1)), addDays(today, -n), today, Number(today.slice(0, 4)), null);
  const ym = /^(\d{4})-(\d{2})$/.exec(key);
  if (ym) {
    const y = Number(ym[1]), m = Number(ym[2]);
    if (m >= 1 && m <= 12 && y >= 2000 && y <= 2100) {
      const py = m === 1 ? y - 1 : y, pm = m === 1 ? 12 : m - 1;
      return build(key, "month", `${y}-${pad(m)}-01`, `${y}-${pad(m)}-${pad(daysInMonth(y, m))}`, `${py}-${pad(pm)}-01`, `${py}-${pad(pm)}-${pad(daysInMonth(py, pm))}`, today, y, m);
    }
  }
  const yy = /^(\d{4})$/.exec(key);
  if (yy) {
    const y = Number(yy[1]);
    if (y >= 2000 && y <= 2100) return build(key, "year", `${y}-01-01`, `${y}-12-31`, `${y - 1}-01-01`, `${y - 1}-12-31`, today, y, null);
  }
  return key === def ? parsePeriod("28d", "28d", today) : parsePeriod(def, def, today);
}

const MONTHS_EN = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MONTHS_IT = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"]; // Spanish ("it" = Spanish in this app)
export const monthName = (m: number, lang: "it" | "en", short = false) => {
  const s = (lang === "it" ? MONTHS_IT : MONTHS_EN)[m - 1];
  return short ? s.slice(0, 3).replace(/^./, (c) => c.toUpperCase()) : lang === "it" ? s : s;
};

/** Words for headings: what we are looking at and what it is compared with. */
export function describePeriod(p: Period, lang: "it" | "en"): { label: string; prev: string } {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  if (p.kind === "week") return { label: L("this week", "esta semana"), prev: L("last week", "la semana pasada") };
  if (p.kind === "days") {
    const l = p.days === 7 ? L("7 days", "7 días") : p.days === 28 ? L("4 weeks", "4 semanas") : L("90 days", "90 días");
    return { label: L(`the last ${l}`, `los últimos ${l}`), prev: L(`the ${l} before`, `los ${l} anteriores`) };
  }
  if (p.kind === "month") {
    const py = p.month === 1 ? p.year - 1 : p.year, pm = p.month === 1 ? 12 : (p.month as number) - 1;
    return { label: `${monthName(p.month as number, lang)} ${p.year}`, prev: `${monthName(pm, lang)} ${py}` };
  }
  return { label: String(p.year), prev: String(p.year - 1) };
}

/** Short label for a card or tile ("Won, 4 weeks"). */
export function shortPeriod(p: Period, lang: "it" | "en"): string {
  if (p.kind === "week") return lang === "it" ? "Esta semana" : "This week";
  if (p.kind === "days") return p.days === 7 ? (lang === "it" ? "7 días" : "7 days") : p.days === 28 ? (lang === "it" ? "4 semanas" : "4 weeks") : (lang === "it" ? "90 días" : "90 days");
  if (p.kind === "month") return `${monthName(p.month as number, lang, true)} ${p.year}`;
  return String(p.year);
}

/** True when an ISO timestamp or date falls in [from, to] days. */
export const inDays = (iso: string | null | undefined, from: string, to: string) => !!iso && iso.slice(0, 10) >= from && iso.slice(0, 10) <= to;

/** Tudela Draws CRM started in 2026; the year pickers list the years since then (at most the last four). */
export const START_YEAR = 2026;
export function pickerYears(today = localDate()): number[] {
  const cur = Number(today.slice(0, 4));
  const first = Math.max(START_YEAR, cur - 3);
  return Array.from({ length: cur - first + 1 }, (_, i) => first + i);
}
