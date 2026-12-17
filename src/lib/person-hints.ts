// Suggestions for the New contact form while the rep types: who is this, and what is missing?
// Free sources only: our own CRM, the email address itself, the company's own public home page
// and (when the key is set) Apollo.io. LinkedIn is never read; we only offer a search link to open by hand.
// Never guess: everything here is shown as a suggestion with its source; nothing is filled silently.

import { COUNTRY_CODES } from "@/lib/countries";

export type HintField = "company" | "website" | "job_title" | "country" | "city" | "province" | "email" | "phone" | "linkedin_url" | "first_name" | "last_name";
export type HintSource = "crm" | "website" | "email" | "apollo";

export interface Hint {
  field: HintField;
  value: string;
  source: HintSource;
  /** For a company already in the CRM. */
  hit?: { id: string; name: string; city: string | null; province: string | null; channel: string | null; contacts: number; website?: string | null };
}

/** Domains whose ending is used like ".com", so it says nothing about the country. */
const NOT_A_COUNTRY = new Set(["co", "io", "me", "tv", "ai", "ly", "fm", "us", "to", "cc", "ws", "la", "gg", "sh", "is", "it"]);

/**
 * "mario@acme.com.ar" -> "AR". Only endings we offer in the country picker. ".it" is left out on
 * purpose: Italian suppliers' sites often sell to the US, and ".co"/".io"/".me" are used worldwide.
 */
export function countryFromDomain(domain: string): string {
  const d = domain.trim().toLowerCase().replace(/\.$/, "");
  const last = d.split(".").pop() ?? "";
  if (last.length !== 2 || NOT_A_COUNTRY.has(last)) return "";
  const code = last === "uk" ? "GB" : last.toUpperCase();
  return (COUNTRY_CODES as readonly string[]).includes(code) && code !== "PE" ? code : "";
}

/** "esposito-market.com" -> "Esposito Market" (only a fallback, offered as "from the email"). */
export function companyFromDomain(domain: string): string {
  const label = domain.toLowerCase().replace(/^www\./, "").split(".")[0] ?? "";
  if (label.length < 2) return "";
  return label.split(/[-_]+/).filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}

const ENTITIES: Record<string, string> = { amp: "&", quot: '"', apos: "'", "#39": "'", lt: "<", gt: ">", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’" };
const decode = (s: string) => s.replace(/&(#\d+|#x[0-9a-f]+|\w+);/gi, (m, e: string) => {
  if (ENTITIES[e.toLowerCase()]) return ENTITIES[e.toLowerCase()];
  if (e[0] === "#") { const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) ? String.fromCodePoint(n) : m; }
  return m;
});
const squash = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]/g, "");
const GENERIC = /^(home|homepage|inicio|startseite|accueil|welcome|bienvenid[oa]s?|benvenut[io]|official site|sitio oficial|sito ufficiale|index|untitled)$/i;

/**
 * The company's name as its own home page gives it: og:site_name, else the part of the <title> that
 * looks like the domain ("Inicio | Acme Foods S.A." -> "Acme Foods S.A."). Empty when unsure.
 */
export function companyNameFromHtml(html: string, domain: string): string {
  const head = html.slice(0, 60000);
  const meta = (prop: string) => {
    const re = new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]*>`, "i");
    const tag = head.match(re)?.[0] ?? "";
    return decode(tag.match(/content=["']([^"']*)["']/i)?.[1] ?? "").trim();
  };
  const label = squash(domain.replace(/^www\./, "").split(".")[0] ?? "");
  const looksLikeDomain = (s: string) => {
    const k = squash(s);
    if (!k || !label) return false;
    return k.includes(label) || label.includes(k) || (k.length >= 4 && label.startsWith(k.slice(0, 4)));
  };
  const ok = (s: string) => s.length >= 2 && s.length <= 60 && !GENERIC.test(s) && !/^https?:|\.(com|net|org)$/i.test(s);
  const site = meta("og:site_name") || meta("application-name");
  // og:site_name is the site's own name for itself: trusted even when it differs from the domain.
  if (ok(site)) return site;
  const title = decode(head.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "").replace(/\s+/g, " ").trim();
  const parts = title.split(/\s+[|–—\-:·•»]\s+|\s*\|\s*/).map((p) => p.trim()).filter(ok);
  const best = parts.find(looksLikeDomain);
  return best ?? "";
}

/** One-tap manual checks. We open the search for the rep; the CRM itself never reads LinkedIn. */
export function linkedinSearchUrl(first: string, last: string, company = ""): string {
  const q = [first, last, company].map((s) => s.trim()).filter(Boolean).join(" ");
  return `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(q)}`;
}

export function googleSearchUrl(first: string, last: string, extra = ""): string {
  const name = `${first} ${last}`.trim();
  const q = [name ? `"${name}"` : "", extra.trim()].filter(Boolean).join(" ");
  return `https://www.google.com/search?q=${encodeURIComponent(q)}`;
}

/** Keep one suggestion per field: our CRM beats Apollo beats the website beats the bare email. */
export function bestHints(hints: Hint[]): Hint[] {
  const rank: Record<HintSource, number> = { crm: 0, apollo: 1, website: 2, email: 3 };
  const by = new Map<HintField, Hint>();
  for (const h of hints) {
    if (!h.value?.trim()) continue;
    const cur = by.get(h.field);
    if (!cur || rank[h.source] < rank[cur.source]) by.set(h.field, h);
  }
  return [...by.values()];
}

/** A host we may open: a normal public domain name, never an IP address or a local name. */
export function safeDomain(domain: string): string {
  const d = domain.trim().toLowerCase().replace(/^www\./, "");
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(d)) return "";
  if (/(^|\.)(local|localhost|internal|lan|home|arpa)$/.test(d)) return "";
  return d;
}
