import { priceUnit, priceValue } from "./catalog";

/**
 * Samples tracker (joe, 16 Dec 2026): every sample a rep sent or handed over, with what, how many,
 * to whom, the follow-up and whether it turned into an order. Built from the "sample" activities the
 * Samples button already writes (request to customer service or "I already gave them"), so no new
 * table and nothing for reps to type twice. Pure functions here; the page loads the rows.
 *
 * The activity line looks like:
 *   "SNS022 Antipasto Classico × 1; PRO10 Prosciutto × 3 · Requested from customer service · arrive by 2026-12-22 · Ship to Lucia"
 *   "SNS022 Antipasto Classico × 2 · Handed over in person · liked the coppa"
 */

export interface SampleLine { sku: string; name: string; units: number | null }
export type SampleHow = "request" | "in_person" | "other";
export interface ParsedSample { items: SampleLine[]; units: number; how: SampleHow; arriveBy: string | null; recipient: string | null; note: string }

const SKU = /^(?=[A-Z0-9-]*\d)[A-Z0-9][A-Z0-9-]{2,}$/;

/** One "SKU Name × 3" piece; anything without "× n" is kept as written, units unknown. */
function parseLine(raw: string): SampleLine | null {
  const s = raw.trim();
  if (!s) return null;
  const m = /^(.*?)\s*[×x]\s*(\d{1,4})$/.exec(s);
  const text = (m ? m[1] : s).trim();
  const units = m ? Number(m[2]) : null;
  const [first, ...rest] = text.split(/\s+/);
  if (rest.length && SKU.test(first)) return { sku: first, name: rest.join(" "), units };
  return { sku: "", name: text, units };
}

export function parseSampleBody(body: string | null | undefined): ParsedSample {
  const parts = (body ?? "").split(" · ").map((p) => p.trim()).filter(Boolean);
  let how: SampleHow = "other";
  let arriveBy: string | null = null;
  let recipient: string | null = null;
  const rest: string[] = [];
  let itemsPart = "";
  parts.forEach((p, i) => {
    if (/^Requested from customer service/i.test(p) || /^Waiting for a manager/i.test(p) || /^Approved/i.test(p)) how = "request";
    else if (/^Handed over in person$/i.test(p) || /^Consegnati di persona$/i.test(p)) how = "in_person";
    else if (/^arrive by \d{4}-\d{2}-\d{2}$/i.test(p)) arriveBy = p.slice(-10);
    else if (/^Ship to /i.test(p)) recipient = p.slice(8).trim() || null;
    else if (/^Pick-up /i.test(p)) recipient = p;
    else if (i === 0) itemsPart = p;
    else rest.push(p);
  });
  // The first piece is the items only when it reads like items ("× n"); otherwise it's a free note.
  let items: SampleLine[] = [];
  if (itemsPart && (/[×]\s*\d/.test(itemsPart) || how !== "other")) items = itemsPart.split(/;\s*/).map(parseLine).filter((x): x is SampleLine => !!x);
  else if (itemsPart) rest.unshift(itemsPart);
  const units = items.reduce((n, x) => n + (x.units ?? 0), 0);
  return { items, units, how, arriveBy, recipient, note: rest.join(" · ") };
}

/** The rep's answer after the tasting, kept in the activity's outcome (existing values, no new column). */
export const SAMPLE_RESULTS = [
  { value: "", en: "Waiting for feedback", it: "Esperando respuesta" },
  { value: "callback", en: "Liked it", it: "Les gustó" },
  { value: "order", en: "Ordered", it: "Hicieron pedido" },
  { value: "not_interested", en: "Not interested", it: "No interesados" },
] as const;
export type SampleResult = (typeof SAMPLE_RESULTS)[number]["value"];
export const isSampleResult = (v: unknown): v is SampleResult => SAMPLE_RESULTS.some((r) => r.value === v);
export function resultLabel(v: string | null | undefined, lang: "en" | "it"): string {
  const r = SAMPLE_RESULTS.find((x) => x.value === (v ?? "")) ?? SAMPLE_RESULTS[0];
  return r[lang];
}

/** Days after a sample in which a first order on the account counts as coming from it. */
export const ORDER_WINDOW_DAYS = 120;

export interface FollowUpTask { id: string; assignee_id: string | null; contact_id: string | null; company_id: string | null; status: string; due_at: string | null; created_at: string }
/**
 * The "How did the samples go?" task for a sample: same person, same contact (or same account when no
 * contact), the latest one created by the time of the sample (a second batch moves the open task).
 */
export function matchFollowUp(a: { owner_id: string | null; contact_id: string | null; company_id: string | null; occurred_at: string }, tasks: FollowUpTask[]): FollowUpTask | null {
  const limit = Date.parse(a.occurred_at) + 5 * 60_000;
  let best: FollowUpTask | null = null;
  for (const t of tasks) {
    if (t.assignee_id !== a.owner_id) continue;
    if (a.contact_id ? t.contact_id !== a.contact_id : t.contact_id || t.company_id !== a.company_id) continue;
    if (Date.parse(t.created_at) > limit) continue;
    if (!best || t.created_at > best.created_at) best = t;
  }
  return best;
}

export interface OrderHit { company_id: string; order_date: string; total: number | null }
/** First order or invoice on the account from the sample day to ORDER_WINDOW_DAYS after. */
export function firstOrderAfter(companyId: string | null, sentOn: string, orders: OrderHit[]): OrderHit | null {
  if (!companyId) return null;
  const end = new Date(Date.parse(`${sentOn}T00:00:00Z`) + ORDER_WINDOW_DAYS * 86400000).toISOString().slice(0, 10);
  let best: OrderHit | null = null;
  for (const o of orders) if (o.company_id === companyId && o.order_date >= sentOn && o.order_date <= end && (!best || o.order_date < best.order_date)) best = o;
  return best;
}

export interface SampleRowView {
  id: string; date: string; ownerId: string | null; ownerName: string;
  contactId: string | null; contactName: string; companyId: string | null; companyName: string;
  parsed: ParsedSample; result: SampleResult; feedback: string;
  followUp: { status: string; due: string | null } | null;
  order: OrderHit | null; dealWon: boolean; dealName: string | null; dealId: string | null;
  /** Catalog value of what went out (Distributor FOB list price); null when no item has a price. */
  cost?: SampleCost | null;
  /** Account's US state and city, from the account record. */
  state?: string | null; city?: string | null;
  /** true = no order or invoice on the account before the sample (a prospect); null = unknown (no account). */
  prospect?: boolean | null;
  /** Follow-up task id (open or closed), so the date can be changed from the page. */
  followUpId?: string | null;
}

/* ---- Cost of a sample (joe, 16 Dec 2026) ------------------------------------------------------------
 * The CRM has no cost-of-goods or shipping figures, so a sample is valued at the catalog's Distributor
 * FOB list price, per unit handed out: a tray or pack for pre-sliced items (case price / units per case),
 * one piece for bulk (price per lb x weight of a piece). Items with no price stay out and are counted. */
export interface CostProduct {
  sku: string | null; name: string; price: unknown; unit?: string | null; retail_unit?: string | null; notes?: string | null; promo?: string | null;
  units_per_case?: unknown; case_net_lb?: unknown; unit_weight?: string | null;
}
export interface SampleCost { value: number; priced: number; unpriced: number }

/** Pounds in one piece: case net weight / pieces per case, else the "4.25 lb" / "3 oz" on file. */
export function pieceLb(p: Pick<CostProduct, "units_per_case" | "case_net_lb" | "unit_weight">): number | null {
  const upc = Number(p.units_per_case), net = Number(p.case_net_lb);
  if (upc > 0 && net > 0) return net / upc;
  const m = /([\d.]+)\s*(lb|lbs|oz)\b/i.exec(p.unit_weight ?? "");
  if (!m) return null;
  const n = Number(m[1]);
  return n > 0 ? (/oz/i.test(m[2]) ? n / 16 : n) : null;
}

/** List value of one sample unit, or null when the catalog can't tell. */
export function unitValue(p: CostProduct): number | null {
  const price = priceValue(p.price);
  if (price == null) return null;
  const unit = priceUnit(p);
  if (unit === "case") { const upc = Number(p.units_per_case); return upc > 0 ? price / upc : null; }
  if (unit === "lb") { const lb = pieceLb(p); return lb ? price * lb : null; }
  return price; // per box / piece / each
}

const keyOf = (sku: string, name: string) => (sku || name).trim().toLowerCase();
export function costIndex(products: CostProduct[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const p of products) {
    const v = unitValue(p);
    if (v == null) continue;
    if (p.sku) m.set(p.sku.trim().toLowerCase(), v);
    m.set(p.name.trim().toLowerCase(), v);
  }
  return m;
}
export function sampleCost(items: SampleLine[], index: Map<string, number>): SampleCost | null {
  let value = 0, priced = 0, unpriced = 0;
  for (const it of items) {
    const v = index.get(keyOf(it.sku, "")) ?? index.get(keyOf("", it.name));
    if (v == null) { unpriced++; continue; }
    value += v * (it.units ?? 1); priced++;
  }
  return priced ? { value: Math.round(value * 100) / 100, priced, unpriced } : null;
}

/** A prospect when sampled who then ordered within the window (or won the deal). */
export const becameClient = (r: Pick<SampleRowView, "prospect" | "order" | "dealWon">) => r.prospect === true && (!!r.order || r.dealWon);
export const ledToOrder = (r: Pick<SampleRowView, "result" | "order" | "dealWon">) => r.result === "order" || !!r.order || r.dealWon;

export interface SampleTotals {
  shipments: number; units: number; accounts: number; waiting: number; overdue: number; orders: number; rate: number | null;
  cost: number; unpriced: number; states: string[]; prospects: number; converted: number; convRate: number | null; onTheWay: number;
}
export function sampleTotals(rows: SampleRowView[], today: string): SampleTotals {
  const accounts = new Set(rows.map((r) => r.companyId ?? `c:${r.contactId}`));
  const orders = rows.filter(ledToOrder).length;
  return {
    shipments: rows.length,
    units: rows.reduce((n, r) => n + r.parsed.units, 0),
    accounts: accounts.size,
    waiting: rows.filter((r) => !r.result && !ledToOrder(r)).length,
    overdue: rows.filter((r) => r.followUp?.status === "open" && !!r.followUp.due && r.followUp.due.slice(0, 10) < today).length,
    orders,
    rate: rows.length ? Math.round((orders / rows.length) * 100) : null,
    cost: Math.round(rows.reduce((n, r) => n + (r.cost?.value ?? 0), 0) * 100) / 100,
    unpriced: rows.reduce((n, r) => n + (r.cost ? r.cost.unpriced : r.parsed.items.length), 0),
    states: [...new Set(rows.map((r) => (r.state ?? "").toUpperCase()).filter(Boolean))].sort(),
    // Prospects and conversions count accounts, not shipments (three samples to one store = one prospect).
    ...(() => {
      const pros = new Map<string, boolean>();
      for (const r of rows) if (r.prospect === true) { const k = r.companyId ?? r.id; pros.set(k, (pros.get(k) ?? false) || becameClient(r)); }
      const converted = [...pros.values()].filter(Boolean).length;
      return { prospects: pros.size, converted, convRate: pros.size ? Math.round((converted / pros.size) * 100) : null };
    })(),
    onTheWay: rows.filter((r) => r.parsed.how === "request" && !!r.parsed.arriveBy && r.parsed.arriveBy >= today).length,
  };
}

/** Items added up across samples, most units first. */
export function itemTotals(rows: SampleRowView[]): { key: string; sku: string; name: string; units: number; times: number; accounts: number; orders: number }[] {
  const m = new Map<string, { key: string; sku: string; name: string; units: number; times: number; acc: Set<string>; orders: number }>();
  for (const r of rows) for (const it of r.parsed.items) {
    const key = (it.sku || it.name).toLowerCase();
    const x = m.get(key) ?? { key, sku: it.sku, name: it.name, units: 0, times: 0, acc: new Set<string>(), orders: 0 };
    x.units += it.units ?? 0; x.times++; x.acc.add(r.companyId ?? r.contactId ?? r.id);
    if (ledToOrder(r)) x.orders++;
    m.set(key, x);
  }
  return [...m.values()].map(({ acc, ...x }) => ({ ...x, accounts: acc.size })).sort((a, b) => b.units - a.units || b.times - a.times);
}

/** Per rep: samples, units, accounts, waiting, led to order. */
export function repTotals(rows: SampleRowView[], today: string): { id: string; name: string; t: SampleTotals }[] {
  const by = new Map<string, SampleRowView[]>();
  for (const r of rows) { const k = r.ownerId ?? ""; by.set(k, [...(by.get(k) ?? []), r]); }
  return [...by.entries()].map(([id, rs]) => ({ id, name: rs[0].ownerName, t: sampleTotals(rs, today) })).sort((a, b) => b.t.shipments - a.t.shipments);
}

/** Text filter on account / contact / recipient, and an item filter on SKU or name. */
export function filterSamples(rows: SampleRowView[], f: { q?: string; item?: string; result?: string; how?: string; state?: string }): SampleRowView[] {
  const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  const q = norm(f.q?.trim() ?? "");
  const item = norm(f.item?.trim() ?? "");
  return rows.filter((r) => {
    if (q && !norm(`${r.companyName} ${r.contactName} ${r.parsed.recipient ?? ""}`).includes(q)) return false;
    if (item && !r.parsed.items.some((i) => norm(`${i.sku} ${i.name}`).includes(item))) return false;
    if (f.state && (r.state ?? "").toUpperCase() !== f.state.toUpperCase()) return false;
    if (f.result === "ordered" && !ledToOrder(r)) return false;
    if (f.result === "client" && !becameClient(r)) return false;
    if (f.result === "prospect" && r.prospect !== true) return false;
    if (f.result === "waiting" && (r.result || ledToOrder(r))) return false;
    if (f.result && !["ordered", "waiting", "client", "prospect"].includes(f.result) && r.result !== f.result) return false;
    if (f.how && r.parsed.how !== f.how) return false;
    return true;
  });
}

/** Per US state: samples, accounts, catalog value, prospects sampled and how many became clients. */
export function stateTotals(rows: SampleRowView[], today: string): { state: string; t: SampleTotals }[] {
  const by = new Map<string, SampleRowView[]>();
  for (const r of rows) { const k = (r.state ?? "").toUpperCase(); if (k) by.set(k, [...(by.get(k) ?? []), r]); }
  return [...by.entries()].map(([state, rs]) => ({ state, t: sampleTotals(rs, today) })).sort((a, b) => b.t.shipments - a.t.shipments || a.state.localeCompare(b.state));
}
