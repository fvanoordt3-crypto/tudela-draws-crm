// Turning what the online store or a website form sends into one tidy lead.
// Pure functions (tested); the web route /api/leads/[source] calls them and saves
// through the database function capture_lead().
import { clean, normalizePhone } from "./normalize";

export const CAPTURE_SOURCES = ["ecommerce", "website", "referral", "inbound"] as const;
export type CaptureSource = (typeof CAPTURE_SOURCES)[number];

export interface CapturedLead {
  source: CaptureSource;
  first_name: string;
  last_name: string;
  email: string | null;
  phone: string | null;
  company: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  country: string | null;
  message: string | null;
  referred_by: string | null;
  marketing_consent: boolean | null;
  audience: "business" | "consumer" | null;
  language: string | null;
  detail: string | null;
  page: string | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
}

/** "/api/leads/store", "/api/leads/shopify" and "/api/leads/ecommerce" are the same door. */
export function sourceFromPath(raw: string): CaptureSource | null {
  const s = raw.toLowerCase();
  if (["ecommerce", "e-commerce", "store", "shop", "shopify"].includes(s)) return "ecommerce";
  if (["website", "web", "site", "form", "contact"].includes(s)) return "website";
  if (["referral", "referrals"].includes(s)) return "referral";
  if (["inbound", "reached-out", "email"].includes(s)) return "inbound";
  return null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Obj = Record<string, any>;

const fold = (k: string) => k.toLowerCase().replace(/[^a-z0-9]/g, "");

/** The first non-empty value among several possible field names (any spelling: firstName, first_name, First Name). */
function pick(o: Obj, names: string[]): string | null {
  const byKey = new Map<string, unknown>();
  for (const [k, v] of Object.entries(o)) if (v != null && typeof v !== "object") byKey.set(fold(k), v);
  for (const n of names) {
    const v = clean(byKey.get(fold(n)));
    if (v) return v;
  }
  return null;
}

const STATES: Record<string, string> = {
  alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA", colorado: "CO", connecticut: "CT", delaware: "DE",
  "district of columbia": "DC", florida: "FL", georgia: "GA", hawaii: "HI", idaho: "ID", illinois: "IL", indiana: "IN", iowa: "IA",
  kansas: "KS", kentucky: "KY", louisiana: "LA", maine: "ME", maryland: "MD", massachusetts: "MA", michigan: "MI", minnesota: "MN",
  mississippi: "MS", missouri: "MO", montana: "MT", nebraska: "NE", nevada: "NV", "new hampshire": "NH", "new jersey": "NJ",
  "new mexico": "NM", "new york": "NY", "north carolina": "NC", "north dakota": "ND", ohio: "OH", oklahoma: "OK", oregon: "OR",
  pennsylvania: "PA", "rhode island": "RI", "south carolina": "SC", "south dakota": "SD", tennessee: "TN", texas: "TX", utah: "UT",
  vermont: "VT", virginia: "VA", washington: "WA", "west virginia": "WV", wisconsin: "WI", wyoming: "WY", "puerto rico": "PR",
};

/** "NY", "ny", "New York" -> "NY"; anything else -> null. */
export function stateCode(raw: string | null): string | null {
  const s = clean(raw);
  if (!s) return null;
  if (/^[A-Za-z]{2}$/.test(s)) return s.toUpperCase();
  return STATES[s.toLowerCase().replace(/\s+/g, " ")] ?? null;
}

const yes = (v: unknown): boolean | null => {
  if (v == null || v === "") return null;
  if (typeof v === "boolean") return v;
  const s = String(v).toLowerCase().trim();
  if (["true", "yes", "on", "1", "y", "si", "sì", "subscribed", "opt_in", "opt-in"].includes(s)) return true;
  if (["false", "no", "off", "0", "n", "unsubscribed", "not_subscribed", "opt_out"].includes(s)) return false;
  return null;
};

/**
 * Read a store or form payload. Understands Shopify's customer and order webhooks
 * (customer, default_address, billing_address, email_marketing_consent) and any
 * plain form with fields like name, email, phone, company, address, state, message.
 */
export function parseInbound(source: CaptureSource, body: Obj, url?: URL): CapturedLead {
  // Shopify order webhook: the buyer is in "customer", the address in billing/shipping.
  const customer: Obj = body.customer && typeof body.customer === "object" ? { ...body.customer } : {};
  const isShopifyOrder = !!body.order_number || !!body.line_items;
  const root: Obj = isShopifyOrder ? { ...customer, email: body.email ?? customer.email, phone: body.phone ?? customer.phone } : body;
  const addr: Obj = (isShopifyOrder ? body.billing_address ?? body.shipping_address : null) ?? root.default_address ?? (Array.isArray(root.addresses) ? root.addresses[0] : null) ?? {};
  // Address fields first, then the person's own; an empty value never hides a filled one.
  const flat: Obj = {};
  for (const src of [addr, root]) for (const [k, v] of Object.entries(src)) if (v != null && v !== "") flat[k] = v;

  let first = pick(flat, ["first_name", "firstname", "fname", "given_name", "nome"]) ?? "";
  let last = pick(flat, ["last_name", "lastname", "lname", "surname", "family_name", "cognome"]) ?? "";
  if (!first && !last) {
    const full = pick(flat, ["name", "full_name", "fullname", "your_name", "contact_name", "nome_completo"]) ?? "";
    const parts = full.split(/\s+/).filter(Boolean);
    first = parts.shift() ?? "";
    last = parts.join(" ");
  }
  const email = pick(flat, ["email", "e-mail", "email_address", "your_email", "mail"])?.toLowerCase() ?? null;
  const phoneRaw = pick(flat, ["phone", "phone_number", "telephone", "tel", "mobile", "cell", "telefono", "cellulare"]);
  const phone = phoneRaw ? normalizePhone(phoneRaw) : null;
  const address = [pick(flat, ["address1", "address", "street", "street_address", "indirizzo"]), pick(flat, ["address2", "apt", "suite"])].filter(Boolean).join(", ") || null;
  const consent = body.email_marketing_consent?.state ?? customer.email_marketing_consent?.state ?? flat.accepts_marketing ?? pick(flat, ["newsletter", "subscribe", "marketing", "opt_in", "consent", "accepts_marketing"]);
  const company = pick(flat, ["company", "company_name", "business", "business_name", "organization", "store_name", "azienda"]);
  const kind = (pick(flat, ["audience", "customer_type", "type", "i_am"]) ?? "").toLowerCase();
  const audience = /wholesale|business|trade|distribut|retail(er)?|store owner|buyer|b2b/.test(kind) ? "business" : /consumer|personal|b2c|home/.test(kind) ? "consumer" : null;
  const param = (k: string) => url?.searchParams.get(k) || pick(flat, [k]);
  return {
    source,
    first_name: first,
    last_name: last,
    email: email && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ? email : null,
    phone: phone && phone.ok ? phone.value : null,
    company,
    address,
    city: pick(flat, ["city", "town", "citta", "città"]),
    state: stateCode(pick(flat, ["province_code", "state_code", "state", "province", "region", "stato"])),
    zip: pick(flat, ["zip", "zipcode", "postal_code", "postcode", "cap"]),
    country: (pick(flat, ["country_code", "country"]) ?? "").toUpperCase().replace(/^UNITED STATES.*$|^USA$/, "US") || null,
    message: pick(flat, ["message", "comments", "comment", "note", "notes", "inquiry", "your_message", "messaggio"]),
    referred_by: pick(flat, ["referred_by", "referral", "referrer_name", "how_did_you_hear", "heard_about_us"]),
    marketing_consent: yes(consent),
    audience,
    language: pick(flat, ["locale", "language", "lang"]),
    detail: isShopifyOrder ? `Order ${body.name ?? body.order_number}` : body.id && body.default_address !== undefined ? "Store account created" : pick(flat, ["form_name", "form", "subject"]),
    page: pick(flat, ["page", "page_url", "landing_page", "referring_site"]) ?? null,
    utm_source: param("utm_source"),
    utm_medium: param("utm_medium"),
    utm_campaign: param("utm_campaign"),
  };
}

/** A bot filled the hidden field a person never sees. */
export function isSpam(body: Obj): boolean {
  return ["_gotcha", "website_url", "hp", "honeypot"].some((k) => typeof body[k] === "string" && body[k].trim() !== "");
}

/** Shopify signs each webhook with the app secret: base64 HMAC-SHA256 of the raw body. */
export async function shopifySignatureOk(rawBody: string, header: string | null, secret: string): Promise<boolean> {
  if (!header) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody)));
  let bin = "";
  for (const b of sig) bin += String.fromCharCode(b);
  const expected = btoa(bin);
  if (expected.length !== header.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ header.charCodeAt(i);
  return diff === 0;
}

export const SOURCE_LABEL: Record<CaptureSource, { en: string; it: string }> = {
  ecommerce: { en: "Online store", it: "Tienda online" },
  website: { en: "Website form", it: "Formulario de la web" },
  referral: { en: "Referral", it: "Recomendación" },
  inbound: { en: "Reached out to us", it: "Nos contactó" },
};

/**
 * joe 14 Dec: this CRM is for the B2B sales reps only; e-commerce shoppers get a separate CRM later.
 * A sign-up that says it is a consumer, or gives no company and does not say it is a business,
 * would become a consumer record, so it is not saved here. Trade leads still come in as before.
 */
export function isConsumerLead(lead: { audience: "business" | "consumer" | null; company: string | null }): boolean {
  if (lead.audience === "consumer") return true;
  return lead.audience !== "business" && !lead.company?.trim();
}
