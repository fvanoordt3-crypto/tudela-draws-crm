import { nf } from "@/lib/intl-cache";
/** Catalog helpers shared by the page, the price list import and tests. */

export interface Product {
  id: string;
  sku: string | null;
  name: string;
  category: string | null;
  description: string | null;
  pack_size: string | null;
  unit: string | null;
  /** Distributor FOB: the distributor picks up. */
  price: number | null;
  /** Distributor delivered: we deliver to the distributor. */
  dist_delivered: number | null;
  /** Retail FOB: the store picks up. */
  retail_fob: number | null;
  /** Retail delivered: we deliver to the store. */
  retail_delivered: number | null;
  /** Suggested shelf price (optional). */
  retail_price: number | null;
  shelf_life: string | null;
  upc: string | null;
  notes: string | null;
  active: boolean;
  /** Master data from the company price list (Dec 2026). */
  brand?: string | null;
  origin?: string | null;
  unit_weight?: string | null;
  units_per_case?: number | null;
  cases_per_pallet?: number | null;
  case_net_lb?: number | null;
  gtin?: string | null;
  status?: "active" | "new" | "not_active" | null;
  /** lb (bulk) or case (pre-sliced). Pre-sliced items are priced per case in all four columns, except catch weight. */
  retail_unit?: "lb" | "case" | null;
  promo?: string | null;
  /** Tudela: production cost per unit (for profit), units in stock (null = not counted) and the sold-out message. */
  unit_cost?: number | null;
  stock?: number | null;
  sold_out_message?: string | null;
  /** Promotion price per price list column and the dates it runs (crm-import/21-order-prices.sql). */
  promo_price?: number | null;
  promo_dist_delivered?: number | null;
  promo_retail_fob?: number | null;
  promo_retail_delivered?: number | null;
  promo_start?: string | null;
  promo_end?: string | null;
  image_path?: string | null;
  /** bulk, small_tray, large_tray, food_service, pre_sliced, chub or strips (see catalog-format.ts). Null = read from the name. */
  format?: string | null;
  /** Signed link to the photo, filled in by the page. */
  image_url?: string | null;
  /** Spec sheet facts from the operations item master file, kept current by the folder sync (lib/spec-sheet-pdf.ts). */
  spec?: ProductSpec | null;
}

/** What the item master file says about an item (scripts/folder-sync). Never prices or costs. */
export interface ProductSpec {
  description?: string; brand?: string; status?: string; origin?: string;
  unit_net_oz?: number; unit_gross_oz?: number; unit_weight_lb?: number; unit_size_in?: string;
  units_per_case?: number; case_net_lb?: number; case_gross_lb?: number;
  case_dims_in?: string; case_dims_cm?: string; box_type?: string; case_cube?: number;
  ti?: number; hi?: number; cases_per_pallet?: number; pallet_net_lb?: number; pallet_gross_lb?: number;
  shelf_life_days?: number; upc?: string; gtin?: string; ingredients?: string;
  /** Which file and when (set by the database). */
  source?: string; synced_at?: string;
}

/** Catch-weight items are sold by the pound even when they are pre-sliced ("RW" = random weight). */
export function isCatchWeight(p: { name?: string | null; notes?: string | null; promo?: string | null }): boolean {
  return /catch\s*weigh|\bRW\b/i.test(`${p.name ?? ""} ${p.notes ?? ""} ${p.promo ?? ""}`);
}

/**
 * The unit a price is in. The company price file says distributor prices are $/lb for
 * every item, but its pre-sliced numbers are case prices (Bresaola 3oz tray: distributor
 * $53.11, retail $62.48 a case; retail is distributor +17.6% on every line, bulk or
 * sliced). So: pre-sliced = per case in all four columns; bulk and catch weight = per lb;
 * a few items say "per box/piece" in the note.
 */
export function priceUnit(
  p: { name?: string | null; notes?: string | null; promo?: string | null; unit?: string | null; retail_unit?: string | null },
): string {
  const per = /\bper (box|piece|pc|each|unit|kit)\b/i.exec(p.notes ?? "")?.[1]?.toLowerCase();
  if (per) return per;
  if (p.retail_unit === "case") return isCatchWeight(p) ? "lb" : "case";
  return p.unit || "lb";
}

/** A price on file, or null. A 0 in the price file means "no price", not free. */
export function priceValue(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Promo notes in the price file always say "/lb"; on a per-case item the number is a case price. */
export function promoText(p: Parameters<typeof priceUnit>[0]): string | null {
  if (!p.promo) return null;
  return priceUnit(p) === "case" ? p.promo.replace(/\/lb\b/gi, "/case") : p.promo;
}

export type ProductField = "sku" | "name" | "category" | "description" | "pack_size" | "unit" | "price" | "dist_delivered" | "retail_fob" | "retail_delivered" | "retail_price" | "shelf_life" | "upc" | "notes";

const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

const SYNONYMS: Record<ProductField, string[]> = {
  sku: ["sku", "item", "item #", "item no", "item number", "item code", "product code", "code", "codice", "article", "art", "part number"],
  name: ["name", "product", "product name", "item name", "item description", "prodotto", "descrizione prodotto", "nome"],
  category: ["category", "type", "family", "line", "product line", "categoria", "famiglia"],
  description: ["description", "details", "descrizione", "ingredients"],
  pack_size: ["pack", "pack size", "case pack", "size", "packaging", "case size", "formato", "confezione", "pack size weight", "weight"],
  unit: ["unit", "uom", "unit of measure", "sold by", "unita"],
  price: ["distributor fob", "dist fob", "distributor pick up", "distributor pickup", "price", "distributor price", "wholesale", "wholesale price", "fob", "fob price", "cost", "case price", "unit price", "list price", "prezzo", "dist price", "net price"],
  dist_delivered: ["distributor delivered", "distributor deliver", "dist delivered", "dist deliver", "delivered distributor", "distributor delivery", "delivered", "delivered price", "dlvd"],
  retail_fob: ["retail fob", "retailer fob", "retail pick up", "retail pickup", "fob retail"],
  retail_delivered: ["retail delivered", "retail deliver", "retailer delivered", "delivered retail", "retail delivery"],
  retail_price: ["srp", "msrp", "suggested retail", "shelf price", "retail", "retail price", "prezzo al pubblico"],
  shelf_life: ["shelf life", "shelf", "scadenza", "shelf life days"],
  upc: ["upc", "gtin", "ean", "barcode", "upc code"],
  notes: ["notes", "note", "comments", "remarks"],
};

/** Guess which product field each spreadsheet column holds. */
export function mapProductHeaders(headers: string[]): (ProductField | null)[] {
  const taken = new Set<ProductField>();
  const result = headers.map((h) => {
    const f = fold(h);
    if (!f) return null;
    for (const [field, words] of Object.entries(SYNONYMS) as [ProductField, string[]][]) {
      if (!taken.has(field) && words.includes(f)) { taken.add(field); return field; }
    }
    return null;
  });
  // Loose second pass: header contains a synonym ("Distributor Price / case").
  headers.forEach((h, i) => {
    if (result[i]) return;
    const f = fold(h);
    for (const [field, words] of Object.entries(SYNONYMS) as [ProductField, string[]][]) {
      if (!taken.has(field) && words.some((w) => w.length > 3 && f.includes(w))) { taken.add(field); result[i] = field; return; }
    }
  });
  // "Description" alone with no product name column is the name.
  if (!result.includes("name") && result.includes("description")) result[result.indexOf("description")] = "name";
  return result;
}

export function parseMoney(v: unknown): number | null {
  if (v == null || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? Math.round(v * 100) / 100 : null;
  const s = String(v).replace(/[$€\s]/g, "");
  const normalized = /,\d{2}$/.test(s) && !s.includes(".") ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  const n = Number(normalized);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
}

export type ProductInput = Omit<Product, "id" | "active">;

/** Rows from a price list into product records; rows without a name are skipped. */
export function rowsToProducts(headers: string[], rows: unknown[][]): ProductInput[] {
  const map = mapProductHeaders(headers);
  const out: ProductInput[] = [];
  for (const r of rows) {
    const p: ProductInput = { sku: null, name: "", category: null, description: null, pack_size: null, unit: null, price: null, dist_delivered: null, retail_fob: null, retail_delivered: null, retail_price: null, shelf_life: null, upc: null, notes: null };
    map.forEach((field, i) => {
      if (!field) return;
      const raw = r[i];
      if (field === "price" || field === "dist_delivered" || field === "retail_fob" || field === "retail_delivered" || field === "retail_price") p[field] = parseMoney(raw);
      else {
        const s = String(raw ?? "").trim();
        (p as unknown as Record<string, string | null>)[field] = s || null;
      }
    });
    p.name = (p.name ?? "").trim();
    if (!p.name) continue;
    out.push(p);
  }
  return out;
}

export const usd2 = (n: number | null | undefined) => (n == null ? "—" : nf("es-PE", { style: "currency", currency: "PEN" }).format(n));
