import { formatAddress, toAddr, US_ZIP, type Addr } from "@/lib/orders";

/**
 * "Save as this company's address?" (joe, 14 Dec): whenever a street address is typed for an
 * account anywhere in the CRM (sales order, meeting place, Plan a day stop, business card) and the
 * account has no address yet, or a different one, the rep is asked: Yes, or Just this once.
 */

const STATES: Record<string, string> = { alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA", colorado: "CO", connecticut: "CT", delaware: "DE", "district of columbia": "DC", florida: "FL", georgia: "GA", hawaii: "HI", idaho: "ID", illinois: "IL", indiana: "IN", iowa: "IA", kansas: "KS", kentucky: "KY", louisiana: "LA", maine: "ME", maryland: "MD", massachusetts: "MA", michigan: "MI", minnesota: "MN", mississippi: "MS", missouri: "MO", montana: "MT", nebraska: "NE", nevada: "NV", "new hampshire": "NH", "new jersey": "NJ", "new mexico": "NM", "new york": "NY", "north carolina": "NC", "north dakota": "ND", ohio: "OH", oklahoma: "OK", oregon: "OR", pennsylvania: "PA", "rhode island": "RI", "south carolina": "SC", "south dakota": "SD", tennessee: "TN", texas: "TX", utah: "UT", vermont: "VT", virginia: "VA", washington: "WA", "west virginia": "WV", wisconsin: "WI", wyoming: "WY", "puerto rico": "PR" };
const CODES = new Set(Object.values(STATES));

/** "NJ", "nj 08360", "New Jersey 08360", "NJ, 08360" → state code + ZIP. */
function stateZip(s: string): { state: string; zip: string } | null {
  const m = s.trim().match(/^([A-Za-z .]+?)\.?(?:\s+(\d{5}(?:-\d{4})?))?$/);
  if (!m) return null;
  const word = m[1].trim();
  const code = word.length === 2 ? word.toUpperCase() : STATES[word.toLowerCase()];
  return code && CODES.has(code) ? { state: code, zip: m[2] ?? "" } : null;
}

/**
 * A typed US street address, split into parts: "Joe's Deli, 12 Main St, Vineland, NJ 08360"
 * → street "12 Main St", city "Vineland", state "NJ", ZIP "08360". Names before the street are
 * dropped. Null when it is not a street address (a café name, a town only, a video link).
 */
export function parseStreetAddress(text: string | null | undefined): Addr | null {
  const t = (text ?? "").trim();
  if (!t || /^https?:\/\//i.test(t) || t.length > 200) return null;
  let parts = t.split(",").map((x) => x.trim()).filter(Boolean);
  if (parts.length && /^(usa|us|united states( of america)?)$/i.test(parts[parts.length - 1])) parts = parts.slice(0, -1);
  if (parts.length < 3) return null;
  let zip = "";
  if (US_ZIP.test(parts[parts.length - 1])) zip = parts.pop()!; // "…, NJ, 08360"
  const sz = stateZip(parts.pop()!);
  if (!sz) return null;
  const city = parts.pop() ?? "";
  if (!city || /\d/.test(city)) return null;
  // The street is the last part that starts with a house number ("12 Main St", "12-14 Oak Ave").
  const street = [...parts].reverse().find((p) => /^\d+[A-Za-z]?(-\d+)?\s+\S/.test(p));
  if (!street) return null;
  return { street, city, state: sz.state, zip: zip || sz.zip };
}

const ABBR: Record<string, string> = { street: "st", avenue: "ave", av: "ave", road: "rd", boulevard: "blvd", drive: "dr", lane: "ln", court: "ct", place: "pl", highway: "hwy", parkway: "pkwy", suite: "ste", north: "n", south: "s", east: "e", west: "w", route: "rte" };
const norm = (s: string) => s.toLowerCase().replace(/[.,#]/g, " ").split(/\s+/).filter(Boolean).map((w) => ABBR[w] ?? w).join(" ");

/** True when two addresses are the same place ("12 Main Street" = "12 Main St."). A missing ZIP on either side is not a difference. */
export function sameStreetAddress(x: Addr, y: Addr): boolean {
  const a = toAddr(x), b = toAddr(y);
  if (norm(a.street) !== norm(b.street) || norm(a.city) !== norm(b.city) || a.state.toUpperCase() !== b.state.toUpperCase()) return false;
  return !a.zip || !b.zip || a.zip.slice(0, 5) === b.zip.slice(0, 5);
}

export type OfferReason = "missing" | "different";

/** Whether to ask: the account has no street address, or a different one. Null = nothing to ask. */
export function offerReason(current: Addr | null, typed: Addr | null): OfferReason | null {
  if (!typed) return null;
  if (!current || !toAddr(current).street.trim()) return "missing";
  return sameStreetAddress(current, typed) ? null : "different";
}

/** Splits a company's stored address ("12 Main St" or "12 Main St, 08360") + city/state + custom.zip into parts. */
export function companyAddr(co: { address: string | null; city: string | null; province: string | null; custom?: unknown }): Addr {
  const a = (co.address ?? "").trim();
  const m = a.match(/^(.*?)[,\s]+(\d{5}(?:-\d{4})?)$/);
  const custom = (co.custom ?? {}) as Record<string, unknown>;
  const zip = typeof custom.zip === "string" && custom.zip ? custom.zip : m ? m[2] : "";
  return { street: m ? m[1].trim() : a, city: (co.city ?? "").trim(), state: (co.province ?? "").trim().toUpperCase(), zip };
}

export { formatAddress };
