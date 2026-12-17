/**
 * Keep-in-touch rhythm by account tier (benchmark idea, 14 Dec 2026).
 * A = every 30 days, B = every 60, C = every 90, D = every 120 (about 3 times a year; Joseph Saracino,
 * 16 Dec 2026: some customers only need a touch a few times a year). Accounts with no tier yet keep the
 * old rule (30 days), so nothing drops off My day until a rep or manager sets a tier.
 */
export type Tier = "a" | "b" | "c" | "d";

export const TIERS: Tier[] = ["a", "b", "c", "d"];

export const TIER_DAYS: Record<Tier, number> = { a: 30, b: 60, c: 90, d: 120 };
/** Days for an account with no tier: the same 30 days My day used before tiers. */
export const NO_TIER_DAYS = 30;
/** The shortest rhythm; anything touched more recently than this is never due. */
export const MIN_RHYTHM_DAYS = Math.min(NO_TIER_DAYS, ...Object.values(TIER_DAYS));

export const TIER_LABEL: Record<Tier, { en: string; it: string; hint: { en: string; it: string } }> = {
  a: { en: "A", it: "A", hint: { en: "Key account: every 30 days", it: "Cliente clave: cada 30 días" } },
  b: { en: "B", it: "B", hint: { en: "Regular: every 60 days", it: "Regular: cada 60 días" } },
  c: { en: "C", it: "C", hint: { en: "Occasional: every 90 days", it: "Ocasional: cada 90 días" } },
  d: { en: "D", it: "D", hint: { en: "Light touch: every 120 days (about 3 times a year)", it: "Ligero: cada 120 días (unas 3 veces al año)" } },
};

export function asTier(v: unknown): Tier | null {
  const s = typeof v === "string" ? v.trim().toLowerCase() : "";
  return (TIERS as string[]).includes(s) ? (s as Tier) : null;
}

export function rhythmDays(tier: unknown): number {
  const t = asTier(tier);
  return t ? TIER_DAYS[t] : NO_TIER_DAYS;
}

const DAY = 86400000;

/**
 * How late a touch is. `last` is the last contact (ISO date or time) or null for never.
 * Returns days past the rhythm (0 = due today, negative = not due yet), or null when never contacted.
 */
export function daysLate(last: string | null | undefined, tier: unknown, now: Date = new Date()): number | null {
  if (!last) return null;
  const t = Date.parse(last.length === 10 ? `${last}T12:00:00Z` : last);
  if (Number.isNaN(t)) return null;
  return Math.floor((now.getTime() - t) / DAY) - rhythmDays(tier);
}

/** Due when never contacted or the rhythm has passed. */
export function isDue(last: string | null | undefined, tier: unknown, now: Date = new Date()): boolean {
  const late = daysLate(last, tier, now);
  return late === null || late >= 0;
}

/** Most urgent first: tier A before B before C before D before no tier, then most days late (never = latest). */
export function byUrgency<T extends { tier: unknown; last: string | null }>(now: Date = new Date()) {
  const rank = (t: unknown) => ({ a: 0, b: 1, c: 2, d: 3 })[asTier(t) ?? "x" as Tier] ?? 4;
  return (x: T, y: T) => rank(x.tier) - rank(y.tier) || (daysLate(y.last, y.tier, now) ?? 99999) - (daysLate(x.last, x.tier, now) ?? 99999);
}
