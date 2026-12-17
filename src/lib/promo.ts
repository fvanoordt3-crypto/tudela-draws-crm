// Prices on a sales order (Renee, head of customer service, 14 Dec 2026): reps never type a price.
// Each line is either the Regular price from the account's price list or, only when the catalog
// has a promotion running for that product, the Promotion price. Having a promotion doesn't mean
// the customer gets it: the rep picks Regular or Promotion per line.
// Pure code (no database): tested in __tests__/promo.test.ts.

import { priceUnit, priceValue } from "./catalog";
import type { PriceColumn } from "./price-list";

export type PriceType = "regular" | "promo";

/** The promotion price column for each list price column (added by crm-import/21-order-prices.sql). */
export const PROMO_COLUMN: Record<PriceColumn, "promo_price" | "promo_dist_delivered" | "promo_retail_fob" | "promo_retail_delivered"> = {
  price: "promo_price",
  dist_delivered: "promo_dist_delivered",
  retail_fob: "promo_retail_fob",
  retail_delivered: "promo_retail_delivered",
};
export const PROMO_FIELDS = ["promo_price", "promo_dist_delivered", "promo_retail_fob", "promo_retail_delivered"] as const;

export interface Promo { price: number; from: string | null; until: string | null }

/** A product row as the order form reads it from the catalog (promo columns only after SQL 21). */
export interface PricedRow {
  name?: string | null; notes?: string | null; promo?: string | null; unit?: string | null; retail_unit?: string | null;
  price?: unknown; dist_delivered?: unknown; retail_fob?: unknown; retail_delivered?: unknown;
  promo_price?: unknown; promo_dist_delivered?: unknown; promo_retail_fob?: unknown; promo_retail_delivered?: unknown;
  promo_start?: string | null; promo_end?: string | null;
  case_net_lb?: unknown; cases_per_pallet?: unknown;
}

/** "Promo $6.68/lb to 12/31/26" (the price file's note): the price and the end date. */
export function parsePromoNote(note: string | null | undefined): Promo | null {
  if (!note) return null;
  const p = note.match(/\$\s*(\d+(?:\.\d+)?)/);
  if (!p) return null;
  const price = Number(p[1]);
  if (!(price > 0)) return null;
  const d = note.match(/\bto\s+(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/i);
  const until = d ? `${d[3].length === 2 ? `20${d[3]}` : d[3]}-${d[1].padStart(2, "0")}-${d[2].padStart(2, "0")}` : null;
  return { price, from: null, until };
}

const day = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);

/**
 * The promotion running today for this product on this price column, or null.
 * With the promo columns in the database (SQL 21) only those count. Before that, the price file's
 * note ("Promo $X to mm/dd/yy") is read, and only for Distributor FOB, the price it is written for.
 * A "promotion" that is not below the regular price is ignored.
 */
export function activePromo(p: PricedRow, column: PriceColumn, today: string): Promo | null {
  const regular = priceValue(p[column]);
  const structured = PROMO_FIELDS.some((f) => f in p);
  let promo: Promo | null;
  if (structured) {
    const v = priceValue(p[PROMO_COLUMN[column]]);
    promo = v == null ? null : { price: v, from: day(p.promo_start), until: day(p.promo_end) };
  } else {
    promo = column === "price" ? parsePromoNote(p.promo) : null;
  }
  if (!promo) return null;
  if (promo.from && promo.from > today) return null;
  if (promo.until && promo.until < today) return null;
  if (regular != null && promo.price >= regular) return null;
  return promo;
}

/** Everything the order needs to price one product: list price, promotion, price unit and case weight. */
export interface LinePricing { regular: number | null; promo: Promo | null; price_unit: string; case_lb: number | null; per_pallet: number | null }

export function linePricing(p: PricedRow, column: PriceColumn, today: string): LinePricing {
  const n = (v: unknown) => { const x = Number(v); return v == null || v === "" || !Number.isFinite(x) || x <= 0 ? null : x; };
  return {
    regular: priceValue(p[column]),
    promo: activePromo(p, column, today),
    price_unit: priceUnit(p),
    case_lb: n(p.case_net_lb),
    per_pallet: n(p.cases_per_pallet),
  };
}

/** The price a line gets: Regular, or Promotion when one is running (otherwise Regular). */
export function pickPrice(pr: LinePricing, type: PriceType | null | undefined): { price: number | null; type: PriceType } {
  if (type === "promo" && pr.promo) return { price: pr.promo.price, type: "promo" };
  return { price: pr.regular, type: "regular" };
}
