/**
 * Live stock from Tudela's own inventory Google Sheet (Franco, 18 Dec). They keep counting in the sheet;
 * the CRM reads it (shared as "anyone with the link can view") each time Catálogo opens.
 * The sheet needs a column for the product (código/SKU or nombre) and one for the units (stock/cantidad/unidades).
 */
const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Any Google Sheets link → its CSV download link (keeps the tab, gid). Other links are used as they are. */
export function csvUrl(link: string): string {
  const m = link.match(/docs\.google\.com\/spreadsheets\/d\/([\w-]+)/);
  if (!m) return link;
  const gid = link.match(/[#&?]gid=(\d+)/)?.[1];
  return `https://docs.google.com/spreadsheets/d/${m[1]}/export?format=csv${gid ? `&gid=${gid}` : ""}`;
}

/** Minimal CSV reader (quotes and commas inside quotes). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

export type SheetStock = { key: string; units: number };

/** Rows of the sheet → product key (code or name) and units. Looks for the header in the first 10 rows. */
export function readStock(rows: string[][]): SheetStock[] {
  for (let h = 0; h < Math.min(rows.length, 10); h++) {
    const head = rows[h].map(fold);
    const code = head.findIndex((x) => /^(codigo|cod|sku|item|id)\b/.test(x));
    const name = head.findIndex((x) => /^(producto|nombre|articulo|diseno|descripcion)\b/.test(x));
    const units = head.findIndex((x) => /^(stock|cantidad|unidades|und|uds|inventario|disponible|total)\b/.test(x));
    if (units < 0 || (code < 0 && name < 0)) continue;
    const out: SheetStock[] = [];
    for (const r of rows.slice(h + 1)) {
      const key = (code >= 0 ? r[code] : "")?.trim() || (name >= 0 ? r[name] : "")?.trim();
      const n = Number(String(r[units] ?? "").replace(",", ".").replace(/[^\d.-]/g, ""));
      if (key && String(r[units] ?? "").trim() !== "" && Number.isFinite(n)) out.push({ key, units: Math.max(0, Math.round(n)) });
    }
    return out;
  }
  return [];
}

/** Which product each sheet row is: same code, or same name. */
export function matchStock(products: { id: string; sku: string | null; name: string }[], sheet: SheetStock[]) {
  const byKey = new Map<string, string>();
  for (const p of products) {
    if (p.sku) byKey.set(fold(p.sku), p.id);
    byKey.set(fold(p.name), p.id);
  }
  const found = new Map<string, number>();
  const unknown: string[] = [];
  for (const s of sheet) {
    const id = byKey.get(fold(s.key));
    if (id) found.set(id, (found.get(id) ?? 0) + s.units); else unknown.push(s.key);
  }
  return { found, unknown };
}
