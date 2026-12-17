// Restaurant leads from a menu-search tool export (Lorenzo's tool, January 2027 trial).
// We never crawl menus ourselves: the data comes only from the export file the tool gives us.
// One file row can be one restaurant or one dish; rows for the same restaurant are merged.
import { clean, companyKey, normalizeCompanyName, normalizeDomain, normalizePhone, normalizeProvince } from "./normalize";

export type MenuField =
  | "name" | "address" | "city" | "state" | "zip" | "phone" | "email" | "website" | "instagram"
  | "rating" | "keyword" | "dish" | "price" | "mentions" | "locations" | "ignore";

export const MENU_FIELD_LABELS: Record<MenuField, { en: string; it: string }> = {
  name: { en: "Restaurant name", it: "Nombre del negocio" },
  address: { en: "Address", it: "Dirección" },
  city: { en: "City", it: "Ciudad" },
  state: { en: "State", it: "Estado" },
  zip: { en: "ZIP", it: "Código postal" },
  phone: { en: "Phone", it: "Teléfono" },
  email: { en: "Email", it: "Correo" },
  website: { en: "Website", it: "Sitio web" },
  instagram: { en: "Instagram", it: "Instagram" },
  rating: { en: "Rating", it: "Calificación" },
  keyword: { en: "Products on menu (keywords)", it: "Productos que ofrecen (palabras clave)" },
  dish: { en: "Dish name", it: "Producto" },
  price: { en: "Dish price", it: "Precio promedio" },
  mentions: { en: "Menu mentions", it: "Menciones" },
  locations: { en: "Number of locations", it: "Número de locales" },
  ignore: { en: "Skip this column", it: "Ignorar columna" },
};

const GUESS: [MenuField, RegExp][] = [
  ["instagram", /insta|^ig\b/],
  ["email", /e-?mail/],
  ["website", /web|site|url/],
  ["phone", /phone|tel|mobile/],
  ["locations", /location|branches|outlets|stores|sedi|# ?of ?loc|chain size/],
  ["mentions", /mention|match|count|occurr/],
  ["price", /price|cost|\$|prezzo/],
  ["dish", /dish|item|piatto|menu item/],
  ["keyword", /keyword|ingredient|product|term|search/],
  ["rating", /rating|stars|review score|score/],
  ["zip", /zip|postal|postcode/],
  ["state", /^state$|state code|^st$|province|region/],
  ["city", /city|town|locality/],
  ["address", /address|street/],
  ["name", /restaurant|name|business|venue|operator|account/],
];

/** Best guess of what each column holds; the importer lets the user correct it. */
export function guessMenuMapping(headers: string[]): MenuField[] {
  const used = new Set<MenuField>();
  return headers.map((h) => {
    const s = clean(h).toLowerCase();
    if (!s) return "ignore";
    for (const [field, re] of GUESS) {
      // Only the first column for each field, except keywords and dishes that may come in several columns.
      if (re.test(s) && (!used.has(field) || field === "keyword" || field === "dish")) { used.add(field); return field; }
    }
    return "ignore";
  });
}

// Spellings seen on US menus, folded to the word reps search for.
const SPELLINGS: Record<string, string> = {
  proscuitto: "prosciutto", prosciuto: "prosciutto", prociutto: "prosciutto", prosiutto: "prosciutto",
  guanciali: "guanciale", guancale: "guanciale", guinciale: "guanciale",
  mortadela: "mortadella", carbonnara: "carbonara", amatriciano: "amatriciana", "all'amatriciana": "amatriciana",
  "cacio & pepe": "cacio e pepe", "cacio pepe": "cacio e pepe", "cacio and pepe": "cacio e pepe",
  bresaola: "bresaola", speck: "speck", "coppa piacentina": "coppa", capicola: "coppa", capocollo: "coppa",
};

/** One menu word in the form we store and filter on: lower case, no accents, common misspellings fixed. */
export function menuTerm(raw: unknown): string {
  const s = clean(raw).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim();
  return SPELLINGS[s] ?? s;
}

/** "Guanciale, Coppa; carbonara" -> ["guanciale", "coppa", "carbonara"] */
export function menuTerms(raw: unknown): string[] {
  const out: string[] = [];
  for (const part of clean(raw).split(/[,;|/\n]+/)) {
    const t = menuTerm(part);
    if (t && t.length <= 40 && !out.includes(t)) out.push(t);
  }
  return out;
}

export function parseMoney(raw: unknown): number | null {
  if (typeof raw === "number") return raw > 0 ? raw : null;
  const m = clean(raw).replace(/,/g, "").match(/\d+(\.\d+)?/);
  const n = m ? Number(m[0]) : NaN;
  return Number.isFinite(n) && n > 0 && n < 1000 ? n : null;
}

function parseCount(raw: unknown): number | null {
  const n = typeof raw === "number" ? raw : Number(clean(raw).replace(/[^\d.]/g, ""));
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

function instagramHandle(raw: unknown): string {
  const s = clean(raw).replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").replace(/^@/, "").replace(/[/?].*$/, "");
  return /^[A-Za-z0-9._]{1,30}$/.test(s) ? s : "";
}

export interface MenuLead {
  rows: number[]; // file row numbers merged into this lead
  name: string;
  key: string; // companyKey(name)
  address: string;
  city: string;
  state: string | null;
  zip: string;
  phone: string; // E.164 or ""
  email: string;
  website: string;
  domain: string;
  instagram: string;
  rating: number | null;
  menu: string[];
  dishes: string[];
  prices: number[];
  mentions: number | null;
  locations: number | null;
}

/** Average dish price, rounded to the dollar. */
export const dishPrice = (l: Pick<MenuLead, "prices">): number | null =>
  l.prices.length ? Math.round(l.prices.reduce((a, b) => a + b, 0) / l.prices.length) : null;

export function rowToLead(row: unknown[], mapping: MenuField[], rowNumber: number): MenuLead | null {
  const get = (f: MenuField) => mapping.map((m, i) => (m === f ? row[i] : null)).filter((v) => v != null && clean(v) !== "");
  const first = (f: MenuField) => get(f)[0] ?? "";
  const name = normalizeCompanyName(first("name"));
  if (!name) return null;
  const website = clean(first("website"));
  const email = clean(first("email")).toLowerCase().split(/[\s,;]+/)[0] ?? "";
  const phone = normalizePhone(first("phone"));
  const price = parseMoney(first("price"));
  const rating = Number(clean(first("rating")).replace(/[^\d.]/g, ""));
  return {
    rows: [rowNumber],
    name,
    key: companyKey(name),
    address: clean(first("address")),
    city: clean(first("city")),
    state: normalizeProvince(first("state")),
    zip: clean(first("zip")),
    phone: phone.ok ? phone.value : "",
    email: /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(email) ? email : "",
    website,
    domain: normalizeDomain(website),
    instagram: instagramHandle(first("instagram")),
    rating: Number.isFinite(rating) && rating > 0 && rating <= 5 ? rating : null,
    menu: get("keyword").flatMap(menuTerms).filter((t, i, a) => a.indexOf(t) === i),
    dishes: get("dish").map((d) => clean(d)).filter(Boolean),
    prices: price ? [price] : [],
    mentions: parseCount(first("mentions")),
    locations: parseCount(first("locations")),
  };
}

const sameLead = (a: MenuLead, b: MenuLead) =>
  (a.domain && a.domain === b.domain && a.city.toLowerCase() === b.city.toLowerCase()) ||
  (a.key === b.key && a.state === b.state && a.city.toLowerCase() === b.city.toLowerCase());

/** One lead per restaurant: rows for the same place (one per dish or keyword) are merged. */
export function groupLeads(leads: MenuLead[]): MenuLead[] {
  const out: MenuLead[] = [];
  for (const l of leads) {
    const hit = out.find((o) => sameLead(o, l));
    if (!hit) { out.push({ ...l, menu: [...l.menu], dishes: [...l.dishes], prices: [...l.prices], rows: [...l.rows] }); continue; }
    hit.rows.push(...l.rows);
    for (const t of l.menu) if (!hit.menu.includes(t)) hit.menu.push(t);
    for (const d of l.dishes) if (!hit.dishes.includes(d)) hit.dishes.push(d);
    hit.prices.push(...l.prices);
    hit.mentions = Math.max(hit.mentions ?? 0, l.mentions ?? 0, hit.dishes.length) || null;
    hit.locations = Math.max(hit.locations ?? 0, l.locations ?? 0) || null;
    for (const k of ["address", "zip", "phone", "email", "website", "domain", "instagram"] as const) if (!hit[k] && l[k]) hit[k] = l[k];
    if (hit.rating == null) hit.rating = l.rating;
  }
  return out;
}

export interface ExistingCompany {
  id: string;
  name: string;
  province: string | null;
  city: string | null;
  domain: string | null;
  custom: Record<string, unknown> | null;
}

/** The company already in the CRM for this lead: same website, same phone, or same name in the same state. */
export function findExisting(lead: MenuLead, existing: ExistingCompany[]): ExistingCompany | null {
  if (lead.domain) {
    const byDomain = existing.filter((c) => c.domain && c.domain === lead.domain);
    // A chain shares one website: prefer the branch in the same city.
    if (byDomain.length === 1) return byDomain[0];
    if (byDomain.length > 1) return byDomain.find((c) => (c.city ?? "").toLowerCase() === lead.city.toLowerCase()) ?? null;
  }
  if (lead.phone) {
    const byPhone = existing.find((c) => (c.custom?.phone as string | undefined) === lead.phone);
    if (byPhone) return byPhone;
  }
  return existing.find((c) => companyKey(c.name) === lead.key && (!lead.state || !c.province || c.province === lead.state)
    && (!lead.city || !c.city || c.city.toLowerCase() === lead.city.toLowerCase())) ?? null;
}

/** The menu facts we keep on a company, in companies.custom. */
export interface RestaurantProfile {
  menu?: string[];
  locations?: number;
  dish_price?: number;
  rating?: number;
  phone?: string;
  instagram?: string;
  menu_source?: string;
  menu_updated?: string;
}

/** New custom value for a company after this lead: menu words are added, newer numbers win, contact details only fill gaps. */
export function mergeProfile(custom: Record<string, unknown> | null, lead: MenuLead, source: string, today: string): Record<string, unknown> {
  const c = { ...(custom ?? {}) };
  const menu = Array.isArray(c.menu) ? (c.menu as string[]) : [];
  c.menu = [...menu, ...lead.menu.filter((t) => !menu.includes(t))];
  if (lead.locations) c.locations = lead.locations;
  const price = dishPrice(lead);
  if (price) c.dish_price = price;
  if (lead.rating) c.rating = lead.rating;
  if (lead.phone && !c.phone) c.phone = lead.phone;
  if (lead.instagram && !c.instagram) c.instagram = lead.instagram;
  if (lead.dishes.length) c.menu_dishes = lead.dishes.slice(0, 12);
  c.menu_source = source;
  c.menu_updated = today;
  return c;
}

/** Rep for a lead: whoever has the state in their territory, else the person importing. */
export function ownerFor(lead: MenuLead, owners: Map<string, string>, fallback: string): string {
  return (lead.state && owners.get(lead.state)) || fallback;
}

/** Account-list filter typed as "carbonara, amatriciana" / "guanciale": all of `has`, none of `not`. */
export function menuMatches(menu: unknown, has: string[], not: string[]): boolean {
  const m = Array.isArray(menu) ? (menu as string[]) : [];
  return has.every((t) => m.includes(t)) && !not.some((t) => m.includes(t));
}

// ---------------------------------------------------------------------------
// Focus list (A/B/C): which restaurants deserve a rep's or distributor's time first.
// Shown to reps as help ("start here"), never as a score on the rep.
// ---------------------------------------------------------------------------

export interface FocusWeights { price: number; menu: number; locations: number }
export const DEFAULT_WEIGHTS: FocusWeights = { price: 40, menu: 30, locations: 30 };
/** Below this typical dish price a premium cured meat rarely fits the menu (Lorenzo: carbonara under $16 is not a target). */
export const PRICE_FLOOR = 16;

// Menu words that point to a Tudela Draws product. A restaurant serving the dish but not the product is a lookalike prospect.
export const PITCH_RULES: { product: string; words: string[] }[] = [
  { product: "guanciale", words: ["guanciale", "carbonara", "amatriciana", "gricia", "cacio e pepe", "bucatini", "rigatoni", "roman"] },
  { product: "prosciutto", words: ["prosciutto", "burrata", "melon", "charcuterie", "salumi", "antipasto", "pinsa", "flatbread", "pizza", "fig"] },
  { product: "coppa", words: ["coppa", "charcuterie", "salumi", "antipasto", "board", "pizza"] },
  { product: "mortadella", words: ["mortadella", "panini", "sandwich", "pistachio", "focaccia"] },
  { product: "speck", words: ["speck", "gorgonzola", "brie", "pear", "canederli", "alpine", "fondue", "pizza"] },
  { product: "pancetta", words: ["pancetta", "brussels sprouts", "risotto", "bolognese"] },
  { product: "bresaola", words: ["bresaola", "carpaccio", "arugula", "rucola"] },
  { product: "salame", words: ["salame", "salami", "soppressata", "sopressata", "calabrese", "pepperoni", "spicy pizza"] },
];
const SIGNAL_WORDS = new Set(PITCH_RULES.flatMap((r) => r.words));

/** What to pitch: products whose dishes are on the menu, the product itself not yet. Best first. */
export function pitchFor(menu: string[]): { product: string; because: string[] }[] {
  const m = new Set(menu);
  return PITCH_RULES
    .filter((r) => !m.has(r.product))
    .map((r) => ({ product: r.product, because: r.words.filter((w) => w !== r.product && m.has(w)) }))
    .filter((r) => r.because.length > 0)
    .sort((a, b) => b.because.length - a.because.length);
}

const clamp = (n: number) => Math.max(0, Math.min(1, n));

/** 0-100. Each part is 0-1: dish price ($16 -> 0, $30+ -> 1), menu words that point to our products (3+ -> 1), locations (1 -> 0, 20+ -> 1). */
export function focusScore(c: { menu?: unknown; dish_price?: unknown; locations?: unknown }, w: FocusWeights = DEFAULT_WEIGHTS): number {
  const total = w.price + w.menu + w.locations;
  if (total <= 0) return 0;
  const price = typeof c.dish_price === "number" ? clamp((c.dish_price - PRICE_FLOOR) / 14) : 0.3; // unknown price: neutral-low
  const menu = Array.isArray(c.menu) ? clamp((c.menu as string[]).filter((t) => SIGNAL_WORDS.has(t)).length / 3) : 0;
  const loc = typeof c.locations === "number" && c.locations > 1 ? clamp(Math.log(c.locations) / Math.log(20)) : 0;
  return Math.round((100 * (w.price * price + w.menu * menu + w.locations * loc)) / total);
}

/** A = go first, B = next, C = when nearby. Cheap menus never get A or B. */
export function focusTier(c: { menu?: unknown; dish_price?: unknown; locations?: unknown }, w: FocusWeights = DEFAULT_WEIGHTS): "a" | "b" | "c" {
  if (typeof c.dish_price === "number" && c.dish_price < PRICE_FLOOR) return "c";
  const s = focusScore(c, w);
  return s >= 60 ? "a" : s >= 35 ? "b" : "c";
}

export function cleanWeights(raw: unknown): FocusWeights {
  const o = (raw ?? {}) as Record<string, unknown>;
  const n = (v: unknown, d: number) => { const x = Number(v); return Number.isFinite(x) && x >= 0 && x <= 100 ? Math.round(x) : d; };
  const w = { price: n(o.price, DEFAULT_WEIGHTS.price), menu: n(o.menu, DEFAULT_WEIGHTS.menu), locations: n(o.locations, DEFAULT_WEIGHTS.locations) };
  return w.price + w.menu + w.locations > 0 ? w : DEFAULT_WEIGHTS;
}

/** Quick market picture of a filtered list, like the menu tool's insights page but from our own accounts. */
export function menuSummary(rows: { province?: string | null; custom?: Record<string, unknown> | null }[]) {
  const prices = rows.map((r) => r.custom?.dish_price).filter((p): p is number => typeof p === "number");
  const states = new Map<string, number>();
  const words = new Map<string, number>();
  let chains = 0;
  for (const r of rows) {
    if (r.province) states.set(r.province, (states.get(r.province) ?? 0) + 1);
    if (typeof r.custom?.locations === "number" && r.custom.locations >= 5) chains++;
    for (const t of Array.isArray(r.custom?.menu) ? (r.custom!.menu as string[]) : []) words.set(t, (words.get(t) ?? 0) + 1);
  }
  const top = (m: Map<string, number>, n: number) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => ({ k, v }));
  return {
    n: rows.length,
    avgPrice: prices.length ? Math.round(prices.reduce((a, b) => a + b, 0) / prices.length) : null,
    chains,
    states: top(states, 5),
    words: top(words, 8),
  };
}
