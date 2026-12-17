/**
 * Which catalog price column applies to a customer, from the price list type
 * written in the customer roster ("DISTRIBUTOR FOB", "RETAIL DELIVERED",
 * "SPECIAL DIST DEL"...). "Special" customers have their own price sheet; we
 * still point to the nearest standard column when the roster names one.
 */
export type PriceColumn = "price" | "dist_delivered" | "retail_fob" | "retail_delivered";

export interface PriceRule {
  column: PriceColumn | null;
  special: boolean;
}

export const PRICE_COLUMN_LABEL: Record<PriceColumn, { en: string; it: string }> = {
  price: { en: "Distributor FOB", it: "Mayorista (recojo)" },
  dist_delivered: { en: "Distributor delivered", it: "Mayorista (delivery)" },
  retail_fob: { en: "Retail FOB", it: "Tienda (recojo)" },
  retail_delivered: { en: "Retail delivered", it: "Tienda (delivery)" },
};

export function priceRuleFor(priceList: string | null | undefined): PriceRule {
  const p = (priceList ?? "").toUpperCase().replace(/[^A-Z]+/g, " ").trim();
  if (!p) return { column: null, special: false };
  const special = /\bSPECIAL\b/.test(p);
  const delivered = /\bDEL(IVERED)?\b/.test(p);
  const fob = /\bFOB\b/.test(p);
  const retail = /\bRETAIL\b/.test(p);
  const dist = /\bDIST/.test(p) || (!retail && fob);
  let column: PriceColumn | null = null;
  if (retail && delivered) column = "retail_delivered";
  else if (retail && fob) column = "retail_fob";
  else if (dist && delivered) column = "dist_delivered";
  else if (dist) column = "price";
  else if (special && delivered) column = "dist_delivered";
  return { column, special };
}

/** Who the quote is for: each buyer has an FOB (they pick up) and a delivered (we deliver) price. */
export type Buyer = "distributor" | "retail";
export const BUYER_COLUMNS: Record<Buyer, { fob: PriceColumn; delivered: PriceColumn }> = {
  distributor: { fob: "price", delivered: "dist_delivered" },
  retail: { fob: "retail_fob", delivered: "retail_delivered" },
};
export const BUYER_LABEL: Record<Buyer, { en: string; it: string }> = {
  distributor: { en: "Distributor", it: "Mayorista" },
  retail: { en: "Retail", it: "Tienda" },
};
/** Column heading on a quote that shows both prices for one buyer. */
export const SHORT_PRICE_LABEL: Record<PriceColumn, { en: string; it: string }> = {
  price: { en: "FOB pick-up", it: "Recojo" },
  dist_delivered: { en: "Delivered", it: "Delivery" },
  retail_fob: { en: "FOB pick-up", it: "Recojo" },
  retail_delivered: { en: "Delivered", it: "Delivery" },
};
export const buyerOf = (c: PriceColumn): Buyer => (c === "retail_fob" || c === "retail_delivered" ? "retail" : "distributor");

/** The columns a quote shows: FOB, delivered or both, for one buyer. */
export function quoteColumns(buyer: Buyer, which: "fob" | "delivered" | "both"): PriceColumn[] {
  const b = BUYER_COLUMNS[buyer];
  return which === "both" ? [b.fob, b.delivered] : [b[which]];
}

/** "4.5", "$4.50", "4,50" -> 4.5. Empty, zero or junk -> null (falls back to the catalog price). */
export function parsePrice(s: string): number | null {
  const t = s.replace(/[$\s]/g, "").replace(/,(\d{1,2})$/, ".$1").replace(/,/g, "");
  if (!/^\d*\.?\d+$/.test(t)) return null;
  const n = Math.round(Number(t) * 100) / 100;
  return n > 0 && n < 100000 ? n : null;
}
