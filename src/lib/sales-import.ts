// Turn any sales spreadsheet (web store export, WhatsApp / Instagram sales log, fair sales sheet,
// payment export) into one row per sale for the database (import_sales / import_sales_key).
// Columns are recognized by their header, in Spanish or English. To teach it a new header,
// add it to HEADERS below. Pure functions: used by the app upload, the folder sync API and the tests.
import { PROVINCES } from "@/lib/provinces";

export type SaleField = "date" | "ref" | "name" | "phone" | "email" | "instagram" | "city" | "dept" | "items" | "qty" | "total" | "price" | "channel" | "seller";
export type SaleChannel = "web" | "instagram" | "whatsapp" | "facebook" | "popup" | "store" | "wholesale" | "other";
export interface SaleRow { date: string | null; ref: string | null; name: string; phone: string; email: string; instagram: string; city: string; dept: string; items: string; total: number | null; channel: SaleChannel; seller: string }

const fold = (s: unknown) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[°º#.:_()/-]/g, " ").replace(/\s+/g, " ").trim();

/** Header words per field, most specific first. Matching is on the folded header (no accents, lower case). */
export const HEADERS: Record<SaleField, string[]> = {
  date: ["fecha de venta", "fecha de pedido", "fecha pedido", "fecha", "created at", "order date", "paid at", "date", "dia"],
  ref: ["numero de pedido", "nro pedido", "n pedido", "pedido", "order number", "order id", "order", "boleta", "comprobante", "n boleta", "id pedido", "nro"],
  name: ["nombre cliente", "nombre del cliente", "cliente", "nombre", "billing name", "shipping name", "customer name", "customer", "comprador"],
  phone: ["celular", "whatsapp", "telefono", "movil", "cel", "billing phone", "shipping phone", "phone"],
  email: ["correo electronico", "correo", "e mail", "email", "mail"],
  instagram: ["usuario instagram", "usuario ig", "instagram", "ig"],
  city: ["distrito", "ciudad", "shipping city", "billing city", "city"],
  dept: ["departamento", "region", "provincia", "shipping province", "billing province", "province", "state"],
  items: ["productos", "producto", "lineitem name", "descripcion", "detalle", "articulo", "items", "item", "product"],
  qty: ["cantidad", "lineitem quantity", "unidades", "qty", "quantity", "cant"],
  total: ["total venta", "total s", "total", "monto", "importe", "amount", "venta"],
  price: ["precio unitario", "lineitem price", "p unit", "precio", "price"],
  channel: ["canal de venta", "canal", "red social", "plataforma", "medio", "origen", "channel", "source"],
  seller: ["vendedor", "vendedora", "vendio", "atendido por", "responsable", "seller"],
};

/** Which column holds which field. A header is used once, by the first field (in HEADERS order) that names it. */
export function mapHeaders(headers: string[], sample: unknown[][] = []): Partial<Record<SaleField, number>> {
  const f = headers.map(fold);
  const out: Partial<Record<SaleField, number>> = {};
  const used = new Set<number>();
  // Shopify calls the order number "Name" (#1001): treat it as the reference when it looks like one.
  const nameIdx = f.findIndex((h) => h === "name");
  if (nameIdx >= 0 && sample.slice(0, 5).some((r) => /^#?\d{3,}$/.test(String(r[nameIdx] ?? "").trim()))) { out.ref = nameIdx; used.add(nameIdx); }
  for (const field of Object.keys(HEADERS) as SaleField[]) {
    if (out[field] != null) continue;
    for (const word of HEADERS[field]) {
      let i = f.findIndex((h, j) => !used.has(j) && h === word);
      if (i < 0 && word.length > 3) i = f.findIndex((h, j) => !used.has(j) && (h.startsWith(word + " ") || h.endsWith(" " + word)));
      if (i >= 0) { out[field] = i; used.add(i); break; }
    }
  }
  return out;
}

const pad = (n: number) => String(n).padStart(2, "0");
/** Dates as ISO (yyyy-mm-dd): ISO, dd/mm/yyyy (Peru), Excel serial numbers, JS dates. */
export function parseDate(v: unknown): string | null {
  if (v == null || v === "") return null;
  if (v instanceof Date && !isNaN(v.getTime())) return v.toISOString().slice(0, 10);
  if (typeof v === "number" && v > 20000 && v < 80000) {
    const d = new Date(Date.UTC(1899, 11, 30) + v * 86400000);
    return d.toISOString().slice(0, 10);
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${pad(+m[2])}-${pad(+m[3])}`;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
  if (m) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    const d = Number(m[1]), mo = Number(m[2]);
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) return `${y}-${pad(mo)}-${pad(d)}`;
  }
  if (/^\d{5}$/.test(s)) return parseDate(Number(s));
  return null;
}

/** Money in soles: "S/ 1,234.50", "1.234,50", 129 → number. */
export function parseMoney(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  let s = String(v ?? "").replace(/[^\d.,-]/g, "");
  if (!s || !/\d/.test(s)) return null;
  if (s.includes(",") && s.includes(".")) s = s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  else if (s.includes(",")) s = /,\d{1,2}$/.test(s) ? s.replace(",", ".") : s.replace(/,/g, "");
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

/** Sales channel from a cell ("IG", "Wsp", "Feria Jockey", "Shopify"...) or, failing that, from the file name. */
export function parseChannel(v: unknown, fileName = ""): SaleChannel {
  const s = fold(v) || "";
  const pick = (t: string): SaleChannel | null => {
    if (/insta|\big\b/.test(t)) return "instagram";
    if (/whats|wsp|wasap|wpp|\bwa\b/.test(t)) return "whatsapp";
    if (/face|\bfb\b|messenger/.test(t)) return "facebook";
    if (/feria|pop ?up|bazar|evento|\bexpo\b/.test(t)) return "popup";
    if (/mayor|wholesale|b2b/.test(t)) return "wholesale";
    if (/shopify|woo|web|online|tienda virtual|pagina/.test(t)) return "web";
    if (/tienda|store|local/.test(t)) return "store";
    return null;
  };
  return pick(s) ?? pick(fold(fileName)) ?? "other";
}

const DEPT = new Map(PROVINCES.flatMap((p) => [[fold(p.name), p.code], [fold(p.code), p.code]]));
DEPT.set("lima metropolitana", "LI"); DEPT.set("cuzco", "CU"); DEPT.set("callao", "CL");
export const parseDept = (v: unknown) => DEPT.get(fold(v).replace(/^(departamento|region) (de )?/, "")) ?? "";

const cell = (r: unknown[], i: number | undefined) => (i == null ? "" : String(r[i] ?? "").trim());

/**
 * Rows of a sheet → one SaleRow per sale. Lines of the same order (same reference) are joined:
 * items listed together, total taken from the order total (or added up from quantity × price).
 */
export function salesFromSheet(headers: string[], rows: unknown[][], fileName = ""): { sales: SaleRow[]; mapping: Partial<Record<SaleField, number>>; missing: SaleField[] } {
  const map = mapHeaders(headers, rows);
  const missing = (["date", "items", "total"] as SaleField[]).filter((f) => map[f] == null && !(f === "total" && map.price != null));
  const byRef = new Map<string, SaleRow & { _lineTotal: number }>();
  const sales: (SaleRow & { _lineTotal: number })[] = [];
  for (const r of rows) {
    if (!r.some((c) => String(c ?? "").trim() !== "")) continue;
    const qty = parseMoney(cell(r, map.qty)) ?? 1;
    const item = cell(r, map.items);
    const price = parseMoney(map.price != null ? r[map.price] : null);
    const total = parseMoney(map.total != null ? r[map.total] : null);
    const line = item ? (qty && qty !== 1 ? `${qty} ${item}` : item) : "";
    const ref = cell(r, map.ref).replace(/^#/, "") || null;
    const prev = ref ? byRef.get(ref) : undefined;
    if (prev) {
      if (line) prev.items = prev.items ? `${prev.items}, ${line}` : line;
      if (total != null && total > (prev.total ?? 0)) prev.total = total;
      prev._lineTotal += (price ?? 0) * (qty || 1);
      for (const k of ["name", "phone", "email", "instagram", "city", "dept", "seller"] as const) if (!prev[k]) prev[k] = k === "dept" ? parseDept(cell(r, map.dept)) : cell(r, map[k]);
      continue;
    }
    const sale = {
      date: parseDate(map.date != null ? r[map.date] : null), ref, name: cell(r, map.name), phone: cell(r, map.phone), email: cell(r, map.email).toLowerCase(),
      instagram: cell(r, map.instagram).replace(/^@/, ""), city: cell(r, map.city), dept: parseDept(cell(r, map.dept)), items: line,
      total, channel: parseChannel(map.channel != null ? r[map.channel] : "", fileName), seller: cell(r, map.seller), _lineTotal: (price ?? 0) * (qty || 1),
    };
    sales.push(sale);
    if (ref) byRef.set(ref, sale);
  }
  return {
    sales: sales.map(({ _lineTotal, ...s }) => ({ ...s, total: s.total ?? (_lineTotal > 0 ? Math.round(_lineTotal * 100) / 100 : null) }))
      .filter((s) => s.items || s.total != null),
    mapping: map,
    missing,
  };
}

/** A Shopify "order created" webhook (or WooCommerce order JSON) → one SaleRow. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function saleFromStoreOrder(o: any): SaleRow | null {
  if (!o || typeof o !== "object") return null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const lines: any[] = o.line_items ?? [];
  if (!lines.length && o.total_price == null && o.total == null) return null;
  const addr = o.shipping_address ?? o.billing_address ?? o.shipping ?? o.billing ?? {};
  const cust = o.customer ?? {};
  const name = [cust.first_name ?? addr.first_name, cust.last_name ?? addr.last_name].filter(Boolean).join(" ") || addr.name || "";
  return {
    date: parseDate(o.created_at ?? o.date_created ?? null),
    ref: String(o.name ?? o.order_number ?? o.number ?? o.id ?? "").replace(/^#/, "") || null,
    name, phone: String(o.phone ?? cust.phone ?? addr.phone ?? o.billing?.phone ?? ""), email: String(o.email ?? cust.email ?? o.billing?.email ?? "").toLowerCase(),
    instagram: "", city: String(addr.city ?? ""), dept: parseDept(addr.province ?? addr.state ?? ""),
    items: lines.map((l) => `${l.quantity && l.quantity !== 1 ? `${l.quantity} ` : ""}${l.name ?? l.title ?? ""}`.trim()).filter(Boolean).join(", "),
    total: parseMoney(o.total_price ?? o.total ?? null), channel: "web", seller: "",
  };
}
