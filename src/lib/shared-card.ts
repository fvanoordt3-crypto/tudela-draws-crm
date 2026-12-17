/**
 * Reading a digital business card page (HiHello, Popl, Blinq, Linktree, a .vcf link...) that a person
 * shared with a QR code. Kept apart from the server action so it can be tested with a fake fetch.
 *
 * Rules:
 *  - only digital-card services (qr-payload CARD_SERVICES) or a direct .vcf file; never LinkedIn,
 *    never a show's site, never any other site;
 *  - only exact contact data: the page's vCard ("Save contact") or its schema.org Person block;
 *  - redirects are followed by hand (max 3), each one checked against the same rules;
 *  - small pages only, short timeout.
 */
import type { CardFields } from "@/lib/card-parse";
import { cardService, fromVCard, isLinkedIn } from "@/lib/qr-payload";

export interface SharedCard { fields: CardFields; linkedin: string; via: "vcard" | "page-data" }
type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

const MAX = 600_000;
export const allowedCardUrl = (url: string, from?: string) => {
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return false;
  if (isLinkedIn(url)) return false;
  if (/^(localhost|127\.|10\.|192\.168\.|169\.254\.|\[)/i.test(u.hostname) || !u.hostname.includes(".")) return false;
  if (cardService(url)) return true;
  if (/\.vcf$/i.test(u.pathname)) return true;
  // A file link on the same card service's other domain (e.g. a CDN) is fine once we came from a card page.
  if (from && cardService(from) && /vcf|vcard|contact/i.test(u.pathname + u.search)) return true;
  return false;
};

async function get(url: string, f: Fetch, from?: string): Promise<{ url: string; type: string; text: string } | null> {
  let current = url;
  for (let hop = 0; hop < 4; hop++) {
    if (!allowedCardUrl(current, from)) return null;
    const res = await f(current, { redirect: "manual", headers: { accept: "text/vcard,text/x-vcard,text/html;q=0.9,*/*;q=0.5", "user-agent": "Mozilla/5.0 (compatible; Tudela DrawsCRM card reader)" }, signal: AbortSignal.timeout(8000) });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) return null;
      from = current;
      current = new URL(loc, current).toString();
      continue;
    }
    if (!res.ok) return null;
    const text = (await res.text()).slice(0, MAX);
    return { url: current, type: res.headers.get("content-type") ?? "", text };
  }
  return null;
}

const decode = (s: string) => s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");

/** schema.org Person in a JSON-LD block: exact fields the page publishes about itself. */
function personFromJsonLd(html: string): SharedCard | null {
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    let data: unknown;
    try { data = JSON.parse(m[1]); } catch { continue; }
    const items: Record<string, unknown>[] = [];
    const walk = (x: unknown) => { if (Array.isArray(x)) x.forEach(walk); else if (x && typeof x === "object") { items.push(x as Record<string, unknown>); if ((x as Record<string, unknown>)["@graph"]) walk((x as Record<string, unknown>)["@graph"]); } };
    walk(data);
    const p = items.find((i) => String(i["@type"]).toLowerCase() === "person");
    if (!p) continue;
    const s = (v: unknown) => (typeof v === "string" ? v.trim() : "");
    const org = p.worksFor as Record<string, unknown> | undefined;
    const addr = (p.address ?? (org?.address)) as Record<string, unknown> | undefined;
    const vcard = [
      "BEGIN:VCARD", "VERSION:3.0",
      `N:${s(p.familyName)};${s(p.givenName)}`,
      `FN:${s(p.name)}`,
      s(org?.name) ? `ORG:${s(org?.name)}` : "",
      s(p.jobTitle) ? `TITLE:${s(p.jobTitle)}` : "",
      s(p.email) ? `EMAIL;TYPE=WORK:${s(p.email).replace(/^mailto:/i, "")}` : "",
      s(p.telephone) ? `TEL;TYPE=WORK:${s(p.telephone)}` : "",
      s(p.url) ? `URL:${s(p.url)}` : "",
      ...(Array.isArray(p.sameAs) ? p.sameAs : [p.sameAs]).map((u) => (typeof u === "string" ? `URL:${u}` : "")),
      addr ? `ADR;TYPE=WORK:;;${s(addr.streetAddress)};${s(addr.addressLocality)};${s(addr.addressRegion)};${s(addr.postalCode)};${typeof addr.addressCountry === "string" ? addr.addressCountry : s((addr.addressCountry as Record<string, unknown> | undefined)?.name)}` : "",
      "END:VCARD",
    ].filter(Boolean).join("\n");
    const { fields, linkedin } = fromVCard(vcard);
    if (fields.first_name || fields.last_name) return { fields, linkedin, via: "page-data" };
  }
  return null;
}

export async function readSharedCard(url: string, f: Fetch): Promise<{ card?: SharedCard; error?: "not_allowed" | "not_found" | "network" }> {
  if (!allowedCardUrl(url)) return { error: "not_allowed" };
  try {
    const page = await get(url, f);
    if (!page) return { error: "not_found" };
    const asCard = (text: string): SharedCard | null => {
      if (!/BEGIN:VCARD/i.test(text)) return null;
      const { fields, linkedin } = fromVCard(text.slice(text.search(/BEGIN:VCARD/i)));
      return fields.first_name || fields.last_name || fields.email ? { fields, linkedin, via: "vcard" } : null;
    };
    const direct = asCard(page.text);
    if (direct) return { card: direct };
    // The page's "Save contact" link.
    const links = [...page.text.matchAll(/(?:href|data-href|data-url)\s*=\s*["']([^"']+)["']/gi)].map((m) => decode(m[1]))
      .filter((h) => /\.vcf(\?|$)|vcard|download[-_]?contact|save[-_]?contact|\/contact\.vcf/i.test(h) && !/^(javascript|mailto|tel):/i.test(h))
      .map((h) => { try { return new URL(h, page.url).toString(); } catch { return ""; } })
      .filter(Boolean);
    for (const link of [...new Set(links)].slice(0, 3)) {
      const file = await get(link, f, page.url);
      const card = file && asCard(file.text);
      if (card) return { card };
    }
    const person = personFromJsonLd(page.text);
    if (person) return { card: person };
    return { error: "not_found" };
  } catch {
    return { error: "network" };
  }
}

