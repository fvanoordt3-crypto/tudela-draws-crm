// Helpers for the shared date box (components/date-input.tsx).

import { dtf } from "@/lib/intl-cache";
type Lang = "en" | "it";
const pad = (n: number) => String(n).padStart(2, "0");

/** Today on this phone/laptop's own clock (a rep in California at 10 PM is still "today"). */
export function deviceToday(d = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** "Tue 15 Dec 2026" / "mar 15 dic 2026": the day in words, so nobody misreads 12/01 vs 01/12. */
export function formatDay(ymd: string, lang: Lang): string {
  const [y, m, d] = ymd.split("-").map(Number);
  if (!y || !m || !d) return ymd;
  const dt = new Date(Date.UTC(y, m - 1, d, 12));
  return dtf(lang === "it" ? "es-PE" : "en-US", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(dt);
}

/** The warning when someone taps a day before the first allowed one. */
export function pastDateMessage(lang: Lang, fromToday = true): string {
  if (lang === "it") return fromToday ? "Non si può scegliere un giorno passato. Scegli oggi o un giorno futuro." : "Quel giorno è troppo presto. Scegli un giorno successivo.";
  return fromToday ? "You can't pick a day in the past. Choose today or a later day." : "That day is too early. Choose a later day.";
}
