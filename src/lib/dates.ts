// Day boundaries: each Account Executive's own time zone where passed in; US Eastern (the office reference) otherwise.
import { dtf } from "@/lib/intl-cache";
const TZ = "America/Lima";

/** Today's date (YYYY-MM-DD) on the wall clock of `tz` (the AE's own zone); Eastern when not given. */
export function localDate(d = new Date(), tz?: string): string {
  return dtf("en-CA", { timeZone: tz ? safeZone(tz) : TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

/** Minutes the zone is ahead of UTC at that moment (New York in winter = -300). */
function offsetMin(ms: number, zone: string): number {
  const p = Object.fromEntries(dtf("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute) - Math.floor(ms / 60000) * 60000) / 60000;
}

/** Date + minutes after midnight on the wall clock of `zone`, as epoch ms (right on clock-change days too). */
export function zonedMs(day: string, minutes: number, zone: string): number {
  const wall = Date.parse(`${day}T00:00:00Z`) + minutes * 60000;
  let t = wall - offsetMin(wall, zone) * 60000;
  t = wall - offsetMin(t, zone) * 60000;
  return t;
}

/** Start of the given day (YYYY-MM-DD) as an ISO timestamp: in `tz` when given, else Eastern. */
export function localDayStart(day: string, tz?: string): string {
  if (tz) return new Date(zonedMs(day, 0, safeZone(tz))).toISOString();
  // UTC offset of New York at that day's midnight (EST -5 / EDT -4). Probe at 05:00 UTC, which is
  // 00:00 or 01:00 local and always before the 2 AM clock change, so the two switch days come out right.
  const probe = new Date(`${day}T05:00:00Z`);
  const hour = Number(dtf("en-US", { timeZone: TZ, hour: "2-digit", hour12: false }).format(probe)) % 24;
  const offset = hour - 5;
  return new Date(Date.parse(`${day}T00:00:00Z`) - offset * 3600000).toISOString();
}

export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
}

/** Monday of the week containing `day`. */
export function weekStart(day: string): string {
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  return addDays(day, -((dow + 6) % 7));
}

/** A valid IANA time zone name, or the office default. Reps in California see Pacific times, not Eastern. */
export function safeZone(tz: string | null | undefined): string {
  if (!tz) return TZ;
  try {
    dtf("en-US", { timeZone: tz });
    return tz;
  } catch {
    return TZ;
  }
}

export function fmtDate(iso: string | null | undefined, lang: "it" | "en", tz?: string): string {
  if (!iso) return "";
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso);
  return dtf(lang === "it" ? "es-PE" : "en-US", { timeZone: safeZone(tz), day: "numeric", month: "short" }).format(d);
}

export function fmtTime(iso: string | null | undefined, lang: "it" | "en", tz?: string): string {
  if (!iso) return "";
  return dtf(lang === "it" ? "es-PE" : "en-US", { timeZone: safeZone(tz), hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
}

export function daysAgo(iso: string | null | undefined): number | null {
  if (!iso) return null;
  return Math.floor((Date.now() - Date.parse(iso)) / 86400000);
}

/** "today", "3 days ago", "5 weeks ago", "2 years ago": how long since the last touch. */
export function agoLabel(days: number, lang: "it" | "en"): string {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  if (days <= 0) return L("today", "hoy");
  if (days === 1) return L("yesterday", "ayer");
  if (days < 14) return L(`${days} days ago`, `hace ${days} días`);
  if (days < 60) { const w = Math.round(days / 7); return L(`${w} weeks ago`, `hace ${w} semanas`); }
  if (days < 365) { const m = Math.round(days / 30.4); return L(`${m} months ago`, `hace ${m} meses`); }
  const y = Math.floor(days / 365);
  return y === 1 ? L("1 year ago", "hace 1 año") : L(`${y} years ago`, `hace ${y} años`);
}
