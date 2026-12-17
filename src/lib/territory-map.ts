// Territory map: where a rep's contacts are, how dense, and where the gaps are.
// Places are found from the city and state already on each contact, using a
// list of Peru town locations served by the app itself (public/geo/pe-places.json,
// built from the free "zipcodes" list). Nothing is sent to an outside service.

import { regionOf } from "@/lib/provinces";

export type Places = { cities: Record<string, [number, number]>; states: Record<string, [number, number]> };
export type MapStatus = "client" | "lead" | "prospect" | "other";

export interface MapContact {
  id: string;
  full_name: string;
  company_name: string | null;
  company_id: string | null;
  status: string;
  city: string | null;
  province: string | null;
  owner_id: string;
}

export interface MapPlace {
  key: string;
  city: string;
  state: string;
  lat: number;
  lon: number;
  /** Only the state was known: the dot sits in the middle of the state. */
  stateOnly: boolean;
  n: Record<MapStatus, number>;
  total: number;
  contacts: MapContact[];
}

export const statusGroup = (s: string): MapStatus => (s === "client" || s === "lead" || s === "prospect" ? s : "other");

export const normCity = (s: string) =>
  s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/\bst\.?\s/g, "saint ").replace(/\bft\.?\s/g, "fort ").replace(/\bmt\.?\s/g, "mount ")
    .replace(/[^a-z ]/g, "").replace(/\s+/g, " ").trim();

/** Names reps use that are not a postal city. */
const ALIASES: Record<string, [number, number]> = {
  "NY|queens": [40.728, -73.795], "NY|nyc": [40.754, -73.984], "NY|new york city": [40.754, -73.984], "NY|manhattan": [40.776, -73.971],
  "NY|long island": [40.789, -73.135], "NY|the bronx": [40.849, -73.878], "CA|la": [34.052, -118.244], "CA|bay area": [37.77, -122.27],
  "CA|sf": [37.769, -122.422], "DC|dc": [38.905, -77.016], "DC|washington dc": [38.905, -77.016],
};

export function locate(places: Places, city: string | null, state: string | null): { lat: number; lon: number; stateOnly: boolean } | null {
  const st = (state ?? "").toUpperCase();
  if (!st) return null;
  if (city) {
    const k = `${st}|${normCity(city)}`;
    const p = places.cities[k] ?? ALIASES[k];
    if (p) return { lat: p[0], lon: p[1], stateOnly: false };
  }
  const s = places.states[st];
  return s ? { lat: s[0], lon: s[1], stateOnly: true } : null;
}

/** One dot per city, counting clients, leads and prospects. */
export function groupByPlace(places: Places, rows: MapContact[]): { places: MapPlace[]; unplaced: MapContact[] } {
  const out = new Map<string, MapPlace>();
  const unplaced: MapContact[] = [];
  for (const c of rows) {
    const at = locate(places, c.city, c.province);
    if (!at) { unplaced.push(c); continue; }
    const state = (c.province ?? "").toUpperCase();
    const key = at.stateOnly ? `${state}|` : `${state}|${normCity(c.city ?? "")}`;
    let p = out.get(key);
    if (!p) {
      p = { key, city: at.stateOnly ? "" : (c.city ?? "").trim(), state, lat: at.lat, lon: at.lon, stateOnly: at.stateOnly, n: { client: 0, lead: 0, prospect: 0, other: 0 }, total: 0, contacts: [] };
      out.set(key, p);
    }
    p.n[statusGroup(c.status)]++;
    p.total++;
    p.contacts.push(c);
  }
  return { places: [...out.values()].sort((a, b) => b.total - a.total), unplaced };
}

/** The rep's territory: the one set on their profile, else where most of their contacts are. */
export function territoryOf(profileTerritory: string | null | undefined, rows: { province: string | null }[]): string | null {
  if (profileTerritory) return profileTerritory;
  const count = new Map<string, number>();
  for (const r of rows) { const g = regionOf(r.province); if (g) count.set(g, (count.get(g) ?? 0) + 1); }
  return [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/** Distance in km between two points. */
export function km(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const R = 6371, r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/**
 * Big US metro areas (millions of people, 2020 census, rounded). Used to show
 * large markets in a territory where the team has nobody yet.
 */
export const METROS: { city: string; state: string; pop: number }[] = [
  { city: "New York", state: "NY", pop: 20.1 }, { city: "Los Angeles", state: "CA", pop: 13.2 }, { city: "Chicago", state: "IL", pop: 9.6 },
  { city: "Dallas", state: "TX", pop: 7.6 }, { city: "Houston", state: "TX", pop: 7.1 }, { city: "Washington", state: "DC", pop: 6.4 },
  { city: "Philadelphia", state: "PA", pop: 6.2 }, { city: "Miami", state: "FL", pop: 6.1 }, { city: "Atlanta", state: "GA", pop: 6.1 },
  { city: "Boston", state: "MA", pop: 4.9 }, { city: "Phoenix", state: "AZ", pop: 4.8 }, { city: "San Francisco", state: "CA", pop: 4.7 },
  { city: "Riverside", state: "CA", pop: 4.6 }, { city: "Detroit", state: "MI", pop: 4.4 }, { city: "Seattle", state: "WA", pop: 4.0 },
  { city: "Minneapolis", state: "MN", pop: 3.7 }, { city: "San Diego", state: "CA", pop: 3.3 }, { city: "Tampa", state: "FL", pop: 3.2 },
  { city: "Denver", state: "CO", pop: 3.0 }, { city: "Baltimore", state: "MD", pop: 2.8 }, { city: "Saint Louis", state: "MO", pop: 2.8 },
  { city: "Orlando", state: "FL", pop: 2.7 }, { city: "Charlotte", state: "NC", pop: 2.7 }, { city: "San Antonio", state: "TX", pop: 2.6 },
  { city: "Portland", state: "OR", pop: 2.5 }, { city: "Sacramento", state: "CA", pop: 2.4 }, { city: "Pittsburgh", state: "PA", pop: 2.4 },
  { city: "Austin", state: "TX", pop: 2.3 }, { city: "Las Vegas", state: "NV", pop: 2.3 }, { city: "Cincinnati", state: "OH", pop: 2.3 },
  { city: "Kansas City", state: "MO", pop: 2.2 }, { city: "Columbus", state: "OH", pop: 2.1 }, { city: "Indianapolis", state: "IN", pop: 2.1 },
  { city: "Cleveland", state: "OH", pop: 2.1 }, { city: "San Jose", state: "CA", pop: 2.0 }, { city: "Nashville", state: "TN", pop: 2.0 },
  { city: "Virginia Beach", state: "VA", pop: 1.8 }, { city: "Providence", state: "RI", pop: 1.7 }, { city: "Jacksonville", state: "FL", pop: 1.6 },
  { city: "Milwaukee", state: "WI", pop: 1.6 }, { city: "Raleigh", state: "NC", pop: 1.4 }, { city: "Oklahoma City", state: "OK", pop: 1.4 },
  { city: "Memphis", state: "TN", pop: 1.3 }, { city: "Richmond", state: "VA", pop: 1.3 }, { city: "Louisville", state: "KY", pop: 1.3 },
  { city: "New Orleans", state: "LA", pop: 1.3 }, { city: "Salt Lake City", state: "UT", pop: 1.3 }, { city: "Hartford", state: "CT", pop: 1.2 },
  { city: "Buffalo", state: "NY", pop: 1.2 }, { city: "Birmingham", state: "AL", pop: 1.1 }, { city: "Rochester", state: "NY", pop: 1.1 },
  { city: "Grand Rapids", state: "MI", pop: 1.1 }, { city: "Tucson", state: "AZ", pop: 1.0 }, { city: "Honolulu", state: "HI", pop: 1.0 },
  { city: "Tulsa", state: "OK", pop: 1.0 }, { city: "Fresno", state: "CA", pop: 1.0 }, { city: "Omaha", state: "NE", pop: 1.0 },
  { city: "Bridgeport", state: "CT", pop: 0.96 }, { city: "Greenville", state: "SC", pop: 0.93 }, { city: "Albuquerque", state: "NM", pop: 0.92 },
  { city: "Bakersfield", state: "CA", pop: 0.91 }, { city: "Albany", state: "NY", pop: 0.9 }, { city: "Knoxville", state: "TN", pop: 0.88 },
  { city: "El Paso", state: "TX", pop: 0.87 }, { city: "Baton Rouge", state: "LA", pop: 0.87 }, { city: "New Haven", state: "CT", pop: 0.86 },
  { city: "Allentown", state: "PA", pop: 0.86 }, { city: "Oxnard", state: "CA", pop: 0.84 }, { city: "Columbia", state: "SC", pop: 0.83 },
  { city: "Boise", state: "ID", pop: 0.76 }, { city: "Charleston", state: "SC", pop: 0.8 }, { city: "Madison", state: "WI", pop: 0.68 },
  { city: "Des Moines", state: "IA", pop: 0.71 }, { city: "Spokane", state: "WA", pop: 0.59 }, { city: "Reno", state: "NV", pop: 0.49 },
  { city: "Anchorage", state: "AK", pop: 0.4 }, { city: "Portland", state: "ME", pop: 0.55 }, { city: "Burlington", state: "VT", pop: 0.23 },
];

export interface WhiteSpace { city: string; state: string; pop: number; lat: number; lon: number; nearestKm: number | null }

/** Big markets in the chosen states with no contact within `radiusKm`. Biggest first. */
export function whiteSpace(places: Places, have: MapPlace[], states: Set<string>, radiusKm = 60): WhiteSpace[] {
  const out: WhiteSpace[] = [];
  for (const m of METROS) {
    if (states.size && !states.has(m.state)) continue;
    const at = locate(places, m.city, m.state);
    if (!at) continue;
    const near = have.filter((p) => !p.stateOnly).map((p) => km(at, p)).sort((a, b) => a - b)[0] ?? null;
    if (near === null || near > radiusKm) out.push({ ...m, lat: at.lat, lon: at.lon, nearestKm: near === null ? null : Math.round(near) });
  }
  return out.sort((a, b) => b.pop - a.pop);
}

/** Places with prospects or leads but no client yet: where to push next. */
export const openPlaces = (ps: MapPlace[]) =>
  ps.filter((p) => p.n.client === 0 && p.n.lead + p.n.prospect > 0).sort((a, b) => b.n.lead * 2 + b.n.prospect - (a.n.lead * 2 + a.n.prospect));

/** Places where the rep already sells: most clients first. */
export const strongPlaces = (ps: MapPlace[]) => ps.filter((p) => p.n.client > 0).sort((a, b) => b.n.client - a.n.client || b.total - a.total);

/** A company as the map needs it: where it is and what kind of account it is. */
export interface MapCompany {
  id: string;
  name: string;
  city: string | null;
  province: string | null;
  account_type: string | null;
  owner_id: string | null;
}

/**
 * Where a contact counts: the state of their company when the company has one (a buyer who lives in
 * California but buys for an Illinois company counts in Illinois), else the contact's own state.
 * When the company's state is used, the company's city is used too, so the dot lands at the company.
 */
export function placeContacts<T extends MapContact>(rows: T[], companies: Pick<MapCompany, "id" | "city" | "province">[]): T[] {
  const byId = new Map(companies.map((c) => [c.id, c]));
  return rows.map((c) => {
    const co = c.company_id ? byId.get(c.company_id) : undefined;
    const st = (co?.province ?? "").trim().toUpperCase();
    if (!st) return c.province ? { ...c, province: c.province.trim().toUpperCase() } : c;
    const sameState = (c.province ?? "").trim().toUpperCase() === st;
    return { ...c, province: st, city: sameState ? c.city ?? co!.city : co!.city ?? null };
  });
}

/** Contacts and companies per state: the numbers a manager can click and check. */
export function countByState(contacts: { province: string | null }[], companies: { province: string | null }[]): Map<string, { contacts: number; companies: number }> {
  const m = new Map<string, { contacts: number; companies: number }>();
  const add = (st: string | null, k: "contacts" | "companies") => {
    const s = (st ?? "").trim().toUpperCase();
    if (!s) return;
    const r = m.get(s) ?? { contacts: 0, companies: 0 };
    r[k]++;
    m.set(s, r);
  };
  for (const c of contacts) add(c.province, "contacts");
  for (const c of companies) add(c.province, "companies");
  return m;
}
