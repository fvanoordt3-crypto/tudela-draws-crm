// Meeting places: a tap opens Google Maps (the Maps app on a phone), and free
// suggestions while typing from OpenStreetMap (Photon, no key, no billing).

/** A Google Maps link for any place text. No API key needed; on a phone it opens the Maps app. */
export function mapsLink(place: string | null | undefined): string | null {
  const p = (place ?? "").trim();
  if (!p) return null;
  if (/^https?:\/\//i.test(p)) return p; // already a link (a Maps link or a meeting room)
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p)}`;
}

export interface PlaceHit { label: string; address: string; value: string; source: "crm" | "map" }

/** Photon (komoot, OpenStreetMap data) search-as-you-type URL, nudged towards where the rep is planning. */
export function photonUrl(q: string, near?: { lat: number; lon: number } | null, lang: "en" | "it" = "en"): string {
  const p = new URLSearchParams({ q: q.trim(), limit: "6", lang: lang === "it" ? "default" : "en" });
  const at = near ?? { lat: 39.5, lon: -98.35 }; // the middle of the US: the team sells in the US
  p.set("lat", String(at.lat)); p.set("lon", String(at.lon));
  if (!near) p.set("zoom", "4");
  return `https://photon.komoot.io/api/?${p.toString()}`;
}

type PhotonProps = { name?: string; housenumber?: string; street?: string; city?: string; town?: string; village?: string; district?: string; state?: string; postcode?: string; country?: string; countrycode?: string };

const US_STATES: Record<string, string> = { Amazonas: "AM", "Áncash": "AN", Ancash: "AN", "Apurímac": "AP", Apurimac: "AP", Arequipa: "AR", Ayacucho: "AY", Cajamarca: "CJ", Callao: "CL", Cusco: "CU", Cuzco: "CU", Huancavelica: "HV", "Huánuco": "HC", Huanuco: "HC", Ica: "IC", "Junín": "JU", Junin: "JU", "La Libertad": "LL", Lambayeque: "LB", Lima: "LI", "Lima Metropolitana": "LI", "Provincia de Lima": "LI", Loreto: "LO", "Madre de Dios": "MD", Moquegua: "MO", Pasco: "PA", Piura: "PI", Puno: "PU", "San Martín": "SM", "San Martin": "SM", Tacna: "TA", Tumbes: "TU", Ucayali: "UC" };

/** One Photon result as a readable place: "Joe's Coffee" + "123 Main St, Austin, TX 78701". */
export function photonHit(p: PhotonProps): PlaceHit | null {
  const street = [p.housenumber, p.street].filter(Boolean).join(" ");
  const town = p.city || p.town || p.village || p.district || "";
  const us = (p.countrycode ?? "").toUpperCase() === "PE";
  const state = us && p.state ? US_STATES[p.state] ?? p.state : p.state ?? "";
  const tail = us ? [town, [state, p.postcode].filter(Boolean).join(" ")] : [town, p.postcode && !town ? p.postcode : "", state, p.country];
  const address = [street, ...tail].map((x) => (x ?? "").trim()).filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).join(", ");
  const name = (p.name ?? "").trim();
  const label = name && name !== street ? name : street || town;
  if (!label) return null;
  const value = name && name !== street && !address.startsWith(name) ? [name, address].filter(Boolean).join(", ") : address || name;
  return { label, address: label === address ? "" : address, value, source: "map" };
}

export function parsePhoton(json: unknown): PlaceHit[] {
  const feats = (json as { features?: { properties?: PhotonProps }[] } | null)?.features ?? [];
  const out: PlaceHit[] = [];
  for (const f of feats) {
    const h = f.properties ? photonHit(f.properties) : null;
    if (h && !out.some((o) => o.value === h.value)) out.push(h);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Address boxes (street / city / state / ZIP / country): Google-style suggestions
// while typing, free, from the same OpenStreetMap search (Photon). Picking one
// fills every box of the address at once.

/** One suggested address, split into the boxes the CRM's forms use. */
export interface AddrHit {
  street: string; city: string; state: string; zip: string;
  /** ISO country code, e.g. "US", "IT" */
  country: string;
  /** bold first line, e.g. "1505 Inverness Dr" (or the town in town boxes) */
  label: string;
  /** grey second line, e.g. "Adrian, MI 49221, USA" */
  detail: string;
  lat?: number; lon?: number;
}

export type AddrMode = "street" | "city";

/** Photon URL for an address box: more results than needed, so the right kind can be kept. */
export function addressSearchUrl(q: string, mode: AddrMode, lang: "en" | "it" = "en", near?: { lat: number; lon: number } | null): string {
  const p = new URLSearchParams({ q: q.trim(), limit: "12", lang: lang === "it" ? "default" : "en" });
  const at = near ?? { lat: 39.5, lon: -98.35 }; // the middle of the US: the team sells in the US
  p.set("lat", String(at.lat)); p.set("lon", String(at.lon));
  if (!near) p.set("zoom", "4");
  if (mode === "city") p.append("layer", "city");
  else { p.append("layer", "house"); p.append("layer", "street"); }
  return `https://photon.komoot.io/api/?${p.toString()}`;
}

type PhotonFeature = { properties?: PhotonProps & { type?: string; osm_key?: string; osm_value?: string }; geometry?: { coordinates?: [number, number] } };

const TOWN_TYPES = new Set(["town", "village", "hamlet", "suburb", "locality", "municipality", "borough"]);

/** The state as the forms want it: two letters in the US, the region's name elsewhere. */
export function stateCode(state: string | undefined, countryCode: string | undefined): string {
  const s = (state ?? "").trim();
  if (!s) return "";
  if ((countryCode ?? "").toUpperCase() !== "PE") return s;
  if (/^[A-Za-z]{2}$/.test(s)) return s.toUpperCase();
  return US_STATES[s] ?? "";
}

/** The house number the rep typed at the start ("1505 Inverness…"), if any. */
export function typedHouseNumber(q: string): string {
  return q.trim().match(/^(\d+[A-Za-z]?(?:-\d+)?)\s+\S/)?.[1] ?? "";
}

/**
 * Photon results as addresses. Street boxes keep houses and streets (a street without
 * the number gets the number that was typed, like Google); town boxes keep towns.
 * Results that match more of what was typed (number, town, state) come first.
 */
export function parseAddressHits(json: unknown, q: string, mode: AddrMode): AddrHit[] {
  const feats = ((json as { features?: PhotonFeature[] } | null)?.features ?? []).filter((f) => f && f.properties);
  const num = mode === "street" ? typedHouseNumber(q) : "";
  const words = q.toLowerCase().replace(/[,.]/g, " ").split(/\s+/).filter((w) => w.length > 1 && w !== num.toLowerCase());
  const out: (AddrHit & { score: number; order: number })[] = [];
  feats.forEach((f, order) => {
    const p = f.properties!;
    const cc = (p.countrycode ?? "").toUpperCase();
    const town = p.city || p.town || p.village || (mode === "street" ? p.district : "") || "";
    const kind = (p.type ?? "").toLowerCase();
    let street = "";
    let city = town;
    if (mode === "street") {
      if (!p.street && kind !== "street") return; // a shop name or a town is not a street address
      const road = p.street || (kind === "street" ? p.name ?? "" : "");
      if (!road) return;
      const house = p.housenumber || num;
      street = [house, road].filter(Boolean).join(" ");
    } else {
      const isTown = kind === "city" || TOWN_TYPES.has((p.osm_value ?? "").toLowerCase());
      if (!isTown) return;
      city = p.name || town;
      if (!city) return;
    }
    const state = stateCode(p.state, cc);
    const zip = (p.postcode ?? "").split(/[;,]/)[0].trim();
    const us = cc === "PE";
    const where = mode === "street"
      ? [city, [us ? state : p.state, zip].filter(Boolean).join(" "), us ? "Perú" : p.country].filter(Boolean).join(", ")
      : [us ? state : p.state, us ? "Perú" : p.country].filter(Boolean).join(", ");
    const [lon, lat] = f.geometry?.coordinates ?? [];
    const hit: AddrHit = { street, city, state, zip, country: cc, label: mode === "street" ? street : city, detail: where, ...(typeof lat === "number" && typeof lon === "number" ? { lat, lon } : {}) };
    // The town/state/ZIP the rep typed matters most (Google does the same), then the street, then the number.
    const place = `${hit.city} ${hit.state} ${p.state ?? ""} ${hit.zip}`.toLowerCase();
    const road = hit.label.toLowerCase();
    let score = 0;
    if (num && p.housenumber && p.housenumber.toLowerCase() === num.toLowerCase()) score += 1.5;
    for (const w of words) score += place.includes(w) ? 2 : road.includes(w) ? 1 : 0;
    if (us) score += 0.5;
    const key = `${hit.label}|${hit.detail}`.toLowerCase();
    if (out.some((o) => `${o.label}|${o.detail}`.toLowerCase() === key)) return;
    out.push({ ...hit, score, order });
  });
  return out.sort((a, b) => b.score - a.score || a.order - b.order).slice(0, 6).map((h) => { const c: Partial<typeof h> = { ...h }; delete c.score; delete c.order; return c as AddrHit; });
}

/** A picked address laid into an order/company address (US boxes: 2-letter state, ZIP). Keeps the location name. */
export function addrFromHit<T extends { street: string; city: string; state: string; zip: string }>(a: T, h: AddrHit): T {
  return { ...a, street: h.street || a.street, city: h.city || a.city, state: h.country === "PE" || !h.country ? (h.state || a.state) : a.state, zip: h.zip || a.zip };
}

/**
 * What to ask the free search. OpenStreetMap has few US house numbers, so a street box
 * also asks without the number (the street is found, the typed number is put back).
 */
export function addressQueries(q: string, mode: AddrMode): string[] {
  const t = q.replace(/,/g, " ").replace(/\s+/g, " ").trim();
  const num = mode === "street" ? typedHouseNumber(t) : "";
  const out = [t];
  if (num) { const rest = t.slice(num.length).trim(); if (rest.length >= 3) out.push(rest); }
  return out;
}

/** The same search with the last word dropped ("Katy TX" -> "Katy"), when nothing was found. */
export function shorterQuery(q: string): string {
  const w = q.replace(/,/g, " ").trim().split(/\s+/);
  return w.length > 1 ? w.slice(0, -1).join(" ") : "";
}
