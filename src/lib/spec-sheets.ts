// Spec sheets (the quality department's product sheet: photo, description, item code, case size and
// weight, allergens, nutrition facts). They live in the sales folder as kind "spec_sheet" and belong to
// a product through its item code in the file name ("PR0004 Prosciutto di Parma.pdf"). No extra table:
// dropping a new file for an item code is all it takes, and the newest file wins. Never any prices.

export interface SpecFile { id: string; name: string; path: string; kind: string; created_at?: string | null }
export interface SpecProduct { id: string; sku: string | null; name: string; active?: boolean }

const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]+/g, " ");

/** Item codes from `skus` that appear as a whole word in a file name ("pr0004_spec" finds PR0004). */
export function skusInName(name: string, skus: Iterable<string>): string[] {
  const words = new Set(norm(name).split(" ").filter(Boolean));
  // "PR0004spec" or "SPEC-PR0004-v2": also look inside joined words.
  const flat = norm(name).replace(/ /g, "|");
  const out: string[] = [];
  for (const raw of skus) {
    const sku = norm(raw).trim();
    if (!sku || sku.includes(" ")) continue;
    if (words.has(sku) || new RegExp(`(^|\\||[^A-Z0-9])${sku}(?![0-9])`).test(flat)) out.push(raw);
  }
  return out;
}

/** Product id -> its spec sheets, newest first. Files are matched on item code only (never guessed by name). */
export function specSheetsByProduct<F extends SpecFile>(products: SpecProduct[], files: F[]): Map<string, F[]> {
  const bySku = new Map<string, string[]>();
  for (const p of products) if (p.sku?.trim()) bySku.set(p.sku.trim(), [...(bySku.get(p.sku.trim()) ?? []), p.id]);
  const out = new Map<string, F[]>();
  const sheets = files.filter((f) => f.kind === "spec_sheet").sort((a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")));
  for (const f of sheets) {
    for (const sku of skusInName(f.name, bySku.keys())) {
      for (const id of bySku.get(sku) ?? []) out.set(id, [...(out.get(id) ?? []), f]);
    }
  }
  return out;
}

/** Spec sheet files whose name holds no item code from the catalog (so they reach no product). */
export function unmatchedSpecSheets<F extends SpecFile>(products: SpecProduct[], files: F[]): F[] {
  const skus = products.map((p) => p.sku?.trim()).filter(Boolean) as string[];
  return files.filter((f) => f.kind === "spec_sheet" && !skusInName(f.name, skus).length);
}

/** Active products without a spec sheet yet, by item code. */
export function missingSpecSheets<P extends SpecProduct>(products: P[], have: Map<string, unknown[]>): P[] {
  return products.filter((p) => p.active !== false && !have.get(p.id)?.length).sort((a, b) => String(a.sku ?? "").localeCompare(String(b.sku ?? "")));
}

/** How a spec sheet is named when it is added from a product: item code first, so it always matches. */
export function specSheetName(p: { sku: string | null; name: string }): string {
  return [p.sku?.trim(), p.name.trim(), "spec sheet"].filter(Boolean).join(" - ");
}

/** CSV of the products still missing a spec sheet (for the quality team). */
export function missingCsv(products: { sku: string | null; name: string; brand?: string | null }[]): string {
  const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
  return ["Item #,Product,Brand", ...products.map((p) => [p.sku ?? "", p.name, p.brand ?? ""].map(q).join(","))].join("\r\n");
}
