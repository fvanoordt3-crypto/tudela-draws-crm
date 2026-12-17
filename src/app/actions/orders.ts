"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { canWrite, isManager, requireProfile } from "@/lib/session";
import { getAccessToken, isConnection, markConnection } from "@/lib/oauth";
import { sendViaMailbox } from "@/lib/mailbox-send";
import { withSignature } from "@/lib/signature";
import { getSignature } from "@/lib/signature.server";
import { localDate } from "@/lib/dates";
import { emailList, orderEmail, orderFileName, orderNumber, validateOrder, type Addr, type DraftLine, type DraftOrder, type ImportedOrder } from "@/lib/orders";
import { priceRuleFor, type PriceColumn } from "@/lib/price-list";
import { linePricing, pickPrice, type Promo } from "@/lib/promo";
import { orderWorkbook, XLSX_MIME } from "@/lib/order-sheet";
import { moveDeal } from "@/app/actions/deals";
import { orderChecks, warningNote, type OrderWarning } from "@/lib/order-checks";
import type { CleanOrder, OrderRow } from "@/lib/orders";
import { normalizeHold, parseDeskHolds, type OrderHold } from "@/lib/order-holds";
import { formatOf } from "@/lib/catalog-format";
import { defaultFulfillment, moqWarnings, parseRules, type Fulfillment, type OrderRules } from "@/lib/moq";

export interface OrderProduct {
  id: string; sku: string | null; name: string; pack: string | null; unit: string | null; brand: string | null; format: string | null;
  /** the Regular price on the account's price list (null = none on file) */
  price: number | null;
  /** the promotion running today on that price list, if any */
  promo: Promo | null;
  /** what the price is per: "case" or "lb" */
  price_unit: string;
  case_lb: number | null; per_pallet: number | null;
  /** bulk item: 1-case minimum, delivered bulk needs a full pallet */
  bulk: boolean;
}

const PRODUCT_COLS = "id, sku, name, pack_size, unit, retail_unit, notes, promo, brand, format, price, dist_delivered, retail_fob, retail_delivered, case_net_lb, cases_per_pallet, active, status";
const PROMO_COLS = ", promo_price, promo_dist_delivered, promo_retail_fob, promo_retail_delivered, promo_start, promo_end";
type Supa = Awaited<ReturnType<typeof createClient>>;

/** Catalog rows with the promotion columns when SQL 21 has been run, without them before. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function productRows(supabase: Supa, ids?: string[]): Promise<any[]> {
  const q = (cols: string) => { const b = supabase.from("products").select(cols); return ids ? b.in("id", ids) : b.order("name").limit(2000); };
  let { data, error } = await q(PRODUCT_COLS + PROMO_COLS);
  if (error && /promo_/.test(error.message)) ({ data, error } = await q(PRODUCT_COLS));
  return (data ?? []) as unknown[] as never[];
}

/** The price column for an account (Distributor FOB when its price list names none). */
async function accountColumn(supabase: Supa, companyId: string) {
  const { data: co } = await supabase.from("companies").select("price_list").eq("id", companyId).maybeSingle();
  const rule = priceRuleFor(co?.price_list);
  return { column: (rule.column ?? "price") as PriceColumn, special: rule.special, priceList: (co?.price_list as string | null) ?? null };
}

/** Catalog products for the order form, priced from the account's own price list, with any promotion running today. */
export async function orderProducts(companyId: string): Promise<{ products: OrderProduct[]; column: PriceColumn; special: boolean; priceList: string | null }> {
  await requireProfile();
  const supabase = await createClient();
  const [acc, rows] = await Promise.all([accountColumn(supabase, companyId), productRows(supabase)]);
  const today = localDate();
  const products = rows.filter((p) => p.active !== false && p.status !== "not_active").map((p) => {
    const pr = linePricing(p, acc.column, today);
    return { id: p.id, sku: p.sku, name: p.name, pack: p.pack_size, unit: p.unit, brand: p.brand, format: p.format, price: pr.regular, promo: pr.promo, price_unit: pr.price_unit, case_lb: pr.case_lb, per_pallet: pr.per_pallet, bulk: formatOf(p) === "bulk" };
  });
  return { products, ...acc };
}

/**
 * Prices every line from the catalog on the server: reps can't type or change a price (Renee,
 * 14 Dec 2026). Each line is Regular, or Promotion when the product has one running today.
 */
async function priceDraft(supabase: Supa, draft: DraftOrder): Promise<{ draft: DraftOrder; problems: { en: string; it: string }[] }> {
  const ids = [...new Set(draft.lines.map((l) => l.product_id).filter((x): x is string => !!x))];
  const [acc, rows] = await Promise.all([accountColumn(supabase, draft.company_id), ids.length ? productRows(supabase, ids) : Promise.resolve([])]);
  const byId = new Map(rows.map((r) => [r.id as string, r]));
  const today = localDate();
  const problems: { en: string; it: string }[] = [];
  const lines: DraftLine[] = [];
  for (const l of draft.lines) {
    const p = l.product_id ? byId.get(l.product_id) : null;
    if (!p) { if ((l.description ?? "").trim()) problems.push({ en: `${l.description}: pick it from the catalog.`, it: `${l.description}: elígelo del catálogo.` }); continue; }
    const pr = linePricing(p, acc.column, today);
    if (l.price_type === "promo" && !pr.promo) problems.push({ en: `${p.name}: the promotion has ended. Choose Regular.`, it: `${p.name}: la promoción terminó. Elige Normal.` });
    const pick = pickPrice(pr, l.price_type);
    lines.push({ product_id: p.id, sku: p.sku, description: p.name, pack: p.pack_size, qty: l.qty, unit: "case", unit_price: pick.price, price_type: pick.type, price_unit: pr.price_unit, case_lb: pr.case_lb, per_pallet: pr.per_pallet, bulk: formatOf(p) === "bulk" });
  }
  return { draft: { ...draft, lines }, problems };
}

export interface OrderPerson { id: string; name: string; email: string | null; phone: string | null }
export interface OrderStart {
  account: string; customerCode: string | null;
  /** the account's saved address, split for the form (empty strings when not on file) */
  address: Addr; hasAddress: boolean;
  /** the last different ship-to used on this account's orders, offered as a choice */
  lastShipTo: string | null;
  people: OrderPerson[];
  me: { name: string; email: string };
  /** minimum order rules (Team page → Orders) and delivered/pickup from the account's price list */
  rules: OrderRules; fulfillment: Fulfillment;
}

/** Splits a saved address line "1 Main St, Vineland, NJ 08360" back into its parts (best effort). */
function splitStreet(address: string | null): { street: string; zip: string } {
  const a = (address ?? "").trim();
  const m = a.match(/^(.*?)[,\s]+(\d{5}(?:-\d{4})?)$/);
  return m ? { street: m[1].trim(), zip: m[2] } : { street: a, zip: "" };
}

/** What the order form needs: the account, its address, its people (with email/phone) and who is sending. */
export async function orderStart(companyId: string): Promise<OrderStart | null> {
  const me = await requireProfile();
  const supabase = await createClient();
  const [{ data: co }, { data: ppl }, { data: last }, rules] = await Promise.all([
    supabase.from("companies").select("name, customer_code, address, city, province, custom, price_list").eq("id", companyId).is("deleted_at", null).maybeSingle(),
    supabase.from("contacts").select("id, full_name, email, phone").eq("company_id", companyId).is("deleted_at", null).order("full_name").limit(100),
    supabase.from("orders").select("ship_to, bill_to").eq("company_id", companyId).eq("source", "crm").is("deleted_at", null).order("created_at", { ascending: false }).limit(10),
    orderRules(),
  ]);
  if (!co) return null;
  const custom = (co.custom ?? {}) as Record<string, unknown>;
  const st = splitStreet(co.address);
  const zip = typeof custom.zip === "string" ? custom.zip : st.zip;
  const address: Addr = { street: st.street, city: co.city ?? "", state: (co.province ?? "").toUpperCase(), zip };
  const other = (last ?? []).find((o) => o.ship_to && o.ship_to !== o.bill_to);
  return {
    account: co.name, customerCode: co.customer_code ?? null, address, hasAddress: !!(address.street && address.city && address.state && address.zip),
    lastShipTo: (other?.ship_to as string | undefined) ?? null,
    people: (ppl ?? []).map((p) => ({ id: p.id as string, name: (p.full_name as string) ?? "", email: (p.email as string | null) ?? null, phone: (p.phone as string | null) ?? null })),
    me: { name: me.full_name ?? me.email ?? "", email: me.email ?? "" },
    rules, fulfillment: defaultFulfillment(co.price_list as string | null),
  };
}

/** Minimum order rules: cases per item (MOQ, default 30) and per bulk item (default 1). */
export async function orderRules(): Promise<OrderRules> {
  const supabase = await createClient();
  const { data } = await supabase.from("app_settings").select("value").eq("key", "order_rules").maybeSingle();
  return parseRules((data?.value as string | undefined) ?? null);
}

/** Admin: the minimum order rules (Team page → Orders). */
export async function setOrderRules(moq: number, bulkMin: number): Promise<{ ok?: true; error?: string }> {
  const me = await requireProfile();
  if (me.role !== "admin") return { error: "Solo un administrador puede cambiar esto." };
  const ok = (n: number) => Number.isInteger(n) && n >= 1 && n <= 10000;
  if (!ok(moq) || !ok(bulkMin)) return { error: "Usa números enteros, 1 o más." };
  const supabase = await createClient();
  const { error } = await supabase.from("app_settings").upsert({ key: "order_rules", value: JSON.stringify({ moq, bulkMin }), updated_by: me.id, updated_at: new Date().toISOString() });
  if (error) return { error: error.message };
  revalidatePath("/team");
  return { ok: true };
}

/** Saves the address typed on an order as the account's address (street + ZIP in address, city, state). */
async function saveAccountAddress(supabase: Awaited<ReturnType<typeof createClient>>, companyId: string, a: Addr) {
  const { data: co } = await supabase.from("companies").select("custom").eq("id", companyId).maybeSingle();
  const custom: Record<string, unknown> = { ...((co?.custom ?? {}) as Record<string, unknown>), zip: a.zip.trim() };
  delete custom.geo; // the map pin belonged to the old address
  await supabase.from("companies").update({ address: a.street.trim(), city: a.city.trim(), province: a.state.trim().toUpperCase(), custom }).eq("id", companyId);
}

export async function ordersEmail(): Promise<string> {
  const supabase = await createClient();
  const { data } = await supabase.from("app_settings").select("value").eq("key", "orders_email").maybeSingle();
  return emailList((data?.value as string | undefined) ?? "") ?? "";
}

/** Admin: where New order emails go (customer service). */
export async function setOrdersEmail(email: string): Promise<{ ok?: true; error?: string }> {
  const me = await requireProfile();
  if (me.role !== "admin") return { error: "Solo un administrador puede cambiar esto." };
  const v = emailList(email);
  if (v === null) return { error: "Uno de esos no parece un correo. Sepáralos con comas." };
  const supabase = await createClient();
  const { error } = await supabase.from("app_settings").upsert({ key: "orders_email", value: v || null, updated_by: me.id, updated_at: new Date().toISOString() });
  if (error) return { error: /app_settings/.test(error.message) ? "Run crm-import/20-orders.sql in Supabase first." : error.message };
  revalidatePath("/team");
  return { ok: true };
}

export type SendOrderResult =
  | { ok: true; sent: "mailbox"; to: string; from: string; dealWon: boolean; dealCreated: boolean; orderNo: string; orderId: string }
  | { ok: true; sent: "app"; to: string; mailto: string; dealWon: boolean; dealCreated: boolean; orderNo: string; orderId: string }
  | { ok: false; problems?: { en: string; it: string }[]; error?: string; warnings?: OrderWarning[] };

/** Checks and prices an order the same way sending does; used by the preview and by sendOrder. */
async function prepare(supabase: Supa, draft: DraftOrder) {
  const [priced, rules] = await Promise.all([priceDraft(supabase, draft), orderRules()]);
  const fulfillment: Fulfillment = draft.fulfillment === "pickup" ? "pickup" : "delivery";
  const v = validateOrder({ ...priced.draft, fulfillment }, localDate(), rules);
  const problems = [...priced.problems, ...(v.ok ? [] : v.problems)];
  return problems.length || !v.ok ? { ok: false as const, problems } : { ok: true as const, order: v.order };
}

/** The account's past orders and invoices (with lines), for the checks before sending. */
async function accountHistory(supabase: Supa, companyId: string): Promise<OrderRow[]> {
  const { data } = await supabase.from("orders").select("id, kind, order_date, reference, po_number, ship_to, delivery_date, status, notes, total, sent_to, source, order_lines(sku, description, qty, unit, unit_price, amount)")
    .eq("company_id", companyId).is("deleted_at", null).order("order_date", { ascending: false }).limit(300);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return ((data ?? []) as any[]).map((o) => ({ ...o, total: o.total == null ? null : Number(o.total), lines: (o.order_lines ?? []).map((l: any) => ({ ...l, qty: Number(l.qty), unit_price: l.unit_price == null ? null : Number(l.unit_price), amount: l.amount == null ? null : Number(l.amount) })) }));
}

/** The order desk's checks on a clean order (lead time, minimum, unusual quantity or value, new item, missing PO/date/code). */
async function warningsFor(supabase: Supa, o: CleanOrder): Promise<OrderWarning[]> {
  const [{ data: co }, history] = await Promise.all([
    supabase.from("companies").select("customer_code, price_list").eq("id", o.company_id).maybeSingle(),
    accountHistory(supabase, o.company_id),
  ]);
  return orderChecks(o, { today: localDate(), priceList: (co?.price_list as string | null) ?? null, customerCode: (co?.customer_code as string | null) ?? null, history });
}

/** Checks before sending, for the form: the order's problems (must fix) or its warnings (may send anyway). */
export async function orderWarnings(draft: DraftOrder): Promise<{ ok: true; warnings: OrderWarning[] } | { ok: false; problems: { en: string; it: string }[] }> {
  await requireProfile();
  const supabase = await createClient();
  const p = await prepare(supabase, draft);
  if (!p.ok) return { ok: false, problems: p.problems };
  return { ok: true, warnings: await warningsFor(supabase, p.order) };
}

async function mailInfo(supabase: Supa, companyId: string, contactId: string | null, rep: { name: string; email: string | null }, orderNo: string | null) {
  const [{ data: co }, { data: ct }] = await Promise.all([
    supabase.from("companies").select("name, customer_code, price_list, account_type").eq("id", companyId).is("deleted_at", null).maybeSingle(),
    contactId ? supabase.from("contacts").select("full_name, email, phone").eq("id", contactId).maybeSingle() : Promise.resolve({ data: null as { full_name: string | null; email: string | null; phone: string | null } | null }),
  ]);
  if (!co) return null;
  return {
    accountType: (co.account_type as string | null) ?? null,
    info: {
      account: co.name as string, customerCode: (co.customer_code as string | null) ?? null, priceList: (co.price_list as string | null) ?? null,
      contact: ct?.full_name ?? null, contactEmail: ct?.email ?? null, contactPhone: ct?.phone ?? null,
      rep: rep.name, repEmail: rep.email, date: localDate(), orderNo,
    },
  };
}

/** The Excel sales order for the form's Preview, before it is sent (no SO number yet). */
export async function orderSheetPreview(draft: DraftOrder): Promise<{ ok: true; base64: string; name: string } | { ok: false; problems: { en: string; it: string }[] }> {
  const me = await requireProfile();
  const supabase = await createClient();
  const p = await prepare(supabase, draft);
  if (!p.ok) return { ok: false, problems: p.problems };
  const m = await mailInfo(supabase, draft.company_id, p.order.contact_id, { name: me.full_name ?? me.email ?? "", email: me.email ?? null }, null);
  if (!m) return { ok: false, problems: [{ en: "No se encontró la empresa.", it: "Cliente no encontrado." }] };
  const bytes = await orderWorkbook(p.order, m.info);
  return { ok: true, base64: Buffer.from(bytes).toString("base64"), name: orderFileName(null, m.info.account) };
}

/**
 * Checks the order, prices it from the catalog, saves it on the account and emails it to customer
 * service from the rep's own Gmail/Outlook, with the sales order attached as Excel (Renee, 14 Dec).
 * Without a connected mailbox it is saved and handed to the rep's email app (the rep attaches the
 * Excel the form downloads). Every order is a sale: an order sent from a deal marks it Won, and an
 * order sent without a deal creates a Won deal for the rep with the order's value (joe, 14 Dec).
 */
export async function sendOrder(draft: DraftOrder, opts: { saveAddress?: boolean; checked?: boolean } = {}): Promise<SendOrderResult> {
  const me = await requireProfile();
  if (!canWrite(me)) return { ok: false, error: "not allowed" };
  const supabase = await createClient();
  const p = await prepare(supabase, draft);
  if (!p.ok) return { ok: false, problems: p.problems };
  // The order desk's checks: the rep sees them first and ticks "Checked, send anyway"; they then
  // travel in the order notes, so customer service sees what the rep was warned about.
  const warnings = await warningsFor(supabase, p.order);
  if (warnings.length && !opts.checked) return { ok: false, warnings };
  // Under-minimum warnings (sent anyway) also travel in the notes, so the order desk sees them on every path.
  const moqNote = p.order.warnings?.length ? `Below the minimum order, sent anyway:\n${p.order.warnings.map((w) => `- ${w.en}`).join("\n")}` : "";
  const note = [warningNote(warnings), moqNote].filter(Boolean).join("\n\n");
  const o = note ? { ...p.order, notes: [p.order.notes, note].filter(Boolean).join("\n\n").slice(0, 2000) } : p.order;
  const to = await ordersEmail().catch(() => "");
  if (!to) return { ok: false, error: me.role === "admin" ? "Set the customer service email first (Team page → Orders)." : "Customer service's email isn't set yet. Ask joe to add it on the Team page." };
  const a = await getAccessToken(supabase);
  const mailbox = a && isConnection(a) && a.canSend ? a : null;
  const from = mailbox ? mailbox.email || me.email : me.email;
  const id = crypto.randomUUID();
  const today = localDate();
  const orderNo = orderNumber(today, id);
  const m = await mailInfo(supabase, o.company_id, o.contact_id, { name: me.full_name ?? me.email ?? "", email: from ?? null }, orderNo);
  if (!m) return { ok: false, error: "No se encontró la empresa." };
  const mail = orderEmail(o, m.info);

  // Save first, so the order is never lost if the email fails.
  const orderRow = {
    id, reference: orderNo, company_id: o.company_id, contact_id: o.contact_id, deal_id: o.deal_id, kind: "order", order_date: today, po_number: o.po_number, ship_to: o.ship_to,
    bill_to: o.bill_to, payment_terms: o.payment_terms, fulfillment: o.fulfillment ?? null,
    delivery_date: o.delivery_date, notes: o.notes, total: o.total, status: "draft", source: "crm", created_by: me.id,
  };
  let { data: row, error } = await supabase.from("orders").insert(orderRow).select("id").single();
  // Before crm-import/22-order-fulfillment.sql: save without Delivered/Pickup (the email and Excel still show it).
  if (error && /fulfillment/.test(error.message)) { const c: Partial<typeof orderRow> = { ...orderRow }; delete c.fulfillment; ({ data: row, error } = await supabase.from("orders").insert(c).select("id").single()); }
  if (error || !row) return { ok: false, error: /orders/.test(error?.message ?? "") && /does not exist|schema cache/.test(error?.message ?? "") ? "Orders aren't switched on yet: run crm-import/20-orders.sql in Supabase." : error?.message ?? "Could not save the order." };
  const lineRows = o.lines.map((l, i) => ({ order_id: row.id, position: i, product_id: l.product_id ?? null, sku: l.sku, description: l.description, pack: l.pack ?? null, qty: l.qty, unit: l.unit, unit_price: l.unit_price, amount: l.amount, lbs: l.lbs ?? null, price_type: l.price_type ?? "regular", price_unit: l.price_unit ?? "case" }));
  let { error: lineErr } = await supabase.from("order_lines").insert(lineRows);
  // Before crm-import/21-order-prices.sql: save the lines without Regular/Promotion and price unit.
  if (lineErr && /price_type|price_unit/.test(lineErr.message)) ({ error: lineErr } = await supabase.from("order_lines").insert(lineRows.map((r) => { const c: Partial<typeof r> = { ...r }; delete c.price_type; delete c.price_unit; return c; })));
  if (lineErr) { await supabase.from("orders").delete().eq("id", row.id); return { ok: false, error: lineErr.message }; }
  // The rep answered Yes to "Save as this company's address?" on the order.
  if (opts.saveAddress && draft.bill_address) await saveAccountAddress(supabase, o.company_id, draft.bill_address).catch(() => {});

  const finish = async () => {
    await supabase.from("orders").update({ status: "sent", sent_to: to, sent_at: new Date().toISOString() }).eq("id", row.id);
    const deal = await closeDeal(supabase, { orderId: row.id, dealId: o.deal_id, total: o.total, companyId: o.company_id, contactId: o.contact_id, account: m.info.account, orderNo, ownerId: me.id, accountType: m.accountType });
    revalidatePath(`/companies/${o.company_id}`);
    return deal;
  };

  if (mailbox) {
    const bytes = await orderWorkbook(o, m.info);
    const signed = withSignature(mail, await getSignature(supabase, me.id));
    const r = await sendViaMailbox({ provider: mailbox.provider, email: from!, token: mailbox.token }, { to, subject: mail.subject, html: signed.html, text: signed.text, fromName: me.full_name ?? "", replyTo: from ?? undefined, attachments: [{ filename: orderFileName(orderNo, m.info.account), mime: XLSX_MIME, data: bytes }] });
    if (r.ok) {
      const deal = await finish();
      return { ok: true, sent: "mailbox", to, from: from!, dealWon: deal.won, dealCreated: deal.created, orderNo, orderId: row.id };
    }
    if (r.authFailed) await markConnection(supabase, me.id, false, r.error);
    // Fall through: hand it to the email app instead of losing it.
  }
  const deal = await finish();
  const body = `${mail.text.length > 1700 ? `${mail.text.slice(0, 1700)}\n…` : mail.text}\n\n(Excel sales order: ${orderFileName(orderNo, m.info.account)}, attach it from your Downloads.)`;
  return { ok: true, sent: "app", to, dealWon: deal.won, dealCreated: deal.created, orderNo, orderId: row.id, mailto: `mailto:${to}?subject=${encodeURIComponent(mail.subject)}&body=${encodeURIComponent(body)}` };
}

/**
 * Every sales order is a sale (joe, 14 Dec 2026). From a deal: the deal becomes Won (its value is
 * filled from the order when it had none). Without a deal (the customer called the rep and ordered):
 * a Won deal is created for the rep with the order's value and linked to the order, so the sale
 * counts once on the dashboards.
 */
async function closeDeal(supabase: Supa, x: { orderId: string; dealId: string | null; total: number | null; companyId: string; contactId: string | null; account: string; orderNo: string; ownerId: string; accountType: string | null }): Promise<{ won: boolean; created: boolean }> {
  if (x.dealId) {
    const { data: d } = await supabase.from("deals").select("stage, value").eq("id", x.dealId).maybeSingle();
    if (!d) return { won: false, created: false };
    if (d.value == null && x.total != null) await supabase.from("deals").update({ value: x.total }).eq("id", x.dealId);
    if (d.stage === "won") return { won: true, created: false };
    const r = await moveDeal(x.dealId, "won");
    revalidatePath("/deals");
    return { won: !r.error, created: false };
  }
  const { data: deal, error } = await supabase.from("deals").insert({
    name: `Order ${x.orderNo} - ${x.account}`.slice(0, 200),
    kind: x.accountType === "customer" ? "reorder" : "new_account",
    stage: "won", value: x.total, expected_close: localDate(),
    company_id: x.companyId, contact_id: x.contactId, owner_id: x.ownerId,
    notes: "Created from a sales order sent to customer service.",
  }).select("id").single();
  if (error || !deal) return { won: false, created: false };
  await supabase.from("orders").update({ deal_id: deal.id }).eq("id", x.orderId);
  // Same as winning a deal on the board: the buyer becomes a client, the account a customer.
  if (x.contactId) await supabase.from("contacts").update({ status: "client" }).eq("id", x.contactId).in("status", ["prospect", "lead"]);
  await supabase.from("companies").update({ account_type: "customer" }).eq("id", x.companyId).eq("account_type", "prospect");
  revalidatePath("/deals"); revalidatePath("/"); revalidatePath("/insights");
  return { won: true, created: true };
}

/** The Excel sales order of an order already sent (the rep's email app fallback, or a copy for CS). */
export async function orderSheetFor(orderId: string): Promise<{ bytes: Uint8Array; name: string } | null> {
  await requireProfile();
  const supabase = await createClient();
  const { data: o } = await supabase.from("orders").select("*, profiles!orders_created_by_fkey(full_name, email), order_lines(*)").eq("id", orderId).is("deleted_at", null).maybeSingle();
  if (!o) return null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const lines = ((o.order_lines ?? []) as any[]).sort((a, b) => a.position - b.position).map((l) => ({
    product_id: l.product_id, sku: l.sku, description: l.description, pack: l.pack, qty: Number(l.qty), unit: l.unit,
    unit_price: l.unit_price == null ? null : Number(l.unit_price), amount: l.amount == null ? null : Number(l.amount), lbs: l.lbs == null ? null : Number(l.lbs),
    price_type: l.price_type ?? null, price_unit: l.price_unit ?? "case",
  }));
  const prof = Array.isArray(o.profiles) ? o.profiles[0] : o.profiles;
  const m = await mailInfo(supabase, o.company_id, o.contact_id, { name: prof?.full_name ?? "", email: prof?.email ?? null }, o.reference);
  if (!m) return null;
  m.info.date = o.order_date;
  const clean = {
    company_id: o.company_id, contact_id: o.contact_id, deal_id: o.deal_id, po_number: o.po_number, delivery_date: o.delivery_date, ship_to: o.ship_to, bill_to: o.bill_to,
    payment_terms: o.payment_terms, notes: o.notes, lines, total: o.total == null ? null : Number(o.total),
    total_cases: lines.reduce((a, l) => a + (l.unit === "case" ? l.qty : 0), 0),
    total_lbs: lines.every((l) => l.lbs != null) ? lines.reduce((a, l) => a + (l.lbs ?? 0), 0) : null,
    lbs_partial: lines.some((l) => l.lbs != null) && lines.some((l) => l.lbs == null),
    estimated: lines.some((l) => l.price_unit === "lb" && l.amount != null),
    fulfillment: (o.fulfillment === "pickup" || o.fulfillment === "delivery" ? o.fulfillment : null) as Fulfillment | null,
    warnings: [] as ReturnType<typeof moqWarnings>,
  };
  // The same minimum order warnings the email had, from today's catalog (bulk, pallet size) and rules.
  if (o.source === "crm" && lines.length) {
    const ids = lines.map((l) => l.product_id).filter((x): x is string => !!x);
    const [prods, rules] = await Promise.all([ids.length ? productRows(supabase, ids) : Promise.resolve([]), orderRules()]);
    const byId = new Map(prods.map((p) => [p.id as string, p]));
    clean.warnings = moqWarnings(lines.map((l) => { const p = l.product_id ? byId.get(l.product_id) : null; const pp = p?.cases_per_pallet == null ? null : Number(p.cases_per_pallet); return { description: l.description, sku: l.sku, qty: l.qty, bulk: p ? formatOf(p) === "bulk" : false, per_pallet: pp }; }), clean.fulfillment ?? defaultFulfillment(m.info.priceList), rules);
  }
  return { bytes: await orderWorkbook(clean, m.info), name: orderFileName(o.reference, m.info.account) };
}

/** Cancel an order written by mistake (the writer or a manager). It stays in the history, marked cancelled. */
export async function cancelOrder(id: string): Promise<{ ok?: true; error?: string }> {
  const me = await requireProfile();
  if (!canWrite(me)) return { error: "not allowed" };
  const supabase = await createClient();
  const { data, error } = await supabase.from("orders").update({ status: "cancelled", updated_at: new Date().toISOString() }).eq("id", id).select("company_id").maybeSingle();
  if (error) return { error: error.message };
  if (!data) return { error: "Solo quien lo envió, o un administrador, puede cancelarlo." };
  revalidatePath(`/companies/${data.company_id}`);
  return { ok: true };
}

/** Customer service confirmed the order (the rep marks it when CS replies). */
export async function confirmOrder(id: string): Promise<{ ok?: true; error?: string }> {
  const me = await requireProfile();
  if (!canWrite(me)) return { error: "not allowed" };
  const supabase = await createClient();
  const { data, error } = await supabase.from("orders").update({ status: "confirmed", updated_at: new Date().toISOString() }).eq("id", id).eq("status", "sent").select("company_id").maybeSingle();
  if (error) return { error: error.message };
  if (!data) return { error: "Solo quien lo envió, o un administrador, puede marcarlo." };
  revalidatePath(`/companies/${data.company_id}`);
  return { ok: true };
}

const upperKey = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();

/**
 * Manager/admin: load an order history file (Excel/CSV sales report). Accounts are matched by
 * customer code, then by name; loading the same file again replaces what it loaded before.
 */
export async function importOrders(orders: ImportedOrder[], fileName: string): Promise<{ created?: number; lines?: number; unmatched?: string[]; error?: string }> {
  const me = await requireProfile();
  if (!isManager(me)) return { error: "Solo un administrador puede cargar el historial de pedidos." };
  if (!orders.length) return { error: "No orders found in the file." };
  if (orders.length > 5000) return { error: "Son más de 5,000 pedidos. Divide el archivo por año." };
  const supabase = await createClient();
  const source = `import:${fileName.slice(0, 80)}`;
  const [{ data: cos }, { data: prods }] = await Promise.all([
    supabase.from("companies").select("id, name, customer_code").is("deleted_at", null).limit(20000),
    supabase.from("products").select("id, sku").limit(5000),
  ]);
  const byCode = new Map<string, string>(); const byName = new Map<string, string>();
  for (const c of cos ?? []) {
    if (c.customer_code) byCode.set(String(c.customer_code).toUpperCase(), c.id);
    if (!byName.has(upperKey(c.name))) byName.set(upperKey(c.name), c.id);
  }
  const bySku = new Map((prods ?? []).filter((p) => p.sku).map((p) => [String(p.sku).toUpperCase(), p.id as string]));
  const unmatched = new Set<string>();
  const { error: delErr } = await supabase.from("orders").delete().eq("source", source);
  if (delErr) return { error: /does not exist|schema cache/.test(delErr.message) ? "Run crm-import/20-orders.sql in Supabase first." : delErr.message };
  let created = 0, lines = 0;
  for (let i = 0; i < orders.length; i += 200) {
    const chunk = orders.slice(i, i + 200).map((o) => ({ o, cid: (o.code && byCode.get(o.code)) || byName.get(upperKey(o.customer)) || null }));
    for (const x of chunk) if (!x.cid) unmatched.add(o2name(x.o));
    const ok = chunk.filter((x) => x.cid);
    if (!ok.length) continue;
    const { data: rows, error } = await supabase.from("orders").insert(ok.map(({ o, cid }) => ({
      company_id: cid, kind: "invoice", order_date: o.date, reference: o.reference, ship_to: o.shipTo && upperKey(o.shipTo) !== upperKey(o.customer) ? o.shipTo : null,
      status: "invoiced", total: o.lines.some((l) => l.amount != null) ? Math.round(o.lines.reduce((a, l) => a + (l.amount ?? 0), 0) * 100) / 100 : null,
      source, created_by: me.id,
    }))).select("id");
    if (error || !rows) return { error: error?.message ?? "Could not save.", created };
    const lineRows = rows.flatMap((r, k) => ok[k].o.lines.map((l, j) => ({ order_id: r.id, position: j, product_id: (l.sku && bySku.get(l.sku.toUpperCase())) || null, sku: l.sku, description: l.description.slice(0, 200), qty: l.qty, unit: l.unit, unit_price: l.unit_price, amount: l.amount, lbs: l.lbs ?? null })));
    const { error: le } = await supabase.from("order_lines").insert(lineRows);
    if (le) return { error: le.message, created };
    created += rows.length; lines += lineRows.length;
  }
  revalidatePath("/companies");
  return { created, lines, unmatched: [...unmatched].sort().slice(0, 50) };
}

const o2name = (o: ImportedOrder) => (o.code ? `${o.customer} (${o.code})` : o.customer);

// ---------- Orders on hold (customer service can't enter them yet) ----------

const HOLD_SQL = "Run crm-import/22-order-holds.sql in Supabase first.";

/** Customer service (a manager or admin) puts a sent order on hold with its reasons; the rep gets an alert. */
export async function holdOrder(id: string, hold: Pick<OrderHold, "reasons" | "note">): Promise<{ ok?: true; error?: string }> {
  const me = await requireProfile();
  if (!isManager(me)) return { error: "Solo un administrador puede poner un pedido en espera." };
  const h = normalizeHold(hold, { source: "cs", by: me.full_name ?? me.email ?? null });
  if (!h) return { error: "Elige al menos un motivo, o escribe qué falta." };
  const supabase = await createClient();
  const { data, error } = await supabase.from("orders").update({ status: "held", hold: h, updated_at: new Date().toISOString() }).eq("id", id).in("status", ["sent", "confirmed", "held"]).select("company_id").maybeSingle();
  if (error) return { error: /hold/.test(error.message) ? HOLD_SQL : error.message };
  if (!data) return { error: "Solo un pedido enviado se puede poner en espera." };
  revalidatePath(`/companies/${data.company_id}`); revalidatePath("/alerts");
  return { ok: true };
}

/** The hold is solved: the order goes back to "sent" (customer service enters it). Managers only. */
export async function releaseHold(id: string): Promise<{ ok?: true; error?: string }> {
  const me = await requireProfile();
  if (!isManager(me)) return { error: "Solo un administrador puede liberar un pedido en espera." };
  const supabase = await createClient();
  const { data, error } = await supabase.from("orders").update({ status: "sent", updated_at: new Date().toISOString() }).eq("id", id).eq("status", "held").select("company_id").maybeSingle();
  if (error) return { error: error.message };
  if (!data) return { error: "Este pedido no está en espera." };
  revalidatePath(`/companies/${data.company_id}`); revalidatePath("/alerts");
  return { ok: true };
}

/** The rep sent the reply to the customer: the alert stops asking, the hold stays until customer service releases it. */
export async function markHoldReplied(id: string): Promise<{ ok?: true; error?: string }> {
  const me = await requireProfile();
  if (!canWrite(me)) return { error: "not allowed" };
  const supabase = await createClient();
  const { data: o } = await supabase.from("orders").select("company_id, hold, status").eq("id", id).maybeSingle();
  if (!o || o.status !== "held" || !o.hold) return { error: "Este pedido no está en espera." };
  const { data, error } = await supabase.from("orders").update({ hold: { ...(o.hold as object), replied_at: new Date().toISOString(), replied_by: me.full_name ?? me.email }, updated_at: new Date().toISOString() }).eq("id", id).select("id").maybeSingle();
  if (error) return { error: error.message };
  if (!data) return { error: "Solo quien lo envió, o un administrador, puede marcarlo." };
  revalidatePath(`/companies/${o.company_id}`); revalidatePath("/alerts");
  return { ok: true };
}

/**
 * Admin: load the order desk's daily holds file (backend tools/crm_holds.js). Each entry is matched
 * to a CRM order by SO number, or by PO number + customer code; only orders sent from the CRM and
 * not yet confirmed, invoiced or cancelled are held. Returns what matched and what didn't.
 */
export async function loadDeskHolds(json: unknown): Promise<{ held?: number; unmatched?: string[]; skipped?: number; error?: string }> {
  const me = await requireProfile();
  if (me.role !== "admin") return { error: "Solo un administrador puede cargar este archivo." };
  const { holds, skipped } = parseDeskHolds(json);
  if (!holds.length) return { error: "No holds found in that file.", skipped };
  const supabase = await createClient();
  const { data: open, error } = await supabase.from("orders").select("id, reference, po_number, company_id, companies(customer_code)").eq("source", "crm").in("status", ["sent", "held"]).is("deleted_at", null).limit(5000);
  if (error) return { error: error.message };
  const bySo = new Map<string, { id: string; company_id: string }>(); const byPo = new Map<string, { id: string; company_id: string }>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const o of (open ?? []) as any[]) {
    if (o.reference) bySo.set(String(o.reference).toUpperCase(), o);
    const code = (Array.isArray(o.companies) ? o.companies[0] : o.companies)?.customer_code;
    if (o.po_number && code) byPo.set(`${String(o.po_number).toUpperCase()}|${String(code).toUpperCase()}`, o);
  }
  let held = 0; const unmatched: string[] = []; const touched = new Set<string>();
  for (const d of holds) {
    const o = (d.so && bySo.get(d.so.toUpperCase())) || (d.po && d.customerCode && byPo.get(`${d.po.toUpperCase()}|${d.customerCode}`)) || null;
    if (!o) { unmatched.push(d.so ?? `PO ${d.po} (${d.customerCode})`); continue; }
    const { error: e } = await supabase.from("orders").update({ status: "held", hold: d.hold, updated_at: new Date().toISOString() }).eq("id", o.id);
    if (e) return { error: /hold/.test(e.message) ? HOLD_SQL : e.message, held };
    held++; touched.add(o.company_id);
  }
  for (const c of touched) revalidatePath(`/companies/${c}`);
  revalidatePath("/alerts");
  return { held, unmatched: unmatched.slice(0, 50), skipped };
}
