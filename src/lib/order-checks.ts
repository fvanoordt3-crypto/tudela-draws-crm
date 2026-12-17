// Checks a rep sees before sending a sales order to customer service (14 Dec 2026).
// They are the same rules the order desk uses to send an order to a person instead of entering
// it, so a rep can fix the order (or warn the customer) before customer service has to ask.
// Warnings never block: the rep ticks "Checked, send anyway" and the warnings travel with the
// order (email body and the Excel notes), so customer service sees them too.
// Pure code (no database, no network): tested in __tests__/order-checks.test.ts.

import active from "./cs-active-items.json";
import type { CleanOrder, OrderRow } from "./orders";

export type CheckKind = "lead_time" | "minimum" | "qty_high" | "value_high" | "new_item" | "not_active" | "no_code" | "no_po" | "no_date";

export interface OrderWarning {
  kind: CheckKind;
  en: string;
  it: string;
  /** the order line (1-based) the warning is about, when it is about one line */
  line?: number;
}

/** Order desk rules (backend src/lib/engine.js and src/lib/gates.js), kept the same here. */
export const MOQ_CASES = 20; // pre-sliced items: 20-case minimum per line (Davide)
export const DEL_TRANSIT_DAYS = 3; // delivered orders: about 3 days on the truck
export const MAX_QTY_FACTOR = 3; // a line over 3x the most this account ever ordered of it
export const MAX_VALUE_FACTOR = 2; // an order over 2x the account's usual order value

const ACTIVE = new Set<string>((active as { codes: string[] }).codes);
const DAY = 86_400_000;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const t = (iso: string) => Date.parse(`${iso}T12:00:00Z`);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const us = (d: string) => `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}`;

/** Pre-sliced items (e.g. PRS034, SNS027) are made to order; bulk items ship from stock. */
export const isSliced = (sku: string | null | undefined) => /^[A-Z]{2}[SD]\d{3}$/.test(String(sku ?? "").trim().toUpperCase());

/** Production is planned on the Friday after the order (the next one if it is a Friday), and ships 10 days later. */
export function earliestShip(orderDate: string): string {
  const ms = t(orderDate);
  const dow = new Date(ms).getUTCDay();
  let add = (5 - dow + 7) % 7;
  if (add === 0) add = 7;
  return iso(ms + (add + 10) * DAY);
}

/** Delivered (DEL) or picked up (FOB), from the account's price list; null when it doesn't say. */
export function method(priceList: string | null | undefined): "DEL" | "FOB" | null {
  const p = (priceList ?? "").toUpperCase();
  if (/\bDEL(IVERED)?\b/.test(p)) return "DEL";
  if (/\bFOB\b/.test(p)) return "FOB";
  return null;
}

export interface CheckContext {
  today: string; // yyyy-mm-dd
  priceList: string | null;
  customerCode: string | null;
  /** the account's past orders and invoices (any source), for "usual" quantities and value */
  history: OrderRow[];
}

const key = (sku: string | null, desc: string) => sku?.trim().toUpperCase() || desc.trim().toLowerCase();
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

export function orderChecks(o: CleanOrder, ctx: CheckContext): OrderWarning[] {
  const out: OrderWarning[] = [];
  const past = ctx.history.filter((h) => h.kind !== "year_total" && h.status !== "cancelled" && h.status !== "draft");

  if (!ctx.customerCode) out.push({ kind: "no_code", en: "This account has no customer code yet, so customer service must find the account in Infinity. Add the code on the company page if you know it.", it: "Este cliente aún no tiene código: el equipo de pedidos tendrá que buscarlo. Agrégalo en la página de la empresa si lo sabes." });
  if (!o.po_number) out.push({ kind: "no_po", en: "No customer PO number. Customer service files every order by PO: ask the buyer for one, or write \"verbal\" and who ordered.", it: "Falta el número de orden de compra del cliente. Pídelo al comprador, o escribe \"verbal\" y quién pidió." });

  const sliced = o.lines.map((l, i) => ({ l, n: i + 1 })).filter((x) => isSliced(x.l.sku));
  const m = method(ctx.priceList);
  if (!o.delivery_date) out.push({ kind: "no_date", en: "No required-by date. Customer service will plan the earliest possible date; add one if the customer needs a specific day.", it: "Sin fecha solicitada. El equipo usará la primera fecha posible; agrégala si el cliente necesita un día preciso." });
  else if (ISO.test(o.delivery_date) && sliced.length) {
    const ship = earliestShip(ctx.today);
    const earliest = m === "DEL" ? iso(t(ship) + DEL_TRANSIT_DAYS * DAY) : ship;
    if (o.delivery_date < earliest) {
      const what = m === "DEL" ? "delivery" : m === "FOB" ? "pick-up" : "ship";
      out.push({ kind: "lead_time", en: `Required by ${us(o.delivery_date)} is inside the lead time for pre-sliced items: ordered today, the earliest ${what} is ${us(earliest)}. Agree the date with the customer or check with customer service.`, it: `El ${us(o.delivery_date)} está dentro del tiempo de producción: pidiendo hoy, la primera fecha posible es el ${us(earliest)}. Acuerda la fecha con el cliente o pregunta al equipo de pedidos.` });
    }
  }
  for (const { l, n } of sliced) {
    if (l.qty > 0 && l.qty < MOQ_CASES) out.push({ kind: "minimum", line: n, en: `Line ${n} ${l.sku}: ${l.qty} cases is under the ${MOQ_CASES}-case minimum for pre-sliced items.`, it: `Línea ${n} ${l.sku}: ${l.qty} unidades están bajo el mínimo de ${MOQ_CASES}.` });
  }

  // What this account usually buys: most cases per item, and order values.
  const most = new Map<string, number>();
  const bought = new Set<string>();
  for (const h of past) for (const l of h.lines) {
    const k = key(l.sku, l.description);
    bought.add(k);
    if (l.unit === "case" || l.unit == null) most.set(k, Math.max(most.get(k) ?? 0, Number(l.qty) || 0));
  }
  o.lines.forEach((l, i) => {
    const n = i + 1;
    const k = key(l.sku, l.description);
    if (l.sku && !ACTIVE.has(l.sku.trim().toUpperCase())) out.push({ kind: "not_active", line: n, en: `Line ${n} ${l.sku}: not on customer service's active item list. Check it is still sold before promising it.`, it: `Línea ${n} ${l.sku}: no está en la lista de artículos activos. Verifica que siga a la venta.` });
    const max = most.get(k) ?? 0;
    if (max > 0 && l.qty > max * MAX_QTY_FACTOR) out.push({ kind: "qty_high", line: n, en: `Line ${n} ${l.sku ?? l.description}: ${l.qty} cases is more than ${MAX_QTY_FACTOR}x the most this account has ordered (${max}). Check the quantity.`, it: `Línea ${n} ${l.sku ?? l.description}: ${l.qty} unidades son más de ${MAX_QTY_FACTOR} veces el máximo pedido por este cliente (${max}). Revisa la cantidad.` });
    else if (past.length >= 5 && !bought.has(k)) out.push({ kind: "new_item", line: n, en: `Line ${n} ${l.sku ?? l.description}: first time this account orders it. Fine if expected; customer service will check the price and item.`, it: `Línea ${n} ${l.sku ?? l.description}: primera vez que este cliente lo pide. Está bien si es lo previsto; el equipo revisará precio y artículo.` });
  });
  const values = past.map((h) => Number(h.total)).filter((v) => v > 0);
  if (o.total != null && values.length >= 5) {
    const med = median(values);
    if (o.total > med * MAX_VALUE_FACTOR) out.push({ kind: "value_high", en: `This order ($${Math.round(o.total).toLocaleString("en-US")}) is over ${MAX_VALUE_FACTOR}x this account's usual order ($${Math.round(med).toLocaleString("en-US")}). Check the quantities.`, it: `Este pedido (S/${Math.round(o.total).toLocaleString("es-PE")}) es más de ${MAX_VALUE_FACTOR} veces el pedido habitual (S/${Math.round(med).toLocaleString("es-PE")}). Revisa las cantidades.` });
  }
  return out;
}

/** The lines added to the order notes so customer service sees what the rep was warned about. */
export function warningNote(ws: OrderWarning[]): string | null {
  if (!ws.length) return null;
  return ["Account Executive checked these warnings before sending:", ...ws.map((w) => `- ${w.en}`)].join("\n");
}
