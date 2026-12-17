/**
 * Finding the product a rep means, and the price they asked for, for the assistant.
 * Plain code, no outside service. Works on the whole active catalog (under 200 rows),
 * so it can forgive typos, extra words ("the FOB of the mortadella please"),
 * Italian spellings and item numbers.
 */
import { foldText, fuzzyScore } from "@/lib/fuzzy";
import { findTerms, namesFor } from "@/lib/glossary";
import type { PriceColumn } from "@/lib/price-list";
import { priceUnit, priceValue, promoText } from "@/lib/catalog";

export interface MatchProduct {
  id: string;
  sku: string | null;
  name: string;
  category: string | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  [k: string]: any;
}

/** Words that never name a product, even when they sit next to one. */
const NOISE = new Set(
  `the a an of for on in at to and or with please price prices pricing cost costs much how what whats is are our my me per
fob delivered deliver delivery del distributor distributors distribution dist wholesale retail store stores case cases pound pounds lb lbs
promo promotion promotional net special list current today now new
il lo la le gli i un una di del della dello dei degli delle per al alla prezzo prezzi costo quanto consegnato consegna distributore
dettaglio cartone libbra sconto promozione`.split(/\s+/),
);

const text = (p: MatchProduct) => `${p.name} ${p.sku ?? ""} ${p.category ?? ""}`;

/** Bulk before pre-sliced, then the shorter (plainer) name: "Mortadella 1/2" before "Mortadella 4oz Large Tray". */
const plain = (p: MatchProduct) => (/bulk/i.test(p.category ?? "") ? 0 : 1) * 1000 + p.name.length;

/**
 * The products a request means, best first. Tries the words as said; then drops the
 * words that match nothing in the catalog ("fob", "please", a misheard filler); then
 * the other names of the same thing ("capicola" -> coppa, "parma ham" -> prosciutto parma).
 */
export function rankProducts(query: string, products: MatchProduct[], limit = 6): MatchProduct[] {
  const all = foldText(query).split(" ").filter(Boolean);
  if (!all.length) return [];
  // An item number said or typed exactly wins outright ("MR0001", "mr 0001").
  const code = all.join("").toUpperCase();
  const bySku = products.filter((p) => p.sku && (p.sku.toUpperCase() === code || all.some((w) => w.toUpperCase() === p.sku!.toUpperCase())));
  if (bySku.length) return bySku.slice(0, limit);

  const tryWords = (ws: string[]) => {
    if (!ws.length) return [];
    const q = ws.join(" ");
    return products
      .map((p) => ({ p, s: fuzzyScore(q, text(p)) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s || plain(a.p) - plain(b.p))
      .map((x) => x.p);
  };

  const content = all.filter((w) => !NOISE.has(w));
  let hits = tryWords(content.length ? content : all);
  if (hits.length) return hits.slice(0, limit);

  // Keep only the words that match something in the catalog on their own.
  const useful = content.filter((w) => products.some((p) => fuzzyScore(w, text(p)) > 0));
  if (useful.length && useful.length < content.length) {
    hits = tryWords(useful);
    if (hits.length) return hits.slice(0, limit);
  }

  // Other names for the same thing, from the glossary.
  for (const h of findTerms(content.join(" "))) {
    for (const alt of namesFor(h.term)) {
      const ws = [...content.slice(0, h.start), ...alt.split(" "), ...content.slice(h.end)].filter((w) => !NOISE.has(w));
      hits = tryWords(ws);
      if (!hits.length) hits = tryWords(ws.filter((w) => products.some((p) => fuzzyScore(w, text(p)) > 0)));
      if (hits.length) return hits.slice(0, limit);
    }
  }
  return [];
}

// ---------------------------------------------------------------------------
// Which price was asked for
// ---------------------------------------------------------------------------

/** "fob" alone means both FOB prices; "distributor" alone both distributor prices. */
export type PriceAsk = { columns: PriceColumn[]; perCase: boolean; promo: boolean };

export function priceAsk(input: string): PriceAsk {
  const s = ` ${foldText(input).replace(/\bf o b\b/g, "fob")} `;
  const fob = /\b(fob|pick ?up|ritiro)\b/.test(s);
  const del = /\b(delivered|delivery|del|consegnat\w*|consegna)\b/.test(s);
  const dist = /\b(distribut\w*|dist|wholesale|wholesaler|ingrosso|grossista)\b/.test(s);
  const retail = /\b(retail\w*|retailers?|store|stores|dettaglio|negozi\w*|supermarket\w*)\b/.test(s);
  const columns: PriceColumn[] = [];
  const add = (c: PriceColumn) => { if (!columns.includes(c)) columns.push(c); };
  const wantDist = dist || !retail;
  const wantRetail = retail || !dist;
  if (fob || (!fob && !del)) { if (wantDist) add("price"); if (wantRetail) add("retail_fob"); }
  if (del || (!fob && !del)) { if (wantDist) add("dist_delivered"); if (wantRetail) add("retail_delivered"); }
  // Nothing specific asked: keep the usual order, distributor FOB first.
  if (!fob && !del && !dist && !retail) columns.splice(0, columns.length, "price", "dist_delivered", "retail_fob", "retail_delivered");
  return {
    columns,
    perCase: /\b(per case|a case|by the case|case price|per cartone|a cartone|al cartone)\b/.test(s),
    promo: /\b(promo\w*|promotion\w*|discount\w*|special price|offerta|sconto|promozion\w*)\b/.test(s),
  };
}

/** True when the request names a particular price (FOB, delivered, distributor, retail, case, promo). */
export const asksSpecificPrice = (input: string) =>
  /\b(fob|f o b|delivered|delivery|consegnat\w*|distribut\w*|wholesale|retail|dettaglio|per case|case price|cartone|promo\w*|discount|sconto)\b/.test(foldText(input));

const LABEL: Record<PriceColumn, { en: string; it: string; say: { en: string; it: string } }> = {
  price: { en: "Distributor FOB", it: "Mayorista (recojo)", say: { en: "distributor F O B", it: "mayorista recojo" } },
  dist_delivered: { en: "Distributor delivered", it: "Mayorista (delivery)", say: { en: "distributor delivered", it: "mayorista delivery" } },
  retail_fob: { en: "Retail FOB", it: "Tienda (recojo)", say: { en: "retail F O B", it: "tienda recojo" } },
  retail_delivered: { en: "Retail delivered", it: "Tienda (delivery)", say: { en: "retail delivered", it: "tienda delivery" } },
};

const money = (n: number) => `S/ ${n.toFixed(2).replace(/\.00$/, "")}`;

/** The unit a price column is in: per case for pre-sliced, per lb for bulk and catch weight. */
export function unitOf(p: MatchProduct): string {
  return priceUnit(p);
}

/** "$5.21/lb ($103.39 a case)": one price, with the case price when we know the case weight. */
export function priceText(p: MatchProduct, c: PriceColumn, lang: "en" | "it", spoken = false): string | null {
  const n = priceValue(p[c]);
  if (n == null) return null;
  const unit = unitOf(p);
  const per = spoken ? (unit ? (lang === "it" ? ` por ${unit === "case" ? "caja" : unit === "lb" ? "kilo" : unit}` : ` per ${unit === "lb" ? "pound" : unit}`) : "") : unit ? `/${unit}` : "";
  const caseLb = Number(p.case_net_lb ?? 0);
  const casePrice = unit === "lb" && caseLb > 0 ? n * caseLb : null;
  const cs = casePrice ? (lang === "it" ? `, ${money(casePrice)} por caja` : `, ${money(casePrice)} a case`) : "";
  return `${money(n)}${per}${cs}`;
}

/** What to say for the prices asked: "Mortadella 1/2 with Pistachio: distributor F O B $5.21 per pound, ..." */
export function speakPrices(p: MatchProduct, ask: PriceAsk, lang: "en" | "it", name: string): string {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const parts = ask.columns
    .map((c) => {
      const t = priceText(p, c, lang, true);
      return t ? `${LABEL[c].say[lang]} ${t}` : null;
    })
    .filter(Boolean) as string[];
  const missing = ask.columns.filter((c) => priceValue(p[c]) == null).map((c) => LABEL[c][lang]);
  let out = parts.length ? `${name}: ${parts.join("; ")}.` : L(`${name}: no ${missing.join(" or ")} price on file.`, `${name}: ningún precio ${missing.join(" o ")} registrado.`);
  if (parts.length && missing.length && missing.length < ask.columns.length) out += L(` No ${missing.join(" or ")} price on file.`, ` Ningún precio ${missing.join(" o ")}.`);
  const promo = promoText(p);
  if (promo && (ask.promo || parts.length)) out += L(` Promo: ${promo}.`, ` Promo: ${promo}.`);
  else if (ask.promo) out += L(" No promo on this item.", " Ninguna promo en este artículo.");
  return out;
}

export const PRICE_LABEL = LABEL;
