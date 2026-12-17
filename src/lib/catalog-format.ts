/**
 * How the sales team thinks about the catalog (walkthrough, 10 Dec 2026):
 * - three brand lines: Charcuterie Masters (imported), Fresh Slice (the fluffy slices,
 *   imported and domestic) and Italian Heritage (made in the US);
 * - formats: Bulk, Pre-sliced (small tray, large tray, food service 16 oz), Chubs, Strips.
 * Every flow pack is a chub, so is the 'nduja 6.53 oz (SA0022). Strips and cubes are their own format.
 * An admin can set the format on a product (products.format); otherwise it is read from the name.
 */

export type ProductFormat = "bulk" | "small_tray" | "large_tray" | "food_service" | "pre_sliced" | "chub" | "strips";
/** Tudela Draws product families (kept under the original keys so older code still compiles). */
export type BrandLine = "charcuterie_masters" | "fresh_slice" | "italian_heritage" | "mouse_pads" | "other";

export const FORMATS: ProductFormat[] = ["bulk", "small_tray", "large_tray", "food_service", "pre_sliced", "chub", "strips"];
export const PRE_SLICED: ProductFormat[] = ["small_tray", "large_tray", "food_service", "pre_sliced"];
export const BRAND_LINES: BrandLine[] = ["charcuterie_masters", "fresh_slice", "italian_heritage", "mouse_pads", "other"];

export const FORMAT_LABEL: Record<ProductFormat, { en: string; it: string }> = {
  bulk: { en: "Bulk", it: "Por mayor" },
  small_tray: { en: "Small tray", it: "Pequeño" },
  large_tray: { en: "Large tray", it: "Grande" },
  food_service: { en: "Food service 16 oz", it: "Estándar" },
  pre_sliced: { en: "Pre-sliced", it: "Edición especial" },
  chub: { en: "Chub", it: "Pack" },
  strips: { en: "Strips & cubes", it: "Accesorios" },
};

export const BRAND_LABEL: Record<BrandLine, { en: string; it: string }> = {
  charcuterie_masters: { en: "Towels", it: "Toallas" },
  fresh_slice: { en: "Polos", it: "Polos" },
  italian_heritage: { en: "Caps", it: "Gorras" },
  mouse_pads: { en: "Mouse pads", it: "Mouse pads" },
  other: { en: "Other products", it: "Otros productos" },
};

interface Named { sku?: string | null; name?: string | null; category?: string | null; brand?: string | null; format?: string | null }

const isFormat = (v: unknown): v is ProductFormat => typeof v === "string" && (FORMATS as string[]).includes(v);

/** The product's format: the one an admin stored, or read from the name and price-list section. */
export function formatOf(p: Named): ProductFormat {
  if (isFormat(p.format)) return p.format;
  const name = p.name ?? "";
  const sku = (p.sku ?? "").toUpperCase();
  if (/flow\s*-?\s*pack|\bchub\b/i.test(name) || sku === "SA0022") return "chub";
  if (/\bstrips?\b|\bcubes?\b/i.test(name)) return "strips";
  if (/bulk/i.test(p.category ?? "")) return "bulk";
  // Not sliced: 'nduja in tubs/trays by the pound and prosciutto end parts.
  if (/\btub\b|nduja calabrese tray|end parts/i.test(name)) return "bulk";
  if (/food\s*service|\b16\s*oz\b/i.test(name)) return "food_service";
  if (/small\s*tray|[-–]\s*ST\b/i.test(name)) return "small_tray";
  if (/large\s*tray|[-–]\s*X?LT\b/i.test(name)) return "large_tray";
  return "pre_sliced";
}

/** The product family the team filters by: towels, polos, caps, mouse pads, other. Read from the category, then the name. */
export function brandLineOf(p: Named): BrandLine {
  const b = `${p.category ?? ""} ${p.name ?? ""}`;
  if (/toall|towel/i.test(b)) return "charcuterie_masters";
  if (/\bpolos?\b|t-?shirt|camiset/i.test(b)) return "fresh_slice";
  if (/gorra|\bcaps?\b|hat/i.test(b)) return "italian_heritage";
  if (/mouse/i.test(b)) return "mouse_pads";
  return "other";
}

const skuCollator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/** Item code order: BF0005 before BS0001, SAS9 before SAS10; products without a code go last. */
export function compareSku(a: Named, b: Named): number {
  if (!a.sku && !b.sku) return (a.name ?? "").localeCompare(b.name ?? "");
  if (!a.sku) return 1;
  if (!b.sku) return -1;
  return skuCollator.compare(a.sku, b.sku);
}

/** How sales managers read the list: bulk on top, small tray, large tray, food service, chubs, strips; by item code inside each. */
export function compareByFormatThenSku(a: Named, b: Named): number {
  return FORMATS.indexOf(formatOf(a)) - FORMATS.indexOf(formatOf(b)) || compareSku(a, b);
}

/** Does the product match a format filter? "pre_sliced" as a filter means every pre-sliced kind. */
export function matchesFormat(p: Named, filter: ProductFormat | ""): boolean {
  if (!filter) return true;
  const f = formatOf(p);
  return filter === "pre_sliced" ? PRE_SLICED.includes(f) : f === filter;
}
