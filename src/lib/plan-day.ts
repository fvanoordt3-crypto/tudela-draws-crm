// "Plan a day": one way to plan visits from Companies and from Contacts.
// A stop is always an account (the place the relationship lives), optionally with the person you meet,
// and optionally somewhere else than the account's address (a coffee shop, a show, the buyer's office).
// Pure helpers here, so they are tested.

export type Lang = "en" | "it";

/** The planned visit's title on My Day and in the calendar: "Visit: Esposito Market (Anna Rossi) · at Starbucks, 5th Ave". */
export function planTitle(name: string, person: string | null, place: string | null, lang: Lang): string {
  const who = person && person !== name ? `${name} (${person})` : name;
  const at = place?.trim() ? ` · ${lang === "it" ? "en" : "at"} ${place.trim()}` : "";
  return `${lang === "it" ? "Visita" : "Visit"}: ${who}${at}`.slice(0, 200);
}

/** The note saved on the visit activity. */
export function visitBody(place: string | null, note: string | null): string | null {
  const parts = [place?.trim() ? `Met at ${place.trim()}` : "", note?.trim() ?? ""].filter(Boolean);
  return parts.length ? parts.join("\n").slice(0, 1000) : null;
}

/**
 * Arrival time at each stop: start at `start` (HH:MM) at the first stop, stay `visitMin`,
 * then drive the leg to the next. `legs[i]` = drive minutes from stop i to stop i+1.
 * Returns minutes after midnight for each stop.
 */
export function arrivalTimes(start: string, legs: number[], visitMin: number, count: number): number[] {
  const [h, m] = start.split(":").map(Number);
  let t = (Number.isFinite(h) ? h : 9) * 60 + (Number.isFinite(m) ? m : 0);
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    out.push(t);
    t += visitMin + (legs[i] ?? 0);
  }
  return out;
}

/** 545 -> "09:05" */
export const hhmm = (min: number) => `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

/** "Visit … · at X" -> "X" (the place saved in a planned visit's title). */
export const placeFromTitle = (title: string) => title.match(/ · (?:at|presso) (.+)$/)?.[1] ?? null;

/** A planned visit on My Day, with the account's address (or the person's town when there is no account). */
export interface DayVisit { title: string; due_at: string | null; name: string | null; address: string | null; city: string | null; state: string | null }

/**
 * "Drive this route": the day's planned visits, in time order, as Google Maps stops.
 * A meeting place typed in Plan a day (saved in the title, "· at Starbucks, 5th Ave") wins over the account's address;
 * a bare place name ("Starbucks") keeps the account's town so Maps finds the right one. Same stop twice in a row counts once.
 */
export function dayRouteStops(visits: DayVisit[]): { label: string; address: string | null; company: string | null; city: string | null; state: string | null }[] {
  const out: ReturnType<typeof dayRouteStops> = [];
  for (const v of [...visits].sort((a, b) => (a.due_at ?? "").localeCompare(b.due_at ?? ""))) {
    const place = placeFromTitle(v.title)?.trim();
    const label = v.name ?? v.title;
    const s = place
      ? { label, address: place, company: null, city: /,/.test(place) ? null : v.city, state: /,/.test(place) ? null : v.state }
      : { label, address: v.address, company: v.name, city: v.city, state: v.state };
    const prev = out[out.length - 1];
    if (prev && prev.address === s.address && prev.company === s.company && prev.city === s.city && prev.state === s.state) continue;
    out.push(s);
  }
  return out;
}
