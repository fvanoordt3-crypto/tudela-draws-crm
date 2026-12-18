// Turn any sales spreadsheet (web store export, WhatsApp / Instagram sales log, fair sales sheet,
// payment export) into one row per sale for the database (import_sales / import_sales_key).
// Columns are recognized by their header, in Spanish or English. To teach it a new header,
// add it to HEADERS below. Pure functions: used by the app upload, the folder sync API and the tests.
import { PROVINCES } from "@/lib/provinces";

export type SaleField = "date" | "leadDate" | "ref" | "name" | "status" | "kind" | "phone" | "email" | "instagram" | "dni" | "gender" | "age" | "promo" | "address" | "city" | "dept"
  | "delivery" | "deliveryAddr" | "product" | "design" | "items" | "qty" | "total" | "price" | "payment" | "cost" | "costQty" | "channel" | "seller";
export type SaleChannel = "web" | "instagram" | "whatsapp" | "facebook" | "popup" | "store" | "wholesale" | "other";
export type SaleStatus = "done" | "in_progress" | "to_ship" | "to_receive" | "waiting_payment" | "wanted" | "on_hold" | "cancelled";
export interface SaleRow {
  date: string | null; ref: string | null; name: string; phone: string; email: string; instagram: string; city: string; dept: string; items: string; total: number | null; channel: SaleChannel; seller: string;
  // Optional: the columns of Tudela's own customer Excel (BD CLIENTES).
  status?: SaleStatus; origin?: string; cost?: number | null; qty?: number | null; product?: string; design?: string; payment?: string; promo?: string;
  dni?: string; gender?: string; age?: string; address?: string; delivery?: string; kind?: "person" | "business"; nth?: number; sku?: string;
}

/** Sale status in the database ↔ how the Excel and the app say it. */
export const STATUS_LABEL: Record<SaleStatus, string> = {
  done: "Concretado", in_progress: "En proceso", to_ship: "Pendiente de envío", to_receive: "Pendiente de recepción",
  waiting_payment: "Espera de voucher", wanted: "Quería comprar", on_hold: "Stand by", cancelled: "Cancelado",
};

const fold = (s: unknown) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[°º#.:_()/-]/g, " ").replace(/\s+/g, " ").trim();

/** Header words per field, most specific first. Matching is on the folded header (no accents, lower case). */
export const HEADERS: Record<SaleField, string[]> = {
  date: ["fecha de venta", "fecha de pago", "fecha de pedido", "fecha pedido", "fecha", "created at", "order date", "paid at", "date", "dia"],
  leadDate: ["fecha de ingreso lead", "fecha de ingreso", "fecha de contacto"],
  ref: ["numero de pedido", "nro pedido", "n pedido", "pedido", "order number", "order id", "order", "boleta", "comprobante", "n boleta", "id pedido", "nro"],
  name: ["nombre cliente", "nombre del cliente", "cliente", "nombre", "billing name", "shipping name", "customer name", "customer", "comprador"],
  status: ["status", "estado del pedido", "estado"],
  phone: ["celular", "whatsapp", "telefono", "movil", "cel", "billing phone", "shipping phone", "phone"],
  email: ["correo electronico", "correo", "e mail", "email", "mail"],
  instagram: ["usuario instagram", "usuario ig", "instagram", "ig"],
  dni: ["dni", "nro documento", "numero de documento", "documento"],
  gender: ["sexo", "genero"],
  age: ["edad"],
  promo: ["codigo promocional", "codigo promo", "cupon", "codigo de descuento"],
  address: ["direccion de casa", "dirrecion de casa", "dirreccion de casa", "direccion"],
  city: ["distrito", "ciudad", "shipping city", "billing city", "city"],
  dept: ["departamento", "region", "provincia", "shipping province", "billing province", "province", "state"],
  delivery: ["realizar entrega en", "tipo de entrega", "entrega en"],
  deliveryAddr: ["direccion de entrega", "direccion entrega"],
  product: ["tipo de producto"],
  kind: ["tipo de cliente", "tipo"],
  design: ["diseno", "modelo"],
  qty: ["de productos", "n de productos", "cantidad", "lineitem quantity", "unidades", "qty", "quantity", "cant"],
  items: ["productos", "producto", "lineitem name", "descripcion", "detalle", "articulo", "items", "item", "product"],
  total: ["precio total", "total venta", "total s", "total", "monto", "importe", "amount", "venta"],
  price: ["precio unitario", "lineitem price", "p unit", "precio", "price"],
  payment: ["banco transferencia", "metodo de pago", "forma de pago", "medio de pago", "banco"],
  cost: ["costo de produccion", "costo unitario", "egreso", "costo"],
  costQty: ["cantidad"],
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

/** Lima and Callao districts (customers write "Surco", "Miraflores"...): they belong to the Lima department. */
const LIMA = new Set(["ancon", "ate", "barranco", "brena", "carabayllo", "chaclacayo", "chorrillos", "cieneguilla", "comas", "el agustino", "independencia", "jesus maria", "la molina", "la victoria",
  "lince", "los olivos", "lurigancho", "chosica", "lurin", "magdalena", "magdalena del mar", "miraflores", "pachacamac", "pucusana", "pueblo libre", "puente piedra", "punta hermosa", "punta negra",
  "rimac", "san bartolo", "san borja", "san isidro", "san juan de lurigancho", "sjl", "san juan de miraflores", "sjm", "san luis", "san martin de porres", "smp", "san miguel", "santa anita",
  "santa maria del mar", "santa rosa", "surco", "santiago de surco", "surquillo", "villa el salvador", "villa maria del triunfo", "cercado de lima", "lima", "asia", "canete", "huaral", "huacho"]);
const CALLAO = new Set(["callao", "bellavista", "la perla", "la punta", "carmen de la legua", "ventanilla", "mi peru"]);
/** Cities and beaches outside Lima that customers write instead of the department. */
const CITY_DEPT: Record<string, string> = {
  trujillo: "LL", huanchaco: "LL", chicama: "LL", paita: "PI", talara: "PI", organos: "PI", mancora: "PI", "los organos": "PI", vichayito: "PI", lobitos: "PI",
  chiclayo: "LB", pimentel: "LB", paracas: "IC", pisco: "IC", huacachina: "IC", iquitos: "LO", chachapoyas: "AM", huaraz: "AN", chimbote: "AN",
  huanchaquito: "LL", tumbes: "TU", "punta sal": "TU", zorritos: "TU", cusco: "CU", puno: "PU", tacna: "TA", ilo: "MO", tarapoto: "SM", pucallpa: "UC", huancayo: "JU",
};
export function deptOf(city: string, dept = ""): string {
  const d = parseDept(dept);
  if (d) return d;
  const c = fold(city);
  if (!c) return "";
  if (LIMA.has(c)) return "LI";
  if (CALLAO.has(c)) return "CL";
  return CITY_DEPT[c] ?? parseDept(c);
}

/** "Concretado", "Pendiente Envío", "Querian comprar"... → status code. Empty = done (a sale). */
export function parseStatus(v: unknown): SaleStatus {
  const s = fold(v);
  if (!s || /concret|vendid|pagad|entregad|complet|paid|fulfilled/.test(s)) return "done";
  if (/envio|enviar|despach/.test(s)) return "to_ship";
  if (/recep|recib/.test(s)) return "to_receive";
  if (/voucher|pago|constancia/.test(s)) return "waiting_payment";
  if (/quer|interes/.test(s)) return "wanted";
  if (/stand|espera|pausa/.test(s)) return "on_hold";
  if (/cancel|anulad|devuel/.test(s)) return "cancelled";
  if (/proceso|produccion/.test(s)) return "in_progress";
  return "done";
}

/** Where the customer came from, in the client's words, kept apart from the channel: "Anuncio IG", "Instagram orgánico", "WhatsApp referidos"... */
export function parseOrigin(v: unknown): string {
  const raw = String(v ?? "").trim();
  const s = fold(raw);
  if (!s) return "";
  const ad = /\bad\b|\bads\b|anuncio|publicidad|pauta/.test(s);
  const ig = /insta|\big\b/.test(s), wsp = /whats|wsp|wasap|wpp/.test(s), fb = /face|\bfb\b/.test(s);
  if (ad && wsp && ig) return "Anuncio IG a WhatsApp";
  if (ad && /interacc/.test(s)) return "Anuncio de interacción";
  if (ad) return ig ? "Anuncio Instagram" : wsp ? "Anuncio WhatsApp" : fb ? "Anuncio Facebook" : "Anuncio";
  if (wsp) return /refer/.test(s) ? "WhatsApp referidos" : "WhatsApp orgánico";
  if (ig) return "Instagram orgánico";
  if (fb) return "Facebook";
  if (/\bpv\b|fisico|tienda|local/.test(s)) return "Punto de venta";
  if (/feria|bazar|evento/.test(s)) return "Feria";
  if (/refer/.test(s)) return "Referido";
  return raw.slice(0, 60);
}

/** Digits only; a DNI that lost its leading zero in Excel (7 digits) gets it back. */
export const cleanDni = (v: unknown) => { const d = String(v ?? "").replace(/\.0+$/, "").replace(/\D/g, ""); return d.length === 7 ? `0${d}` : d.length >= 8 && d.length <= 12 ? d : ""; };
const cleanNum = (v: unknown) => String(v ?? "").replace(/\.0+$/, "").trim();

/** What looks wrong in a file before saving (shown in the preview, nothing is changed). */
export interface ReadIssue { row: number; text: string }

/**
 * Rows of a sheet → one SaleRow per sale. Lines of the same order (same reference) are joined:
 * items listed together, total taken from the order total (or added up from quantity × price).
 */
export function salesFromSheet(headers: string[], rows: unknown[][], fileName = ""): { sales: SaleRow[]; mapping: Partial<Record<SaleField, number>>; missing: SaleField[]; issues: ReadIssue[] } {
  const map = mapHeaders(headers, rows);
  const missing = (["date", "items", "total"] as SaleField[]).filter((f) => map[f] == null && !(f === "total" && map.price != null) && !(f === "items" && map.product != null));
  const byRef = new Map<string, SaleRow & { _lineTotal: number }>();
  const sales: (SaleRow & { _lineTotal: number })[] = [];
  const issues: ReadIssue[] = [];
  const seen = new Map<string, number>();
  const today = new Date().toISOString().slice(0, 10);
  let lastDate: string | null = null;
  rows.forEach((r, idx) => {
    if (!r.some((c) => String(c ?? "").trim() !== "")) return;
    const rowNo = idx + 2;
    const qty = parseMoney(cell(r, map.qty)) ?? 1;
    const product = cell(r, map.product), design = cell(r, map.design);
    const item = cell(r, map.items) || [product, design].filter(Boolean).join(" ");
    const price = parseMoney(map.price != null ? r[map.price] : null);
    const total = parseMoney(map.total != null ? r[map.total] : null);
    const line = item ? (qty && qty !== 1 ? `${qty} ${item}` : item) : "";
    const ref = cell(r, map.ref).replace(/^#/, "") || null;
    const prev = ref ? byRef.get(ref) : undefined;
    if (prev) {
      if (line) prev.items = prev.items ? `${prev.items}, ${line}` : line;
      if (total != null && total > (prev.total ?? 0)) prev.total = total;
      prev._lineTotal += (price ?? 0) * (qty || 1);
      for (const k of ["name", "phone", "email", "instagram", "city", "seller"] as const) if (!prev[k]) prev[k] = cell(r, map[k]);
      if (!prev.dept) prev.dept = deptOf(cell(r, map.city), cell(r, map.dept));
      return;
    }
    // No date: logs are in order, so the sale takes the date of the row above (and the preview says so).
    const own = parseDate(map.date != null ? r[map.date] : null) ?? parseDate(map.leadDate != null ? r[map.leadDate] : null);
    const date = own ?? lastDate;
    if (own) lastDate = own;
    const unitCost = parseMoney(map.cost != null ? r[map.cost] : null);
    const costQty = parseMoney(map.costQty != null ? r[map.costQty] : null);
    const kindRaw = fold(cell(r, map.kind));
    const name = cell(r, map.name).replace(/\s+/g, " ");
    const phone = cleanNum(cell(r, map.phone));
    const where = [cell(r, map.delivery), cell(r, map.deliveryAddr)].filter(Boolean).join(": ");
    const sale: SaleRow & { _lineTotal: number } = {
      date, ref, name, phone, email: cell(r, map.email).toLowerCase(),
      instagram: cell(r, map.instagram).replace(/^@/, ""), city: cell(r, map.city), dept: deptOf(cell(r, map.city), cell(r, map.dept)), items: line,
      total, channel: parseChannel(map.channel != null ? r[map.channel] : "", fileName), seller: cell(r, map.seller), _lineTotal: (price ?? 0) * (qty || 1),
    };
    if (map.status != null) sale.status = parseStatus(r[map.status]);
    if (map.channel != null) sale.origin = parseOrigin(r[map.channel]);
    if (unitCost != null) sale.cost = Math.round(unitCost * (costQty ?? (map.costQty == null ? qty || 1 : 1)) * 100) / 100;
    if (map.qty != null) sale.qty = qty;
    if (product) sale.product = product;
    if (design) sale.design = design;
    if (map.payment != null && cell(r, map.payment)) sale.payment = cell(r, map.payment);
    if (map.promo != null && cell(r, map.promo)) sale.promo = cell(r, map.promo);
    if (map.dni != null) sale.dni = cleanDni(r[map.dni]);
    if (map.gender != null) sale.gender = cell(r, map.gender);
    if (map.age != null) sale.age = cleanNum(cell(r, map.age));
    if (map.address != null) sale.address = cell(r, map.address);
    if (where) sale.delivery = where;
    if (kindRaw) sale.kind = /empresa|negocio|business|company|tienda/.test(kindRaw) ? "business" : "person";
    // Read checks: shown before saving so the file can be fixed.
    const digits = phone.replace(/\D/g, "");
    if (!own) issues.push({ row: rowNo, text: `${name || "Sin nombre"}: sin fecha, ${date ? `se usó la de la fila anterior (${date})` : "quedará con la de hoy"}` });
    else if (date && date > today) issues.push({ row: rowNo, text: `${name}: fecha en el futuro (${date})` });
    if (digits && !(digits.length === 9 && digits.startsWith("9")) && !(digits.length >= 10 && digits.length <= 13)) issues.push({ row: rowNo, text: `${name}: celular raro (${phone})` });
    if (price != null && total != null && qty && Math.abs(price * qty - total) > 1) issues.push({ row: rowNo, text: `${name}: precio ${price} × ${qty} no da el total ${total}` });
    if (map.cost != null && unitCost == null && (sale.status ?? "done") === "done") issues.push({ row: rowNo, text: `${name}: venta sin costo (no cuenta en la utilidad)` });
    // Identical lines (two equal towels the same day) stay separate sales: number them.
    // Same identity as the database's duplicate key: phone, else email, else Instagram, else name.
    const k = [digits || sale.email || sale.instagram.toLowerCase() || name.toLowerCase(), date, line.toLowerCase(), total].join("|");
    const n = (seen.get(k) ?? 0) + 1;
    seen.set(k, n);
    if (n > 1) sale.nth = n;
    sales.push(sale);
    if (ref) byRef.set(ref, sale);
  });
  return {
    sales: sales.map(({ _lineTotal, ...s }) => ({ ...s, total: s.total ?? (_lineTotal > 0 ? Math.round(_lineTotal * 100) / 100 : null) }))
      .filter((s) => s.items || s.total != null),
    mapping: map,
    missing,
    issues,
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
    total: parseMoney(o.total_price ?? o.total ?? null), channel: "web", seller: "", origin: "Tienda web",
    // One product: the database takes it out of stock (matched by SKU or name). Orders with several products are saved without touching stock.
    ...(lines.length === 1 ? { sku: String(lines[0].sku ?? "") || undefined, product: String(lines[0].title ?? lines[0].name ?? ""), qty: Number(lines[0].quantity ?? 1) } : {}),
  };
}
