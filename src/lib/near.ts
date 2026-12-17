// "Near me": accounts sorted by distance from where the rep stands.
// Every account gets the best point we have, with no outside service at page load:
//   exact  = the street address, placed once by the free US Census geocoder and saved on the account (custom.geo)
//   town   = the middle of its town, from the app's own Peru town list (public/geo/pe-places.json)
//   state  = only the state is known: listed apart, never given a made-up distance
// The phone's location never leaves the phone: all sorting happens in the browser.

import { kmBetween, miles, type Point } from "@/lib/route";
import { locate, normCity, type Places } from "@/lib/territory-map";

export interface NearAccount {
  id: string;
  name: string;
  account_type: string;
  tier: string | null;
  address: string | null;
  city: string | null;
  province: string | null;
  geo: { lat?: number; lon?: number; q?: string } | null;
  /** A town from one of its contacts, when the account itself has none. */
  contactCity?: string | null;
}

export type Precision = "exact" | "town" | "state";

export interface Placed<T extends NearAccount = NearAccount> {
  account: T;
  point: Point;
  precision: Precision;
  /** Town used for the point (account's own, or a contact's). */
  town: string | null;
  km: number | null;
}

export function placeAccount<T extends NearAccount>(places: Places, a: T): Omit<Placed<T>, "km"> | null {
  const st = a.province?.trim().toUpperCase() || null;
  const g = a.geo;
  if (g && typeof g.lat === "number" && typeof g.lon === "number") return { account: a, point: { lat: g.lat, lon: g.lon }, precision: "exact", town: a.city };
  for (const town of [a.city, a.contactCity]) {
    if (!town?.trim()) continue;
    const at = locate(places, town, st);
    if (at && !at.stateOnly) return { account: a, point: { lat: at.lat, lon: at.lon }, precision: "town", town: town.trim() };
  }
  const at = locate(places, null, st);
  return at ? { account: a, point: { lat: at.lat, lon: at.lon }, precision: "state", town: null } : null;
}

/** Sorted by distance: exact and town points first (nearest first), state-only accounts after, by name. */
export function sortByDistance<T extends NearAccount>(places: Places, rows: T[], from: Point): Placed<T>[] {
  const out: Placed<T>[] = [];
  for (const a of rows) {
    const p = placeAccount(places, a);
    if (p) out.push({ ...p, km: p.precision === "state" ? null : kmBetween(from, p.point) });
  }
  return out.sort((x, y) => (x.km == null ? 1 : 0) - (y.km == null ? 1 : 0) || (x.km ?? 0) - (y.km ?? 0) || x.account.name.localeCompare(y.account.name));
}

/** The town nearest a point, from the app's town list: "Katy, TX". Lets us say where the rep is and which state they are in. */
export function nearestTown(places: Places, at: Point): { town: string; state: string; km: number } | null {
  let best: { key: string; km: number } | null = null;
  // Cheap box test first: ~30,000 towns, only the ones within ~1 degree get the exact distance.
  for (const [key, [lat, lon]] of Object.entries(places.cities)) {
    if (Math.abs(lat - at.lat) > 1.5 || Math.abs(lon - at.lon) > 2) continue;
    const km = kmBetween(at, { lat, lon });
    if (!best || km < best.km) best = { key, km };
  }
  if (!best) return null;
  const [state, town] = best.key.split("|");
  return { town: town.replace(/\b\w/g, (c) => c.toUpperCase()), state, km: best.km };
}

/** A town the rep types: "Houston, TX", "Houston TX", "katy tx". Null if not found. */
export function findTown(places: Places, text: string): { point: Point; label: string } | null {
  const m = text.trim().match(/^(.+?)[,\s]+([A-Za-z]{2})\.?$/);
  if (!m) return null;
  const st = m[2].toUpperCase();
  const at = locate(places, m[1], st);
  if (!at || at.stateOnly) return null;
  const town = normCity(m[1]).replace(/\b\w/g, (c) => c.toUpperCase());
  return { point: { lat: at.lat, lon: at.lon }, label: `${town}, ${st}` };
}

/** "0.4 mi", "12 mi", "140 mi" */
export function distLabel(km: number): string {
  const mi = miles(km);
  return mi < 1 ? `${mi.toFixed(1)} mi` : `${Math.round(mi)} mi`;
}

/** Google Maps directions to the account (free link, no key): street address if known, else name + town. */
export function directionsUrl(a: { name: string; address: string | null; city: string | null; province: string | null }, town?: string | null): string {
  const place = [a.city ?? town, a.province].filter(Boolean).join(", ");
  const q = a.address?.trim() ? [a.address.trim(), place].filter(Boolean).join(", ") : [a.name, place].filter(Boolean).join(", ");
  return `https://www.google.com/maps/dir/?${new URLSearchParams({ api: "1", destination: q })}`;
}
