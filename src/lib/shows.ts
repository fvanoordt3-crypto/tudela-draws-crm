// Shared types and helpers for trade shows.

import { nf } from "@/lib/intl-cache";
export interface ShowRow {
  id: string;
  name: string;
  kind: string;
  city: string | null;
  state: string | null;
  starts_on: string;
  ends_on: string | null;
  booth_cost: number;
  travel_cost: number;
  hotel_nights: number;
  hotel_cost: number;
  other_cost: number;
  attendees: string[];
  notes: string | null;
  owner_id: string;
  /** Which show this is a year of, when the name alone can't tell (null = from the name). */
  series?: string | null;
}

export const usd = (n: number) => nf("es-PE", { style: "currency", currency: "PEN", maximumFractionDigits: 0 }).format(n);

export const showTotal = (s: ShowRow) => Number(s.booth_cost) + Number(s.travel_cost) + Number(s.hotel_cost) + Number(s.other_cost);

/** Tag a show's contacts by show and year ("winter fancy food 2027"), so next year's attendees can be emailed. */
export function showTag(name: string, year: number): string {
  const base = name.replace(/\b(19|20)\d{2}\b/g, "").replace(/\s+/g, " ").trim().toLowerCase();
  return `${base} ${year}`.slice(0, 60);
}
