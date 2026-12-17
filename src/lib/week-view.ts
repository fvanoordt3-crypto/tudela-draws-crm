// The calendar week as reps read it: Monday to Sunday under the month's name.
// Pure date helpers (YYYY-MM-DD strings, no time zones), so they are tested.
import { dtf } from "@/lib/intl-cache";
import { addDays, weekStart } from "./dates";

export type Lang = "en" | "it";
const locale = (lang: Lang) => (lang === "it" ? "es-PE" : "en-US");
const at = (day: string) => new Date(`${day}T12:00:00Z`);
const fmt = (day: string, lang: Lang, o: Intl.DateTimeFormatOptions) => dtf(locale(lang), { ...o, timeZone: "UTC" }).format(at(day));
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export interface WeekDay {
  date: string;       // YYYY-MM-DD
  weekday: string;    // "Mon" / "Lun"
  weekdayLong: string; // "Monday" / "Lunedì"
  dayNum: number;     // 7
  month: string;      // "Dec" / "dic"
  isToday: boolean;
  isWeekend: boolean;
  isPast: boolean;
}

/** Monday to Sunday of the week that holds `anyDay`. */
export function weekDays(anyDay: string, today: string, lang: Lang): WeekDay[] {
  const monday = weekStart(anyDay);
  return Array.from({ length: 7 }, (_, i) => {
    const date = addDays(monday, i);
    return {
      date,
      weekday: cap(fmt(date, lang, { weekday: "short" }).replace(".", "")),
      weekdayLong: cap(fmt(date, lang, { weekday: "long" })),
      dayNum: Number(date.slice(8, 10)),
      month: fmt(date, lang, { month: "short" }).replace(".", ""),
      isToday: date === today,
      isWeekend: i >= 5,
      isPast: date < today,
    };
  });
}

/** "December 2026", or "November – December 2026" / "December 2026 – January 2027" when the week crosses a month. */
export function monthTitle(monday: string, lang: Lang): string {
  const sunday = addDays(monday, 6);
  const m = (d: string) => cap(fmt(d, lang, { month: "long" }));
  const y = (d: string) => d.slice(0, 4);
  if (monday.slice(0, 7) === sunday.slice(0, 7)) return `${m(monday)} ${y(monday)}`;
  if (y(monday) === y(sunday)) return `${m(monday)} – ${m(sunday)} ${y(sunday)}`;
  return `${m(monday)} ${y(monday)} – ${m(sunday)} ${y(sunday)}`;
}

/** ISO 8601 week number (weeks start Monday; week 1 holds the first Thursday). */
export function isoWeek(day: string): number {
  const d = new Date(`${day}T00:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7; // 0 = Monday
  d.setUTCDate(d.getUTCDate() - dow + 3); // Thursday of this week
  const firstThu = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  const firstDow = (firstThu.getUTCDay() + 6) % 7;
  firstThu.setUTCDate(firstThu.getUTCDate() - firstDow + 3);
  return 1 + Math.round((d.getTime() - firstThu.getTime()) / (7 * 86400000));
}

/** "This week", "Last week", "Next week", or null for any other week. */
export function relativeWeek(monday: string, today: string, lang: Lang): string | null {
  const diff = Math.round((Date.parse(monday) - Date.parse(weekStart(today))) / (7 * 86400000));
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  if (diff === 0) return L("This week", "Esta semana");
  if (diff === -1) return L("Last week", "Semana pasada");
  if (diff === 1) return L("Next week", "Próxima semana");
  return null;
}

/** Share of the week's planned work that is done, 0–100 (null when nothing was planned or done). */
export function completion(done: number, pending: number): number | null {
  const total = done + pending;
  return total ? Math.round((done / total) * 100) : null;
}
