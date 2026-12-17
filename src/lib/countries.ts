/**
 * Countries for contacts outside the US. Contacts default to "US" and use the State
 * field; any other country has no US state (a Spanish postcode is not a US zip code).
 * Names come from the browser in the user's language (Intl.DisplayNames).
 */

/** The countries offered in the picker, the most likely first. */
export const COUNTRY_CODES = [
  "PE", "US", "ES", "MX", "CL", "AR", "CO", "EC", "BO", "BR", "IT", "CA", "FR", "DE", "PT", "GB", "IE", "NL", "BE", "CH", "AT", "LU",
  "DK", "SE", "NO", "FI", "PL", "CZ", "SK", "HU", "RO", "GR", "HR", "SI", "MT", "CY",
  "UY", "EC", "VE", "CR", "PA", "GT", "DO", "PR", "AU", "JP", "CN", "TR", "IL", "AE",
] as const;

/** International calling codes ("ES" -> "34"). */
export const CALLING_CODES: Record<string, string> = {
  US: "1", CA: "1", PR: "1", DO: "1", IT: "39", ES: "34", MX: "52", FR: "33", DE: "49", PT: "351", GB: "44", IE: "353", NL: "31", BE: "32", CH: "41",
  AT: "43", LU: "352", DK: "45", SE: "46", NO: "47", FI: "358", PL: "48", CZ: "420", SK: "421", HU: "36", RO: "40", GR: "30", HR: "385", SI: "386",
  MT: "356", CY: "357", AR: "54", BR: "55", CL: "56", CO: "57", PE: "51", UY: "598", EC: "593", VE: "58", CR: "506", PA: "507", GT: "502",
  AU: "61", JP: "81", CN: "86", TR: "90", IL: "972", AE: "971",
};

/** "ES" -> "Spain" / "Spagna". */
export function countryName(code: string | null | undefined, lang: "it" | "en" = "en"): string {
  if (!code) return "";
  try { return new Intl.DisplayNames([lang === "it" ? "es" : lang], { type: "region" }).of(code) ?? code; } catch { return code; }
}

/** A valid two-letter country code from a form value, or "US". */
export function normalizeCountry(raw: unknown): string {
  const s = String(raw ?? "").trim().toUpperCase();
  return /^[A-Z]{2}$/.test(s) ? s : "PE";
}

/**
 * A number written the way it is dialled inside its country, turned into the
 * international form: "612 345 678" in Spain -> "+34 612 345 678", "030 1234567" in
 * Germany -> "+49 30 1234567" (the leading 0 is dropped), "06 1234567" in Italy ->
 * "+39 06 1234567" (Italy keeps it). Numbers that already have a "+" are left alone.
 */
export function internationalPhone(raw: string, country: string): string {
  const s = raw.trim();
  if (!s || s.startsWith("+")) return s;
  if (s.startsWith("00")) return "+" + s.slice(2).trim();
  const cc = CALLING_CODES[country];
  if (!cc) return s;
  const local = country === "IT" || country === "SM" ? s : s.replace(/^0(?=\d)/, "").replace(/^\(0\)\s*/, "");
  return `+${cc} ${local}`;
}

/**
 * The value saved in the "province" column for a record in this country: the US state for the US,
 * "MX" for Mexico (a territory area of its own, covered by a rep like a state; joe 16 Dec 2026),
 * nothing for any other country.
 */
export function areaFor(country: string, usState: string | null): string | null {
  if (country === "PE") return usState;
  return country === "MX" ? "MX" : null;
}
