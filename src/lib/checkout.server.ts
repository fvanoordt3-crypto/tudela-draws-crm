import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { amounts, boletaProblems, boletaXml, limaNow, summaryId, summaryXml, sunatFileName, type Emitter, type TaxMode, type Buyer } from "@/lib/boleta";
import { getStatus, sendSummary, sign, type Env } from "@/lib/sunat.server";

/**
 * What happens when Bruno or María Pía press "Confirmar pago" (iPad checkout or Pedidos):
 * 1. the sale goes into Ventas (one row per product, through the same import the Excel uses, so the
 *    customer becomes a contact and nothing is counted twice), 2. stock goes down,
 * 3. the order is marked paid, 4. the boleta is issued and signed (if SUNAT is set up).
 * The boleta reaches SUNAT later in the daily summary (sendDailySummaries).
 */

type Order = {
  id: string; token: string; number: number; status: string; source: string; customer_name: string; doc_type: string; doc_number: string | null;
  email: string | null; phone: string | null; district: string | null; address: string | null; delivery: string; delivery_fee: number;
  payment_method: string | null; total: number; notes: string | null;
};
type Line = { position: number; product_id: string | null; sku: string | null; name: string; variant: string | null; qty: number; unit_price: number; amount: number };

const PAY: Record<string, string> = { yape: "Yape", plin: "Plin", transferencia: "Transferencia", efectivo: "Efectivo", tarjeta: "Tarjeta" };
const ORIGIN: Record<string, string> = { web: "Web (link de pago)", store: "Tienda / feria (iPad)", whatsapp: "WhatsApp", instagram: "Instagram", facebook: "Facebook", other: "Otro" };

export async function sunatEnv(supabase: SupabaseClient): Promise<Env> {
  const { data } = await supabase.from("app_settings").select("value").eq("key", "sunat_env").maybeSingle();
  return data?.value === "prod" ? "prod" : "beta";
}

export async function confirmOrder(supabase: SupabaseClient, orderId: string, userId: string, payment?: string | null) {
  const { data: order } = await supabase.from("shop_orders").select("*").eq("id", orderId).maybeSingle<Order>();
  if (!order) return { error: "No encontré el pedido." };
  if (order.status === "paid") return { error: "Este pedido ya estaba pagado." };
  if (order.status === "cancelled") return { error: "Este pedido está anulado." };
  const { data: lines } = await supabase.from("shop_order_lines").select("*").eq("order_id", orderId).order("position");
  const items = (lines ?? []) as Line[];
  if (!items.length) return { error: "El pedido no tiene productos." };
  const method = payment || order.payment_method;

  // Costs, so Utilidad counts the profit of this sale.
  const ids = items.map((l) => l.product_id).filter(Boolean) as string[];
  const { data: prods } = ids.length ? await supabase.from("products").select("id, unit_cost, stock").in("id", ids) : { data: [] };
  const byId = new Map((prods ?? []).map((p) => [p.id as string, p as { id: string; unit_cost: number | null; stock: number | null }]));
  const today = limaNow().date;
  const rows = items.map((l) => ({
    ref: `PEDIDO-${order.number}-${l.position}`,
    name: order.customer_name, phone: order.phone ?? "", email: order.email ?? "", dni: order.doc_type === "1" ? order.doc_number ?? "" : "",
    city: order.district ?? "", address: order.address ?? "",
    items: `${l.qty} ${l.name}${l.variant ? ` (${l.variant})` : ""}`, product: l.name, sku: l.sku ?? "", qty: l.qty,
    total: l.amount, cost: l.product_id && byId.get(l.product_id)?.unit_cost != null ? Number(byId.get(l.product_id)!.unit_cost) * l.qty : null,
    date: today, channel: order.source === "store" ? "store" : order.source, payment: method ? PAY[method] ?? method : "",
    origin: ORIGIN[order.source] ?? order.source, status: "done",
    delivery: order.delivery === "pickup" ? "Recojo" : `Delivery ${order.district ?? ""}`.trim(),
  }));
  const { data: run, error } = await supabase.rpc("import_sales", { p_file: `Pedido #${order.number}`, p_rows: rows });
  if (error) return { error: error.message };
  const runId = (run as { run_id?: string } | null)?.run_id;
  if (runId && order.delivery_fee > 0) {
    const { data: first } = await supabase.from("purchases").select("id").eq("run_id", runId).order("created_at").limit(1).maybeSingle();
    if (first) await supabase.from("purchases").update({ delivery_fee: order.delivery_fee }).eq("id", first.id);
  }
  // Stock down.
  for (const l of items) {
    const p = l.product_id ? byId.get(l.product_id) : null;
    if (p) await supabase.from("products").update({ stock: Math.max((p.stock ?? 0) - l.qty, 0) }).eq("id", p.id);
  }
  const { data: buyer } = runId ? await supabase.from("purchases").select("contact_id").eq("run_id", runId).limit(1).maybeSingle() : { data: null };
  await supabase.from("shop_orders").update({ status: "paid", paid_at: new Date().toISOString(), paid_by: userId, payment_method: method, contact_id: buyer?.contact_id ?? null, updated_at: new Date().toISOString() }).eq("id", orderId);

  const boleta = await issueBoleta(supabase, order, items);
  return { ok: true, token: order.token, boleta };
}

/** Issue (number + sign) the boleta of a paid order. Returns a note when SUNAT is not set up yet. */
export async function issueBoleta(supabase: SupabaseClient, order: Order, items: Line[]): Promise<{ id?: string; label?: string; error?: string }> {
  const env = await sunatEnv(supabase);
  const { data: cfg } = await supabase.rpc("sunat_signing", { p_env: env });
  const c = cfg as (Emitter & { serie: string; cert_pem: string | null; key_pem: string | null }) | null;
  if (!c?.ruc) return { error: "Boleta pendiente: falta configurar SUNAT (Pedidos › Configuración SUNAT)." };
  if (!c.cert_pem || !c.key_pem) return { error: "Boleta pendiente: falta el certificado digital (Pedidos › Configuración SUNAT)." };
  const lines = items.map((l) => ({ code: l.sku, name: `${l.name}${l.variant ? ` ${l.variant}` : ""}`, qty: l.qty, unit_price: Number(l.unit_price) }));
  if (order.delivery_fee > 0) lines.push({ code: "DELIVERY", name: "Servicio de delivery", qty: 1, unit_price: Number(order.delivery_fee) });
  const buyer: Buyer = { name: order.customer_name, doc_type: (order.doc_number ? order.doc_type : "0") as Buyer["doc_type"], doc_number: order.doc_number };
  const mode = (c.tax_mode ?? "gravado") as TaxMode;
  const problems = boletaProblems({ buyer, lines }, mode);
  if (problems.length) return { error: problems.join(" ") };
  const a = amounts(lines, mode);
  const { data: res } = await supabase.rpc("reserve_boleta", { p_env: env, p: { order_id: order.id, customer_name: buyer.name, doc_type: buyer.doc_type, doc_number: buyer.doc_number ?? "", email: order.email ?? "", gravada: a.value, igv: a.igv, total: a.total } });
  const r = res as { id?: string; serie?: string; numero?: number; issue_date?: string; error?: string } | null;
  if (!r?.id) return { error: r?.error ?? "No se pudo numerar la boleta." };
  const xml = boletaXml({ serie: r.serie!, numero: r.numero!, issue_date: r.issue_date!, issue_time: limaNow().time, emitter: { ...c, tax_mode: mode }, buyer, lines });
  try {
    const signed = sign(xml, c.key_pem, c.cert_pem);
    await supabase.from("boletas").update({ xml: signed.xml, hash: signed.hash }).eq("id", r.id);
  } catch (e) {
    await supabase.from("boletas").update({ xml, sunat_message: `No se pudo firmar: ${(e as Error).message}` }).eq("id", r.id);
    return { id: r.id, label: `${r.serie}-${r.numero}`, error: "La boleta se numeró pero no se pudo firmar: revisa el certificado." };
  }
  return { id: r.id, label: `${r.serie}-${r.numero}` };
}

/** Send every signed boleta not yet sent, one daily summary per issue date. */
export async function sendDailySummaries(supabase: SupabaseClient) {
  const env = await sunatEnv(supabase);
  const { data: cfg } = await supabase.rpc("sunat_signing", { p_env: env });
  const c = cfg as (Emitter & { sol_user: string | null; sol_password: string | null; cert_pem: string | null; key_pem: string | null }) | null;
  if (!c?.ruc || !c.cert_pem || !c.key_pem) return { error: "Falta configurar SUNAT." };
  if (env === "prod" && (!c.sol_user || !c.sol_password)) return { error: "Falta el usuario SOL secundario para enviar a SUNAT." };
  const { data: pending } = await supabase.from("boletas").select("id, serie, numero, issue_date, customer_name, doc_type, doc_number, gravada, igv, total, hash")
    .eq("env", env).eq("status", "pending").neq("xml", "").not("hash", "is", null).order("issue_date").order("numero").limit(500);
  if (!pending?.length) return { ok: true, sent: 0 };
  const byDate = new Map<string, typeof pending>();
  for (const b of pending) byDate.set(b.issue_date, [...(byDate.get(b.issue_date) ?? []), b]);
  const today = limaNow().date;
  const results: string[] = [];
  for (const [date, list] of byDate) {
    const { count } = await supabase.from("boleta_summaries").select("id", { count: "exact", head: true }).eq("env", env).like("file_name", `%RC-${today.replace(/-/g, "")}-%`);
    const id = summaryId(today, (count ?? 0) + 1);
    const fileName = sunatFileName(c.ruc, id);
    const xml = summaryXml({ emitter: c, id, reference_date: date, issue_date: today, lines: list.map((b) => ({ serie: b.serie, numero: b.numero, buyer: { name: b.customer_name, doc_type: b.doc_type as Buyer["doc_type"], doc_number: b.doc_number }, value: Number(b.gravada), igv: Number(b.igv), total: Number(b.total) })) });
    const signed = sign(xml, c.key_pem, c.cert_pem);
    const sent = await sendSummary({ env, ruc: c.ruc, sol_user: c.sol_user, sol_password: c.sol_password }, fileName, signed.xml);
    const { data: summary } = await supabase.from("boleta_summaries").insert({ env, file_name: fileName, reference_date: date, ticket: sent.ticket ?? null, status: sent.ticket ? "sent" : "error", sunat_message: sent.error ?? null }).select("id").single();
    if (sent.ticket && summary) await supabase.from("boletas").update({ status: "sent", summary_id: summary.id }).in("id", list.map((b) => b.id));
    results.push(sent.ticket ? `${list.length} boleta(s) del ${date}: enviadas (ticket ${sent.ticket})` : `${date}: SUNAT respondió "${sent.error}"`);
  }
  return { ok: true, sent: pending.length, results };
}

/** Ask SUNAT how the sent summaries went, and mark their boletas accepted or rejected. */
export async function checkSummaries(supabase: SupabaseClient) {
  const env = await sunatEnv(supabase);
  const { data: cfg } = await supabase.rpc("sunat_signing", { p_env: env });
  const c = cfg as { ruc: string; sol_user: string | null; sol_password: string | null } | null;
  if (!c?.ruc) return { error: "Falta configurar SUNAT." };
  const { data: open } = await supabase.from("boleta_summaries").select("id, ticket").eq("env", env).eq("status", "sent").not("ticket", "is", null).limit(20);
  let done = 0;
  for (const s of open ?? []) {
    const st = await getStatus({ env, ruc: c.ruc, sol_user: c.sol_user, sol_password: c.sol_password }, s.ticket!);
    if (st.error || st.code === "98") continue;
    const ok = st.accepted === true;
    await supabase.from("boleta_summaries").update({ status: ok ? "accepted" : "rejected", sunat_code: st.code ?? null, sunat_message: st.message ?? null, cdr_base64: st.cdr ?? null }).eq("id", s.id);
    await supabase.from("boletas").update({ status: ok ? "accepted" : "rejected", sunat_message: st.message ?? null }).eq("summary_id", s.id);
    done++;
  }
  return { ok: true, checked: done };
}
