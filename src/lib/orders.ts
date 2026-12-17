// What each account has bought, and the order form reps send to customer service.
// Pure code (no database, no network): tested in __tests__/orders.test.ts.

import { nf } from "@/lib/intl-cache";
import { moqWarnings, FULFILLMENT_LABEL, type Fulfillment, type MoqWarning, type OrderRules } from "./moq";
//
// Orders are never a rep metric: customer service takes them, the rep only passes them on
// (Renee, 11 Dec 2026). Nothing here feeds the dashboards or rep reports.

export type OrderKind = "order" | "invoice" | "year_total";

export interface OrderLine {
  product_id?: string | null;
  sku: string | null;
  description: string;
  /** case pack, e.g. "10/3oz" */
  pack?: string | null;
  qty: number;
  unit: string | null;
  unit_price: number | null;
  amount: number | null;
  lbs?: number | null;
  /** Regular list price or Promotion (orders from the CRM since 14 Dec 2026) */
  price_type?: "regular" | "promo" | null;
  /** what unit_price is per: "case" (pre-sliced) or "lb" (bulk and catch weight) */
  price_unit?: string | null;
}

export interface OrderRow {
  id: string;
  kind: OrderKind;
  order_date: string; // yyyy-mm-dd
  reference: string | null;
  po_number: string | null;
  ship_to: string | null;
  bill_to?: string | null;
  payment_terms?: string | null;
  deal_id?: string | null;
  delivery_date: string | null;
  status: string;
  notes: string | null;
  total: number | null;
  sent_to: string | null;
  source: string | null;
  created_by?: string | null;
  created_by_name?: string | null;
  contact_id?: string | null;
  /** why customer service can't enter it yet (status "held"); see order-holds.ts */
  hold?: import("./order-holds").OrderHold | null;
  /** the order desk's check (backend): null = not checked yet, "ready" = all checks passed, "to_cs" = CS checks it first, "held" = rep asks the customer */
  desk_status?: "ready" | "to_cs" | "held" | null;
  desk?: { reasons?: string[]; headline?: string | null; checked_at?: string | null } | null;
  lines: OrderLine[];
}

/** One line per item the account buys: when they last ordered it, how much, and the 2025 total if we have it. */
export interface ItemHistory {
  key: string;
  sku: string | null;
  description: string;
  lastDate: string | null;
  lastQty: number | null;
  lastUnit: string | null;
  lastPrice: number | null;
  /** the last line's amount, pounds and what its price was per (to compare with today's list price) */
  lastAmount?: number | null;
  lastLbs?: number | null;
  lastPriceUnit?: string | null;
  times: number;
  yearLbs: number | null;
  yearLabel: string | null;
}

const itemKey = (l: Pick<OrderLine, "sku" | "description">) => (l.sku?.trim().toUpperCase() || l.description.trim().toLowerCase());

export function itemHistory(orders: OrderRow[]): ItemHistory[] {
  const map = new Map<string, ItemHistory>();
  const dated = orders.filter((o) => o.kind !== "year_total" && o.status !== "cancelled" && o.status !== "draft").sort((a, b) => a.order_date.localeCompare(b.order_date));
  for (const o of dated) {
    for (const l of o.lines) {
      const k = itemKey(l);
      const h = map.get(k) ?? { key: k, sku: l.sku, description: l.description, lastDate: null, lastQty: null, lastUnit: null, lastPrice: null, times: 0, yearLbs: null, yearLabel: null };
      h.times++;
      h.lastDate = o.order_date; h.lastQty = l.qty; h.lastUnit = l.unit; h.lastPrice = l.unit_price ?? h.lastPrice;
      h.lastAmount = l.amount ?? null; h.lastLbs = l.lbs ?? null; h.lastPriceUnit = l.price_unit ?? null;
      h.description = l.description || h.description;
      map.set(k, h);
    }
  }
  // Year totals (e.g. the 2025 sales file): the newest year wins.
  for (const o of orders.filter((x) => x.kind === "year_total").sort((a, b) => a.order_date.localeCompare(b.order_date))) {
    for (const l of o.lines) {
      const k = itemKey(l);
      const h = map.get(k) ?? { key: k, sku: l.sku, description: l.description, lastDate: null, lastQty: null, lastUnit: null, lastPrice: null, times: 0, yearLbs: null, yearLabel: null };
      const label = o.order_date.slice(0, 4);
      h.yearLbs = (h.yearLabel === label ? h.yearLbs ?? 0 : 0) + (l.lbs ?? (l.unit === "lb" ? l.qty : 0));
      h.yearLabel = label;
      map.set(k, h);
    }
  }
  return [...map.values()].sort((a, b) => (b.lastDate ?? "").localeCompare(a.lastDate ?? "") || (b.yearLbs ?? 0) - (a.yearLbs ?? 0) || a.description.localeCompare(b.description));
}

/**
 * What they paid last time vs today's list price for their price column (demo 17 Dec: "you cannot see
 * the previous price you charged compared with today's"). Like for like only, never guessed:
 * - list price per lb: paid = invoice amount / pounds on that line (or the line's own $/lb);
 * - list price per case: paid = the line's case price.
 * Anything else (per box, no pounds on the invoice, no list price) -> null, nothing shown.
 */
export interface PriceCompare { paid: number; today: number; unit: "lb" | "case"; changePct: number }

export function comparePrice(h: Pick<ItemHistory, "lastPrice" | "lastAmount" | "lastLbs" | "lastUnit" | "lastPriceUnit">, today: number | null, todayUnit: string | null): PriceCompare | null {
  if (today == null || !(today > 0) || (todayUnit !== "lb" && todayUnit !== "case")) return null;
  let paid: number | null = null;
  if (todayUnit === "lb") {
    if (h.lastPriceUnit === "lb" || h.lastUnit === "lb") paid = h.lastPrice;
    else if (h.lastAmount != null && h.lastLbs != null && h.lastLbs > 0) paid = h.lastAmount / h.lastLbs;
  } else if (h.lastPriceUnit === "case" || (!h.lastPriceUnit && (h.lastUnit === "case" || h.lastUnit === "cs"))) paid = h.lastPrice;
  if (paid == null || !(paid > 0)) return null;
  paid = Math.round(paid * 100) / 100;
  return { paid, today, unit: todayUnit, changePct: Math.round(((today - paid) / paid) * 1000) / 10 };
}

// ---------- New order form ----------

export interface DraftLine {
  product_id: string | null; sku: string | null; description: string; pack?: string | null; qty: string | number;
  /** always "case": reps order in cases only (Renee, 14 Dec 2026); kept for old callers */
  unit?: string;
  unit_price: string | number | null;
  /** Regular list price or Promotion; the server re-reads the price from the catalog */
  price_type?: "regular" | "promo";
  /** what the price is per: "case" or "lb" (bulk and catch-weight items are priced per lb) */
  price_unit?: string | null;
  /** net pounds in one case, and cases on a pallet (from the catalog), for the order's total weight */
  case_lb?: number | null; per_pallet?: number | null;
  /** a bulk item (catalog format): minimum 1 case, but delivered bulk needs a full pallet (lib/moq.ts) */
  bulk?: boolean;
}

/** A US postal address as reps type it on the order. */
export interface Addr { name?: string; street: string; city: string; state: string; zip: string }
export const US_STATE = /^[A-Z]{2}$/;
export const US_ZIP = /^\d{5}(-\d{4})?$/;
const str = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
/**
 * Any stored or half-filled address (old draft, null columns, missing ZIP) as a complete Addr with
 * every part a string, so no screen ever trips over a missing piece (crash of 14 Dec 2026).
 */
export function toAddr(a: unknown): Addr {
  const o = (a && typeof a === "object" ? a : {}) as Record<string, unknown>;
  const out: Addr = { street: str(o.street), city: str(o.city), state: str(o.state), zip: str(o.zip) };
  if (o.name != null) out.name = str(o.name);
  return out;
}
/** "1 Main St, Vineland, NJ 08360" (the name, when given, goes first). */
export function formatAddress(addr: Addr | null | undefined): string {
  const a = toAddr(addr);
  const cityLine = [a.city.trim(), [a.state.trim().toUpperCase(), a.zip.trim()].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  return [a.name?.trim(), a.street.trim(), cityLine].filter(Boolean).join(", ");
}
/** What is missing or wrong in an address, in plain words; empty when it is complete. */
export function addressProblems(a: Addr | null | undefined, what: { en: string; it: string }): { en: string; it: string }[] {
  const miss: { en: string; it: string }[] = [];
  if (!a) return [{ en: `Add the ${what.en} address.`, it: `Agrega la dirección de ${what.it}.` }];
  a = toAddr(a);
  const need: [string, string, string][] = [];
  if (!a.street.trim()) need.push(["street", "calle", ""]);
  if (!a.city.trim()) need.push(["city", "ciudad", ""]);
  if (!US_STATE.test(a.state.trim().toUpperCase())) need.push(["department (2 letters, e.g. LI)", "departamento (2 letras, ej. LI)", ""]);
  if (!US_ZIP.test(a.zip.trim())) need.push(["ZIP code (5 digits)", "código postal (5 dígitos)", ""]);
  if (need.length) miss.push({ en: `${what.en ? `${what.en[0].toUpperCase()}${what.en.slice(1)} address` : "Address"}: add the ${need.map((n) => n[0]).join(", ")}.`, it: `Dirección${what.it ? ` de ${what.it}` : ""}: agrega ${need.map((n) => n[1]).join(", ")}.` });
  return miss;
}

/** Pounds on one order line, when the catalog knows the case weight. */
export function lineLbs(l: { qty: number; unit: string | null; case_lb?: number | null; per_pallet?: number | null }): number | null {
  if (l.unit === "lb") return l.qty;
  if (l.unit === "case" && l.case_lb) return Math.round(l.qty * l.case_lb * 100) / 100;
  if (l.unit === "pallet" && l.case_lb && l.per_pallet) return Math.round(l.qty * l.per_pallet * l.case_lb * 100) / 100;
  return null;
}
export interface DraftOrder {
  company_id: string;
  contact_id?: string | null;
  deal_id?: string | null;
  po_number?: string;
  delivery_date?: string;
  ship_to?: string;
  bill_to?: string;
  /** typed address (the form): when given it must be complete, and bill_to / ship_to are built from it */
  bill_address?: Addr;
  /** ship somewhere else; leave out (or null) to ship to the bill-to address */
  ship_address?: Addr | null;
  payment_terms?: string;
  notes?: string;
  /** delivered by us or picked up by the customer (decides the bulk pallet rule) */
  fulfillment?: Fulfillment | null;
  lines: DraftLine[];
}
export interface CleanOrder {
  company_id: string;
  contact_id: string | null;
  deal_id: string | null;
  po_number: string | null;
  delivery_date: string | null;
  ship_to: string | null;
  bill_to: string | null;
  payment_terms: string | null;
  notes: string | null;
  lines: OrderLine[];
  total: number | null;
  /** cases on the order (pallets counted as cases when the catalog knows how many) */
  total_cases: number;
  /** net weight, when every line's weight is known; null otherwise */
  total_lbs: number | null;
  /** pounds known on some lines only */
  lbs_partial: boolean;
  /** some lines are priced per lb: their total is an estimate from the case weight, billed on actual weight */
  estimated: boolean;
  /** delivered or customer pickup; null on old orders (the price list says it then) */
  fulfillment?: Fulfillment | null;
  /** under the minimum order (MOQ / bulk pallet): warnings only, the order still goes (lib/moq.ts) */
  warnings?: MoqWarning[];
}

export const ORDER_UNITS = ["case", "lb", "unit", "pallet"] as const;
/** Usual US food-trade payment terms; "" = the account's usual terms. */
export const PAYMENT_TERMS = ["", "Net 15", "Net 30", "Net 45", "Net 60", "COD", "Prepaid"] as const;
export const UNIT_LABEL: Record<string, { en: string; it: string }> = {
  case: { en: "cases", it: "unidades" }, lb: { en: "lb", it: "kg" }, unit: { en: "units", it: "piezas" }, pallet: { en: "pallets", it: "pallet" },
  box: { en: "boxes", it: "cajas" },
};

const num = (v: unknown): number | null => {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(/[$,\s]/g, ""));
  return Number.isFinite(n) ? n : null;
};
const round2 = (n: number) => Math.round(n * 100) / 100;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Checks an order before it goes to customer service. Returns the problems in plain words
 * (both languages) or the clean order. today = yyyy-mm-dd in the rep's time zone.
 */
export function validateOrder(d: DraftOrder, today: string, rules?: OrderRules): { ok: true; order: CleanOrder } | { ok: false; problems: { en: string; it: string }[] } {
  const problems: { en: string; it: string }[] = [];
  if (!d.company_id) problems.push({ en: "Pick the account.", it: "Elige el cliente." });
  const lines: OrderLine[] = [];
  const moqLines: { description: string; sku: string | null; qty: number; bulk: boolean; per_pallet: number | null }[] = [];
  let cases = 0;
  const seen = new Set<string>();
  d.lines.forEach((l, i) => {
    const n = i + 1;
    const desc = (l.description ?? "").trim();
    const qty = num(l.qty);
    if (!desc && qty == null) return; // empty row
    if (!desc) { problems.push({ en: `Line ${n}: pick a product.`, it: `Línea ${n}: elige un producto.` }); return; }
    if (qty == null || qty <= 0) { problems.push({ en: `Line ${n} (${desc}): enter a quantity above 0.`, it: `Línea ${n} (${desc}): ingresa una cantidad mayor a 0.` }); return; }
    if (qty > 100000) { problems.push({ en: `Line ${n} (${desc}): ${qty} looks too high. Check the quantity.`, it: `Línea ${n} (${desc}): ${qty} parece demasiado. Revisa la cantidad.` }); return; }
    if (!Number.isInteger(qty)) { problems.push({ en: `Line ${n} (${desc}): whole cases only.`, it: `Línea ${n} (${desc}): solo unidades enteras.` }); return; }
    const price = num(l.unit_price);
    if (price != null && price < 0) { problems.push({ en: `Line ${n} (${desc}): the price can't be negative.`, it: `Línea ${n} (${desc}): el precio no puede ser negativo.` }); return; }
    const key = (l.sku ?? desc).toUpperCase();
    if (seen.has(key)) { problems.push({ en: `${desc} is on the order twice. Put it on one line.`, it: `${desc} está dos veces en el pedido. Ponlo en una sola línea.` }); return; }
    seen.add(key);
    // Cases only (Renee, 14 Dec 2026). A per-lb price is turned into a case total with the case weight.
    const unit = "case";
    const perLb = l.price_unit === "lb";
    const lbs = lineLbs({ qty, unit, case_lb: l.case_lb, per_pallet: l.per_pallet });
    const amount = price == null ? null : perLb ? (lbs != null ? round2(price * lbs) : null) : round2(price * qty);
    lines.push({ product_id: l.product_id || null, sku: l.sku?.trim() || null, description: desc.slice(0, 200), pack: l.pack?.trim() || null, qty, unit, unit_price: price, amount, lbs, price_type: l.price_type === "promo" ? "promo" : "regular", price_unit: perLb ? "lb" : "case" });
    moqLines.push({ description: desc, sku: l.sku?.trim() || null, qty, bulk: !!l.bulk, per_pallet: l.per_pallet ?? null });
    cases += qty;
  });
  if (!lines.length && !problems.length) problems.push({ en: "Add at least one product.", it: "Agrega al menos un producto." });
  if (d.delivery_date) {
    if (!ISO.test(d.delivery_date)) problems.push({ en: "The delivery date isn't a date.", it: "La fecha de entrega no es válida." });
    else if (d.delivery_date < today) problems.push({ en: "The delivery date is in the past.", it: "La fecha de entrega ya pasó." });
    else if (Date.parse(`${d.delivery_date}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`) > 180 * 86400000) problems.push({ en: "The delivery date is more than 6 months away. Check the year.", it: "La fecha de entrega es en más de 6 meses. Revisa el año." });
  }
  let billTo = d.bill_to?.trim() || null;
  let shipTo = d.ship_to?.trim() || null;
  if (d.bill_address) {
    const bp = addressProblems(d.bill_address, { en: "bill-to", it: "facturación" });
    problems.push(...bp);
    if (!bp.length) billTo = formatAddress(d.bill_address);
    if (d.ship_address) {
      const sp = addressProblems(d.ship_address, { en: "ship-to", it: "envío" });
      problems.push(...sp);
      if (!sp.length) shipTo = formatAddress(d.ship_address);
    } else shipTo = billTo;
  }
  if (problems.length) return { ok: false, problems };
  const priced = lines.filter((l) => l.amount != null);
  return {
    ok: true,
    order: {
      company_id: d.company_id,
      contact_id: d.contact_id || null,
      deal_id: d.deal_id || null,
      po_number: d.po_number?.trim().slice(0, 60) || null,
      delivery_date: d.delivery_date || null,
      ship_to: shipTo?.slice(0, 300) || null,
      bill_to: billTo?.slice(0, 300) || null,
      payment_terms: d.payment_terms?.trim().slice(0, 60) || null,
      notes: d.notes?.trim().slice(0, 2000) || null,
      lines,
      total: priced.length ? round2(priced.reduce((a, l) => a + (l.amount ?? 0), 0)) : null,
      total_cases: cases,
      total_lbs: lines.every((l) => l.lbs != null) ? round2(lines.reduce((a, l) => a + (l.lbs ?? 0), 0)) : null,
      lbs_partial: lines.some((l) => l.lbs != null) && lines.some((l) => l.lbs == null),
      estimated: lines.some((l) => l.price_unit === "lb" && l.amount != null),
      fulfillment: d.fulfillment ?? null,
      warnings: moqWarnings(moqLines, d.fulfillment ?? "delivery", rules),
    },
  };
}

/** "Vendor delivery" / "Customer pickup": what the rep chose on the order, else read from the price list. */
export function shippingText(o: Pick<CleanOrder, "fulfillment">, priceList: string | null | undefined): string | null {
  if (o.fulfillment === "pickup") return "Customer pickup (FOB)";
  if (o.fulfillment === "delivery") return "Vendor delivery (DEL)";
  return shippingMethod(priceList);
}
export { FULFILLMENT_LABEL };

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const money = (n: number | null) => (n == null ? "" : `S/ ${nf("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n)}`);

export interface OrderEmailInfo {
  account: string;
  customerCode: string | null;
  priceList: string | null;
  /** the buyer: name, then email and phone when we have them */
  contact: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  rep: string;
  repEmail: string | null;
  date: string;
  /** the CRM order number (SO-yymmdd-XXXX); null in the preview, before it is sent */
  orderNo?: string | null;
}

export const qtyNum = (n: number) => nf("en-US", { maximumFractionDigits: 2 }).format(n);
export const usDate = (iso: string | null) => {
  if (!iso || !ISO.test(iso)) return iso;
  const [y, m, d] = iso.split("-");
  return `${m}/${d}/${y}`;
};

/** CRM order number: SO-yymmdd-XXXX (4 letters/digits from the order's id). */
export function orderNumber(date: string, id: string): string {
  return `SO-${date.replace(/-/g, "").slice(2)}-${id.replace(/[^a-z0-9]/gi, "").slice(0, 4).toUpperCase()}`;
}

/** How the goods move, read from the account's price list: FOB = they pick up, delivered = we deliver (Renee's two choices). */
export function shippingMethod(priceList: string | null | undefined): string | null {
  const p = (priceList ?? "").toUpperCase();
  if (/\bDEL(IVERED)?\b/.test(p)) return "Vendor delivery (DEL)";
  if (/\bFOB\b/.test(p)) return "Customer pickup (FOB)";
  return null;
}

/** "1 Main St, Vineland, NJ 08360" into the street part and the "Vineland, NJ 08360" line. */
export function splitAddress(s: string | null | undefined): { street: string; cityLine: string } {
  const parts = (s ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  if (parts.length >= 3 && /^[A-Za-z]{2}\s+\d{5}(-\d{4})?$/.test(parts[parts.length - 1])) {
    const st = parts.pop()!; const city = parts.pop()!;
    return { street: parts.join(", "), cityLine: `${city}, ${st}` };
  }
  return { street: parts.join(", "), cityLine: "" };
}

/** "$68.40 / case" or "$7.04 / lb". */
export const priceText = (l: Pick<OrderLine, "unit_price" | "price_unit">) => (l.unit_price == null ? "price list" : `${money(l.unit_price)} / ${l.price_unit === "lb" ? "lb" : "case"}`);
export const priceTypeText = (l: Pick<OrderLine, "price_type">) => (l.price_type === "promo" ? "Promotion" : "Regular");

/** File name of the Excel sales order: "SO-261214-AB12 - Rossi Deli.xlsx". */
export function orderFileName(orderNo: string | null, account: string): string {
  const acct = account.replace(/[\\/:*?"<>|\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
  return `${orderNo ?? "Sales order"} - ${acct || "order"}.xlsx`;
}

/**
 * The email customer service receives (Renee, 14 Dec 2026): a short, clean summary of the order
 * in the body (order number, account, addresses, terms, one row per product with item code,
 * cases, price and Regular/Promotion, totals) with the full sales order attached as Excel.
 * In English, because customer service works in English.
 */
export function orderEmail(o: CleanOrder, info: OrderEmailInfo): { subject: string; text: string; html: string } {
  const no = info.orderNo ?? null;
  const acct = info.account + (info.customerCode ? ` (${info.customerCode})` : "");
  const subject = `${o.warnings?.length ? "[BELOW MINIMUM] " : ""}Sales order ${no ? `${no} ` : ""}- ${acct}${o.po_number ? ` - PO ${o.po_number}` : ""} - ${usDate(info.date)}`;
  const buyer = [info.contact, info.contactEmail, info.contactPhone].filter(Boolean).join(" · ") || null;
  const rep = info.rep + (info.repEmail ? ` <${info.repEmail}>` : "");
  const ship = shippingText(o, info.priceList);
  const warn = o.warnings ?? [];
  const head: [string, string | null][] = [
    ["Order number", no ?? "assigned when sent"],
    ["Order date", usDate(info.date)],
    ["Customer", acct],
    ["Bill to", o.bill_to],
    ["Ship to", o.ship_to && o.ship_to !== o.bill_to ? o.ship_to : o.bill_to ? "Same as bill to" : null],
    ["Customer PO", o.po_number],
    ["Payment terms", o.payment_terms ?? "Account's usual terms"],
    ["Price list", info.priceList],
    ["Shipping", ship],
    ["Required by", usDate(o.delivery_date)],
    ["Buyer", buyer],
    ["Account Executive", rep],
  ];
  const weight = o.total_lbs != null ? `${qtyNum(o.total_lbs)} lb` : o.lbs_partial ? `${qtyNum(o.lines.reduce((a, l) => a + (l.lbs ?? 0), 0))} lb + lines without a case weight` : null;
  const promoLines = o.lines.filter((l) => l.price_type === "promo").length;
  const est = o.estimated ? " (estimated: per-lb items are billed on actual weight)" : "";
  const textRows = o.lines.map((l, i) => `${i + 1}. ${l.sku ? `${l.sku} - ` : ""}${l.description}${l.pack ? ` (${l.pack})` : ""} | ${qtyNum(l.qty)} cases | ${priceText(l)}${l.price_type === "promo" ? " PROMOTION" : ""}${l.amount != null ? ` = ${money(l.amount)}` : ""}`);
  const text = [
    `SALES ORDER${no ? ` ${no}` : ""} - Tudela Draws`,
    "The full sales order is attached as an Excel file.",
    "",
    ...(warn.length ? ["BELOW MINIMUM ORDER (sent anyway by the Account Executive, please review):", ...warn.map((w) => `- ${w.en}`), ""] : []),
    ...head.filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`),
    "",
    ...textRows,
    "",
    o.total_cases ? `Total cases: ${qtyNum(o.total_cases)}` : "",
    weight ? `Total weight: ${weight}` : "",
    o.total != null ? `Total: ${money(o.total)}${est}${o.lines.some((l) => l.unit_price == null) ? " (some lines at price-list price)" : ""}` : "Prices: per the customer's price list",
    promoLines ? `Promotion price on ${promoLines} line${promoLines > 1 ? "s" : ""}.` : "",
    o.notes ? `\nNotes: ${o.notes}` : "",
    "",
    `Customer service: please confirm this order and the delivery date to ${info.rep}${info.repEmail ? ` (${info.repEmail})` : ""} by replying to this email.`,
  ].join("\n").replace(/\n{3,}/g, "\n\n");

  const td = "padding:6px 8px;border:1px solid #d6d3d1;font-size:12px;vertical-align:top;";
  const th = `${td}background:#f5f5f4;font-weight:bold;text-align:left;`;
  const box = (title: string, body: string | null) => `<td style="width:50%;padding:0 6px 0 0;vertical-align:top;"><div style="border:1px solid #d6d3d1;padding:8px 10px;min-height:54px;"><div style="font-size:10px;letter-spacing:.06em;color:#78716c;text-transform:uppercase;margin-bottom:4px;">${title}</div><div style="font-size:13px;font-weight:bold;">${esc(info.account)}</div><div style="font-size:12px;">${body ? esc(body) : '<span style="color:#b91c1c;">missing</span>'}</div></div></td>`;
  const facts = head.filter(([k, v]) => v && !["Order number", "Order date", "Customer", "Bill to", "Ship to"].includes(k));
  const tag = '<span style="display:inline-block;margin-left:4px;padding:0 5px;border-radius:3px;background:#fef3c7;color:#92400e;font-size:10px;font-weight:bold;">PROMO</span>';
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(subject)}</title><style>@page{size:letter;margin:14mm}@media print{body{margin:0}}</style></head><body style="font-family:Arial,Helvetica,sans-serif;color:#1c1917;margin:16px;">
<div style="max-width:760px;">
<table style="width:100%;border-collapse:collapse;margin-bottom:14px;"><tr>
<td style="vertical-align:top;"><div style="font-size:20px;font-weight:bold;color:#095a61;letter-spacing:.02em;">Tudela Draws</div><div style="font-size:11px;color:#78716c;">Sales order from Tudela Draws CRM · Excel file attached</div></td>
<td style="vertical-align:top;text-align:right;"><div style="font-size:20px;font-weight:bold;">SALES ORDER</div><div style="font-size:12px;">No. <b>${esc(no ?? "assigned when sent")}</b></div><div style="font-size:12px;">Date: <b>${esc(usDate(info.date) ?? "")}</b></div>${info.customerCode ? `<div style="font-size:12px;">Customer code: <b>${esc(info.customerCode)}</b></div>` : ""}</td>
</tr></table>
${warn.length ? `<div style="border:2px solid #d97706;background:#fffbeb;padding:8px 10px;margin-bottom:12px;"><div style="font-size:12px;font-weight:bold;color:#92400e;margin-bottom:4px;">&#9888; BELOW MINIMUM ORDER: sent anyway by the Account Executive, please review</div><ul style="margin:0;padding-left:18px;font-size:12px;color:#78350f;">${warn.map((w) => `<li>${esc(w.en)}</li>`).join("")}</ul></div>` : ""}
<table style="width:100%;border-collapse:collapse;margin-bottom:12px;"><tr>${box("Bill to", o.bill_to)}${box("Ship to", o.ship_to)}</tr></table>
<table style="width:100%;border-collapse:collapse;margin-bottom:12px;">${facts.map(([k, v]) => `<tr><td style="${td}width:150px;color:#78716c;">${esc(k)}</td><td style="${td}font-weight:bold;">${esc(v!)}</td></tr>`).join("")}</table>
<table style="border-collapse:collapse;width:100%;">
<tr><th style="${th}">#</th><th style="${th}">Item #</th><th style="${th}">Description</th><th style="${th}">Case pack</th><th style="${th}text-align:right;">Cases</th><th style="${th}text-align:right;">Weight</th><th style="${th}text-align:right;">Unit price</th><th style="${th}text-align:right;">Line total</th></tr>
${o.lines.map((l, i) => `<tr><td style="${td}">${i + 1}</td><td style="${td}white-space:nowrap;">${esc(l.sku ?? "")}</td><td style="${td}">${esc(l.description)}</td><td style="${td}">${esc(l.pack ?? "")}</td><td style="${td}text-align:right;">${qtyNum(l.qty)}</td><td style="${td}text-align:right;white-space:nowrap;">${l.lbs != null ? `${qtyNum(l.lbs)} lb` : ""}</td><td style="${td}text-align:right;white-space:nowrap;">${esc(priceText(l))}${l.price_type === "promo" ? tag : ""}</td><td style="${td}text-align:right;">${money(l.amount)}</td></tr>`).join("\n")}
<tr><td colspan="4" style="${td}text-align:right;font-weight:bold;">Totals</td><td style="${td}text-align:right;font-weight:bold;">${o.total_cases ? qtyNum(o.total_cases) : ""}</td><td style="${td}text-align:right;font-weight:bold;white-space:nowrap;">${o.total_lbs != null ? `${qtyNum(o.total_lbs)} lb` : ""}</td><td style="${td}"></td><td style="${td}text-align:right;font-weight:bold;">${o.total != null ? money(o.total) : ""}</td></tr>
</table>
${o.lbs_partial ? `<p style="font-size:11px;color:#78716c;margin:4px 0 0;">Weight: ${esc(weight ?? "")}.</p>` : ""}
${o.estimated ? `<p style="font-size:11px;color:#78716c;margin:4px 0 0;">Per-lb items: line total estimated from the case weight, billed on actual weight.</p>` : ""}
${o.total != null && o.lines.some((l) => l.unit_price == null) ? `<p style="font-size:11px;color:#78716c;margin:4px 0 0;">Some lines at price-list price.</p>` : ""}
${o.notes ? `<p style="font-size:12px;margin-top:12px;border-left:3px solid #095a61;padding-left:8px;"><b>Notes:</b> ${esc(o.notes).replace(/\n/g, "<br>")}</p>` : ""}
<p style="font-size:12px;margin-top:16px;">Customer service: please confirm this order and the delivery date to ${esc(info.rep)}${info.repEmail ? ` (${esc(info.repEmail)})` : ""} by replying to this email.</p>
</div>
</body></html>`;
  return { subject, text, html };
}

// ---------- Importing order history from Excel/CSV ----------

export interface ImportColumns { code: number; customer: number; shipTo: number; date: number; reference: number; sku: number; description: number; qty: number; unit: number; price: number; amount: number; lbs: number }

const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

/** Finds the columns of a sales report / invoice export (the company's "Sales Report by Item" or any similar sheet). */
export function detectOrderColumns(headers: string[]): ImportColumns {
  const h = headers.map(norm);
  const find = (...tests: RegExp[]) => { for (const t of tests) { const i = h.findIndex((x) => t.test(x)); if (i >= 0) return i; } return -1; };
  return {
    code: find(/^cust(omer)? code$/, /^cust code$/, /customer (no|number|id)/, /^client code$/, /^codice cliente$/),
    customer: find(/^customer$/, /^customer name$/, /^client$/, /^cliente$/, /^account$/, /^company$/),
    shipTo: find(/^name$/, /^ship to$/, /^location$/, /^store$/),
    date: find(/^date$/, /^invoice date$/, /^order date$/, /^data$/, /date/),
    reference: find(/^n prot$/, /^invoice( no| number|#)?$/, /^order( no| number|#)?$/, /^document$/, /^doc( no)?$/, /^numero$/),
    sku: find(/^item code$/, /^item$/, /^sku$/, /^item no$/, /^product code$/, /^codice$/),
    description: find(/^description$/, /^descripcion$/, /^product$/, /^item description$/, /^descrizione$/),
    qty: find(/^qty$/, /^quantity$/, /^quantita$/, /^cases$/),
    unit: find(/^um$/, /^unit$/, /^uom$/, /^um qty$/),
    price: find(/^billed price$/, /^price bx$/, /^unit price$/, /^price$/, /^prezzo$/),
    amount: find(/^net amount$/, /^amount$/, /^total$/, /^row value$/, /^importo$/),
    lbs: find(/^weight$/, /^lbs$/, /^total lbs$/, /^lb$/),
  };
}

export interface ImportedOrder { code: string | null; customer: string; shipTo: string | null; date: string; reference: string | null; lines: OrderLine[] }

const toIso = (v: unknown): string | null => {
  const s = String(v ?? "").trim();
  if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/); // US m/d/y
  if (m) { const y = m[3].length === 2 ? `20${m[3]}` : m[3]; return `${y}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`; }
  if (/^\d{5}$/.test(s)) { const d = new Date(Date.UTC(1899, 11, 30) + Number(s) * 86400000); return d.toISOString().slice(0, 10); } // Excel serial
  return null;
};

/** Groups the rows of a sales report into orders (one per customer + date + invoice number). */
export function parseOrderSheet(headers: string[], rows: unknown[][]): { orders: ImportedOrder[]; skipped: number; columns: ImportColumns } {
  const c = detectOrderColumns(headers);
  const cell = (r: unknown[], i: number) => (i >= 0 ? String(r[i] ?? "").trim() : "");
  const out = new Map<string, ImportedOrder>();
  let skipped = 0;
  for (const r of rows) {
    const customer = cell(r, c.customer) || cell(r, c.shipTo);
    const code = cell(r, c.code).toUpperCase() || null;
    const date = toIso(c.date >= 0 ? r[c.date] : "");
    const description = cell(r, c.description) || cell(r, c.sku);
    const qty = num(c.qty >= 0 ? r[c.qty] : null);
    if ((!customer && !code) || !date || !description || qty == null || qty === 0) { skipped++; continue; }
    const reference = cell(r, c.reference) || null;
    const shipTo = c.shipTo >= 0 && c.shipTo !== c.customer ? cell(r, c.shipTo) || null : null;
    const key = `${code ?? customer.toUpperCase()}|${shipTo ?? ""}|${date}|${reference ?? ""}`;
    const o = out.get(key) ?? { code, customer, shipTo, date, reference, lines: [] };
    const unitRaw = cell(r, c.unit).toLowerCase();
    o.lines.push({
      sku: cell(r, c.sku).replace(/^\./, "") || null,
      description,
      qty,
      unit: unitRaw === "box" || unitRaw === "bx" || unitRaw === "cs" ? "case" : unitRaw || null,
      unit_price: num(c.price >= 0 ? r[c.price] : null),
      amount: num(c.amount >= 0 ? r[c.amount] : null),
      lbs: num(c.lbs >= 0 ? r[c.lbs] : null),
    });
    out.set(key, o);
  }
  return { orders: [...out.values()], skipped, columns: c };
}

export const isEmail = (s: string) => /^[^\s@,;<>]+@[^\s@,;<>]+\.[a-z]{2,}$/i.test(s.trim());

/** Customer service may have more than one address: "a@x.com, b@x.com" (commas, semicolons or spaces).
 *  Returns the tidy list joined with commas, or null when any address is not valid. */
export function emailList(s: string): string | null {
  const list = [...new Set(s.split(/[\s,;]+/).map((e) => e.trim().toLowerCase()).filter(Boolean))];
  if (list.some((e) => !isEmail(e))) return null;
  return list.join(",");
}
