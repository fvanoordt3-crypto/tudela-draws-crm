// "Met at a show?" picker (joe, 12 Dec 2026): if a show is on today, it comes first and is
// picked for the rep; otherwise the rep types a few letters to find any show.
import { foldText, fuzzyScore } from "./fuzzy";
import { editionLabel, showKey } from "./show-series";

export interface PickShow { id: string; name: string; starts_on: string; ends_on?: string | null; city?: string | null; series?: string | null }

/** Today's date on the rep's own device, as YYYY-MM-DD (not UTC: a show day ends at local midnight). */
export function localDay(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const lastDay = (s: PickShow) => (s.ends_on && s.ends_on >= s.starts_on ? s.ends_on : s.starts_on);
const dayNum = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86400000;

/** True when the show runs on this day (first to last day, both included). */
export const isOn = (s: PickShow, today: string) => s.starts_on <= today && today <= lastDay(s);

/** Days between the show and today: 0 while it runs, else days to its start or since its end. */
export function daysAway(s: PickShow, today: string): number {
  if (isOn(s, today)) return 0;
  return today < s.starts_on ? dayNum(s.starts_on) - dayNum(today) : dayNum(today) - dayNum(lastDay(s));
}

/** The show on today, if any. Two at once: the one that started last (the rep is most likely there now). */
export function showToday<T extends PickShow>(shows: T[], today: string): T | null {
  const on = shows.filter((s) => isOn(s, today)).sort((a, b) => b.starts_on.localeCompare(a.starts_on));
  return on[0] ?? null;
}

/** Days after a show ends during which it still counts as "just happened" (cards typed up after the show). */
export const RECENT_DAYS = 7;

/**
 * Shows to list under the box. Nothing typed: today's show first, then shows that just ended (a week) or are
 * coming up, closest first (just ended before coming up, at the same distance), then older ones. Typed: forgiving name search
 * ("fancy fod", "wff", "pizza 2026"), best match first, closer in time breaking ties.
 */
export function rankShows<T extends PickShow>(shows: T[], query: string, today: string, limit = 8): T[] {
  const q = foldText(query);
  // A show that ended more than a week ago drops below every show still to come (demo 17 Dec: in
  // December the picker offered November's PLMA before January's Winter Fancy Food Show).
  const bucket = (s: T) => (isOn(s, today) ? 0 : lastDay(s) >= today || daysAway(s, today) <= RECENT_DAYS ? 1 : 2);
  const near = (a: T, b: T) => {
    const ba = bucket(a), bb = bucket(b);
    if (ba !== bb) return ba - bb;
    const da = daysAway(a, today), db = daysAway(b, today);
    if (da !== db) return da - db;
    const pastA = lastDay(a) < today, pastB = lastDay(b) < today;
    return pastA === pastB ? 0 : pastA ? -1 : 1;
  };
  if (!q) return [...shows].sort(near).slice(0, limit);
  const scored: [T, number][] = [];
  for (const s of shows) {
    const hay = `${editionLabel(s)} ${s.series ?? ""} ${showKey(s.series || s.name)} ${s.city ?? ""}`;
    const score = fuzzyScore(q, hay);
    if (score) scored.push([s, score]);
  }
  return scored.sort((a, b) => b[1] - a[1] || near(a[0], b[0])).map(([s]) => s).slice(0, limit);
}

const MONTHS = {
  en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  it: ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "set", "oct", "nov", "dic"],
};

/** "Jan 17–19, 2027" / "17–19 gen 2027", for the line under each show. */
export function showDates(s: PickShow, lang: string): string {
  const m = lang === "it" ? MONTHS.it : MONTHS.en;
  const [y1, m1, d1] = s.starts_on.split("-").map(Number);
  const [y2, m2, d2] = lastDay(s).split("-").map(Number);
  const it = lang === "it";
  if (y1 === y2 && m1 === m2 && d1 === d2) return it ? `${d1} ${m[m1 - 1]} ${y1}` : `${m[m1 - 1]} ${d1}, ${y1}`;
  if (y1 === y2 && m1 === m2) return it ? `${d1}–${d2} ${m[m1 - 1]} ${y1}` : `${m[m1 - 1]} ${d1}–${d2}, ${y1}`;
  if (y1 === y2) return it ? `${d1} ${m[m1 - 1]} – ${d2} ${m[m2 - 1]} ${y1}` : `${m[m1 - 1]} ${d1} – ${m[m2 - 1]} ${d2}, ${y1}`;
  return it ? `${d1} ${m[m1 - 1]} ${y1} – ${d2} ${m[m2 - 1]} ${y2}` : `${m[m1 - 1]} ${d1}, ${y1} – ${m[m2 - 1]} ${d2}, ${y2}`;
}

/** Short "when" tag: Today / Tomorrow / In 5 days / Yesterday / 3 days ago (only within two weeks). */
export function whenTag(s: PickShow, today: string, lang: string): string {
  const it = lang === "it";
  if (isOn(s, today)) return it ? "Hoy" : "Today";
  const d = daysAway(s, today);
  if (d > 14) return "";
  if (today < s.starts_on) return d === 1 ? (it ? "Mañana" : "Tomorrow") : it ? `En ${d} días` : `In ${d} days`;
  return d === 1 ? (it ? "Ayer" : "Yesterday") : it ? `Hace ${d} días` : `${d} days ago`;
}
