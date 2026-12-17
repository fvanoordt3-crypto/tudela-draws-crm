// Day-of-visits route: a Google Maps directions link (free, no API key) that
// starts from where the rep is now and visits the stops in the best order the
// rep chose. Google allows up to 9 stops plus the destination in a link.

export interface Stop { label: string; address: string | null; company: string | null; city: string | null; state: string | null }

export const MAX_STOPS = 10;

/** The text Google Maps should search for: the street address if we have one, otherwise the business name and town. */
export function stopQuery(s: Stop): string | null {
  const town = [s.city, s.state].filter(Boolean).join(", ");
  if (s.address?.trim()) return [s.address.trim(), town].filter(Boolean).join(", ");
  if (s.company?.trim() && town) return `${s.company.trim()}, ${town}`;
  return town || null;
}

export function googleRouteUrl(stops: Stop[]): string | null {
  const qs = stops.map(stopQuery).filter((q): q is string => !!q).slice(0, MAX_STOPS);
  if (!qs.length) return null;
  const dest = qs[qs.length - 1];
  const way = qs.slice(0, -1);
  const p = new URLSearchParams({ api: "1", destination: dest, travelmode: "driving" });
  if (way.length) p.set("waypoints", way.join("|"));
  return `https://www.google.com/maps/dir/?${p.toString()}`;
}

// ---- Day fit: does this list of visits fit in one working day? ----
// Straight-line distance times a road factor, at a speed that drops in town
// (short hops in LA or NYC traffic) and rises on highways. An estimate to plan with,
// not a navigation time: Google Maps gives the real one when the route is opened.

export interface Point { lat: number; lon: number }

/** A working day on the road, in minutes (8:30 to 17:30). */
export const DAY_MINUTES = 9 * 60;

export function kmBetween(a: Point, b: Point): number {
  const R = 6371, r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Estimated driving minutes for a straight-line distance in km. */
export function driveMinutes(km: number): number {
  if (km < 0.3) return 0;
  const road = km * 1.35;
  const kmh = km < 15 ? 28 : km < 60 ? 45 : 80; // city traffic, suburbs, highway
  return Math.round((road / kmh) * 60 + 5); // + parking and walking in
}

export const miles = (km: number) => km * 0.621371;

export interface DayPlan {
  legs: { km: number; min: number }[]; // legs[i] = drive from stop i to stop i+1
  driveMin: number;
  visitMin: number;
  totalMin: number;
  fits: boolean;
}

/** Drive + visit time for stops in this order. Stops without a location add visit time only. */
export function planDay(stops: (Point | null)[], visitMinutes: number): DayPlan {
  const legs: { km: number; min: number }[] = [];
  for (let i = 0; i + 1 < stops.length; i++) {
    const a = stops[i], b = stops[i + 1];
    const k = a && b ? kmBetween(a, b) : 0;
    legs.push({ km: k, min: a && b ? driveMinutes(k) : 0 });
  }
  const driveMin = legs.reduce((s, l) => s + l.min, 0);
  const visitMin = stops.length * visitMinutes;
  const totalMin = driveMin + visitMin;
  return { legs, driveMin, visitMin, totalMin, fits: totalMin <= DAY_MINUTES };
}

/** Shortest-looking order: start at the first stop, always drive to the nearest one left. */
export function nearestOrder<T extends { point: Point | null }>(stops: T[]): T[] {
  if (stops.length < 3) return stops;
  const left = stops.slice(1);
  const out = [stops[0]];
  while (left.length) {
    const cur = out[out.length - 1].point;
    let best = 0;
    if (cur) {
      let bestKm = Infinity;
      left.forEach((s, i) => { const k = s.point ? kmBetween(cur, s.point) : Infinity; if (k < bestKm) { bestKm = k; best = i; } });
    }
    out.push(left.splice(best, 1)[0]);
  }
  return out;
}

/** Hours and minutes, e.g. "6 h 40". */
export const hm = (min: number) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")}`);

// ---- Street address to map point: US Census Bureau geocoder (free, no key, US addresses only) ----

export function censusUrl(oneLine: string): string {
  const p = new URLSearchParams({ address: oneLine, benchmark: "Public_AR_Current", format: "json" });
  return `https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?${p}`;
}

/** The first match's point, or null. The Census answer gives x = longitude, y = latitude. */
export function parseCensus(json: unknown): Point | null {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const m = (json as any)?.result?.addressMatches?.[0]?.coordinates;
  const lat = Number(m?.y), lon = Number(m?.x);
  return Number.isFinite(lat) && Number.isFinite(lon) && m ? { lat, lon } : null;
}
