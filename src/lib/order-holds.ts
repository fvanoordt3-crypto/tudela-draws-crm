// Orders customer service can't enter yet (14 Dec 2026). Customer service (or the order desk's
// daily file) puts a sent order "on hold" with its reasons; the rep who sent it gets an alert with
// what is missing and a reply to the customer that is ready to send. Releasing the hold puts the
// order back to "sent". The reasons are the order desk's own categories, in words a rep uses.
// Pure code (no database, no network): tested in __tests__/order-holds.test.ts.

export type HoldReasonId = "item" | "price" | "qty" | "lead_time" | "minimum" | "date" | "account" | "stock" | "other";

export interface HoldReason {
  id: HoldReasonId;
  /** the order line (1-based) it is about, when it is about one line */
  line?: number | null;
  /** extra words from customer service or the desk, e.g. "earliest ship 01/04/2027" or "we have 12 cases" */
  detail?: string | null;
}

export interface OrderHold {
  reasons: HoldReason[];
  note?: string | null;
  by?: string | null;
  at?: string | null; // ISO time
  /** "cs" = put on hold by a person in the CRM; "desk" = loaded from the order desk's file */
  source?: "cs" | "desk";
}

/** What each reason means for the rep, and the question it puts to the customer. Who answers: the customer, or sales (price). */
export const HOLD_REASONS: Record<HoldReasonId, { en: string; it: string; ask: (l: string, d: string) => string; needsSales?: boolean }> = {
  item: { en: "Item not identified", it: "Artículo no identificado", ask: (l, d) => `${l}could you confirm the Tudela Draws item code or the exact product${d}?` },
  price: { en: "Price to confirm", it: "Precio por confirmar", needsSales: true, ask: (l, d) => `${l}could you confirm the price you expect${d}?` },
  qty: { en: "Quantity to confirm", it: "Cantidad por confirmar", ask: (l, d) => `${l}the quantity is more than you usually order${d}. Could you confirm it?` },
  lead_time: { en: "Date inside our lead time", it: "Fecha dentro del tiempo de producción", ask: (l, d) => `${l}the date you asked for is earlier than our production lead time allows${d}. Does a later date work for you?` },
  minimum: { en: "Under the 20-case minimum", it: "Bajo el mínimo de unidades", ask: (l, d) => `${l}pre-sliced items have a 20-case minimum per item${d}. Could you raise the quantity, or should we remove it?` },
  date: { en: "Ship or delivery date missing", it: "Falta la fecha de envío o entrega", ask: (l, d) => `${l}which day would you like the order${d}?` },
  account: { en: "Account, ship-to or terms to confirm", it: "Cliente, dirección o condiciones por confirmar", ask: (l, d) => `${l}could you confirm the ship-to address and account for this order${d}?` },
  stock: { en: "Short on stock", it: "Stock insuficiente", ask: (l, d) => `${l}we are short on this item${d}. Can we ship what we have, or would you like a substitute?` },
  other: { en: "Customer service question", it: "Pregunta del equipo de pedidos", ask: (l, d) => `${l}${d ? d.replace(/^ \(|\)$/g, "") : "customer service has a question on this order"}.` },
};

export const HOLD_IDS = Object.keys(HOLD_REASONS) as HoldReasonId[];

const clean = (s: unknown, max: number) => (typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** Checks a hold before it is saved (from the CRM form or the desk file). Returns null when it holds nothing. */
export function normalizeHold(h: unknown, extra: { by?: string | null; at?: string; source: "cs" | "desk" }): OrderHold | null {
  if (!h || typeof h !== "object") return null;
  const raw = (h as { reasons?: unknown }).reasons;
  const reasons: HoldReason[] = [];
  const seen = new Set<string>();
  for (const r of Array.isArray(raw) ? raw : []) {
    const id = (r as HoldReason)?.id;
    if (!HOLD_IDS.includes(id)) continue;
    const n = Number((r as HoldReason).line);
    const line = Number.isInteger(n) && n > 0 && n < 1000 ? n : null;
    const detail = clean((r as HoldReason).detail, 200) || null;
    const k = `${id}|${line ?? ""}|${detail ?? ""}`;
    if (seen.has(k)) continue;
    seen.add(k);
    reasons.push({ id, line, detail });
  }
  const note = clean((h as OrderHold).note, 500) || null;
  if (!reasons.length && !note) return null;
  if (!reasons.length) reasons.push({ id: "other", line: null, detail: note });
  return { reasons: reasons.slice(0, 20), note, by: extra.by ?? null, at: extra.at ?? new Date().toISOString(), source: extra.source };
}

/** One line per reason for the rep: "Line 2 PRS034: Under the 20-case minimum (we have 12)". */
export function holdSummary(h: OrderHold, lines: { sku: string | null; description: string }[], lang: "en" | "it"): string[] {
  return h.reasons.map((r) => {
    const l = r.line ? lines[r.line - 1] : null;
    const where = r.line ? `${lang === "it" ? "Fila" : "Line"} ${r.line}${l ? ` ${l.sku ?? l.description}` : ""}: ` : "";
    return `${where}${HOLD_REASONS[r.id][lang]}${r.detail ? ` (${r.detail})` : ""}`;
  });
}

export interface ReplyInfo { account: string; buyer: string | null; buyerEmail: string | null; rep: string; po: string | null; orderNo: string | null }

/** The email the rep can send the customer as is: one numbered question per reason. */
export function holdReply(h: OrderHold, lines: { sku: string | null; description: string }[], x: ReplyInfo): { to: string | null; subject: string; body: string; checkFirst: string | null } {
  const qs: string[] = [];
  for (const r of h.reasons) {
    const l = r.line ? lines[r.line - 1] : null;
    const lead = r.line ? `On line ${r.line}${l ? ` (${[l.sku, l.description].filter(Boolean).join(" ")})` : ""}, ` : "";
    const q = HOLD_REASONS[r.id].ask(lead, r.detail ? ` (${r.detail})` : "");
    const txt = q.charAt(0).toUpperCase() + q.slice(1);
    if (!qs.includes(txt)) qs.push(txt);
  }
  const ref = x.po ? `your PO ${x.po}` : "your order";
  const body = [
    `Hello${x.buyer ? ` ${x.buyer.split(" ")[0]}` : ""},`,
    "",
    `Thank you for ${ref}. Before we can enter it, could you help us with ${qs.length > 1 ? "a few points" : "one point"}:`,
    "",
    ...qs.map((q, i) => `${i + 1}. ${q}`),
    "",
    "As soon as I hear back, customer service will enter the order and send the confirmation.",
    "",
    "Thank you,",
    x.rep,
    "Tudela Draws",
  ].join("\n");
  const needsSales = h.reasons.some((r) => HOLD_REASONS[r.id].needsSales);
  return {
    to: x.buyerEmail,
    subject: `Tudela Draws - question on ${ref}${x.orderNo ? ` (${x.orderNo})` : ""}`,
    body,
    checkFirst: needsSales ? "Price question: agree the price with your manager before you send this." : null,
  };
}

export interface DeskHold { so: string | null; po: string | null; customerCode: string | null; hold: OrderHold }

/**
 * The order desk's daily file (backend tools/crm_holds.js): [{ so, po, customerCode, reasons, note }].
 * Each entry is matched to a CRM order by its SO number, or by PO number + customer code.
 */
export function parseDeskHolds(json: unknown): { holds: DeskHold[]; skipped: number } {
  const list = Array.isArray(json) ? json : Array.isArray((json as { holds?: unknown })?.holds) ? (json as { holds: unknown[] }).holds : [];
  const holds: DeskHold[] = [];
  let skipped = 0;
  for (const e of list) {
    const so = clean((e as DeskHold)?.so, 60) || null;
    const po = clean((e as DeskHold)?.po, 60) || null;
    const customerCode = clean((e as DeskHold)?.customerCode, 20).toUpperCase() || null;
    const hold = normalizeHold(e, { source: "desk", by: "Order desk", at: clean((e as OrderHold)?.at, 40) || undefined });
    if (!hold || (!so && !(po && customerCode))) { skipped++; continue; }
    holds.push({ so, po, customerCode, hold });
  }
  return { holds, skipped };
}

/** What the CRM itself knows about the order, to tell real customer questions from desk-side gaps. */
export interface OrderFacts {
  lines: { product_id?: string | null; unit_price?: number | string | null }[];
  shipTo?: string | null;
}

/**
 * Splits an order desk hold into questions only the customer can answer and checks that are
 * customer service's job (14 Dec 2026). The desk works from its own customer master and item list,
 * so on a CRM order it can flag things the CRM already settled:
 * - "item not identified" on a line picked from the CRM catalog: the item is known, the desk's list lacks the code;
 * - "price to confirm" (no detail) when every line carries its catalog price: a check for customer service/sales;
 * - "account, ship-to or terms" (no detail) when the order has a ship-to: a new customer customer service sets up.
 * Holds put on by a person (source "cs") and reasons with a detail are always kept for the customer.
 */
export function splitHold(h: OrderHold, o: OrderFacts): { ask: HoldReason[]; forCs: HoldReason[] } {
  if (h.source !== "desk") return { ask: h.reasons, forCs: [] };
  const priced = o.lines.length > 0 && o.lines.every((l) => l.product_id && l.unit_price != null && l.unit_price !== "");
  const ask: HoldReason[] = [];
  const forCs: HoldReason[] = [];
  for (const r of h.reasons) {
    const l = r.line ? o.lines[r.line - 1] : null;
    const internal = !r.detail && (
      (r.id === "item" && !!l?.product_id) ||
      (r.id === "price" && priced) ||
      (r.id === "account" && !!o.shipTo?.trim())
    );
    (internal ? forCs : ask).push(r);
  }
  return { ask, forCs };
}

/** The customer-service side of a split hold, in plain words. */
export function csSummary(rs: HoldReason[], lines: { sku: string | null; description: string }[], lang: "en" | "it"): string[] {
  const out: string[] = [];
  for (const r of rs) {
    const l = r.line ? lines[r.line - 1] : null;
    const code = l?.sku ?? l?.description ?? "";
    const t = r.id === "item"
      ? (lang === "it" ? `${code}: está en el catálogo del CRM, pero aún no en la lista de artículos del equipo de pedidos` : `${code}: in the CRM catalog, but not yet in the order desk's item list`)
      : r.id === "price"
        ? (lang === "it" ? "Precios: el equipo de pedidos los revisa (tomados del catálogo del CRM)" : "Prices: customer service checks them (taken from the CRM catalog)")
        : r.id === "account"
          ? (lang === "it" ? "Cliente nuevo para el equipo de pedidos: crea código de cliente y condiciones de pago" : "New customer for the order desk: customer service sets up the customer code and payment terms")
          : HOLD_REASONS[r.id][lang];
    if (!out.includes(t)) out.push(t);
  }
  return out;
}
