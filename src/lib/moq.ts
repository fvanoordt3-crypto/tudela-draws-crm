// Minimum order checks on sales orders (joe, 14 Dec 2026). Pure code: tested in __tests__/moq.test.ts.
//
// The rules:
// - Every item has a minimum order quantity (MOQ) in cases (admin setting, default 30).
// - Bulk items can be ordered from 1 case (admin setting), but:
//   - Delivered: the bulk items together must fill at least one pallet. A mixed pallet counts
//     (each item's cases are a share of that item's own pallet).
//   - Customer pickup: no pallet needed, only the bulk minimum per item.
// These are warnings only: the rep can still send the order, and customer service sees the same
// warnings on the email and on the Excel sales order.

import { nf } from "@/lib/intl-cache";
export type Fulfillment = "delivery" | "pickup";

export interface OrderRules {
  /** minimum cases per item (not bulk) */
  moq: number;
  /** minimum cases per bulk item */
  bulkMin: number;
}
export const DEFAULT_RULES: OrderRules = { moq: 30, bulkMin: 1 };

/** The rules saved on the Team page (a small JSON in app_settings), with the defaults for anything missing. */
export function parseRules(v: string | null | undefined): OrderRules {
  let o: Record<string, unknown> = {};
  try { o = v ? (JSON.parse(v) as Record<string, unknown>) : {}; } catch { o = {}; }
  const whole = (x: unknown, d: number) => (typeof x === "number" && Number.isInteger(x) && x >= 1 && x <= 10000 ? x : d);
  return { moq: whole(o.moq, DEFAULT_RULES.moq), bulkMin: whole(o.bulkMin, DEFAULT_RULES.bulkMin) };
}

/** Delivered or pickup, read from the account's price list (FOB = they pick up); delivered when it says nothing. */
export function defaultFulfillment(priceList: string | null | undefined): Fulfillment {
  const p = (priceList ?? "").toUpperCase();
  return /\bFOB\b/.test(p) && !/\bDEL(IVERED)?\b/.test(p) ? "pickup" : "delivery";
}
export const FULFILLMENT_LABEL: Record<Fulfillment, { en: string; it: string }> = {
  delivery: { en: "Delivered", it: "Entrega" },
  pickup: { en: "Customer pickup", it: "Recojo del cliente" },
};

export interface MoqLine { description: string; sku?: string | null; qty: number; bulk: boolean; per_pallet?: number | null }
export interface MoqWarning { en: string; it: string; sku?: string | null }

const n1 = (x: number) => nf("en-US", { maximumFractionDigits: 1 }).format(x);

/** Everything under the minimum on an order, in plain words (both languages). Empty when all is fine. */
export function moqWarnings(lines: MoqLine[], fulfillment: Fulfillment, rules: OrderRules = DEFAULT_RULES): MoqWarning[] {
  const out: MoqWarning[] = [];
  const real = lines.filter((l) => Number.isFinite(l.qty) && l.qty > 0);
  for (const l of real) {
    const min = l.bulk ? rules.bulkMin : rules.moq;
    if (l.qty < min) {
      out.push({
        sku: l.sku ?? null,
        en: `${l.description}: ${l.qty} case${l.qty === 1 ? "" : "s"}, under the minimum of ${min}${l.bulk ? " for bulk" : ""}.`,
        it: `${l.description}: ${l.qty} unidades, bajo el mínimo de ${min}${l.bulk ? " por mayor" : ""}.`,
      });
    }
  }
  const bulk = real.filter((l) => l.bulk);
  if (fulfillment === "delivery" && bulk.length) {
    const known = bulk.filter((l) => l.per_pallet && l.per_pallet > 0);
    const unknown = bulk.filter((l) => !(l.per_pallet && l.per_pallet > 0));
    const share = known.reduce((a, l) => a + l.qty / (l.per_pallet as number), 0);
    if (!unknown.length && share < 0.999) {
      const pct = Math.round(share * 100);
      const one = known.length === 1 ? known[0] : null;
      out.push({
        en: one
          ? `Bulk delivered needs a full pallet: ${one.description} is ${one.qty} of ${one.per_pallet} cases (${pct}% of a pallet). Fill the pallet (other bulk items can be mixed in) or make it a customer pickup.`
          : `Bulk delivered needs a full pallet (mixed is fine): the bulk items fill ${pct}% of a pallet. Add bulk cases or make it a customer pickup.`,
        it: one
          ? `El pedido por mayor con delivery requiere caja completa: ${one.description} es ${one.qty} de ${one.per_pallet} unidades (${pct}% de una caja). Completa la caja (puede ser mixta) o que el cliente recoja.`
          : `El pedido por mayor con delivery requiere caja completa (puede ser mixta): los artículos llenan el ${pct}% de una caja. Agrega unidades o que el cliente recoja.`,
      });
    } else if (unknown.length && share < 0.999) {
      out.push({
        en: `Bulk delivered needs a full pallet (mixed is fine). The pallet size of ${unknown.map((l) => l.description).join(", ")} isn't in the catalog, so customer service must check it${known.length ? ` (the other bulk items fill ${n1(share * 100)}% of a pallet)` : ""}.`,
        it: `El pedido por mayor con delivery requiere caja completa (puede ser mixta). La caja de ${unknown.map((l) => l.description).join(", ")} no está en el catálogo: lo revisa el equipo de pedidos${known.length ? ` (los otros artículos llenan el ${n1(share * 100)}% de una caja)` : ""}.`,
      });
    }
  }
  return out;
}
