import type { createClient } from "@/lib/supabase/server";
import type { OrderRow } from "@/lib/orders";

type Supa = Awaited<ReturnType<typeof createClient>>;

/** An account's orders, invoices and year totals, newest first. ready=false until SQL 20 is run. */
export async function loadOrders(supabase: Supa, companyId: string): Promise<{ rows: OrderRow[]; ready: boolean }> {
  const q = (lineCols: string, hold = ", hold, desk_status, desk") => supabase
    .from("orders")
    .select(`id, kind, contact_id, order_date, reference, po_number, ship_to, delivery_date, bill_to, payment_terms, deal_id, status, notes, total, sent_to, source, created_by${hold}, profiles!orders_created_by_fkey(full_name), order_lines(${lineCols})`)
    .eq("company_id", companyId)
    .is("deleted_at", null)
    .order("order_date", { ascending: false })
    .limit(300);
  const base = "product_id, sku, description, pack, qty, unit, unit_price, amount, lbs, position";
  let { data, error } = await q(`${base}, price_type, price_unit`);
  // Before 20261223000000_order_desk_link.sql the orders have no order desk result.
  if (error && /desk/.test(error.message)) ({ data, error } = await q(`${base}, price_type, price_unit`, ", hold"));
  // Before crm-import/21-order-prices.sql the lines have no Regular/Promotion or price unit.
  if (error && /price_type|price_unit/.test(error.message)) ({ data, error } = await q(base));
  // Before crm-import/22-order-holds.sql the orders have no hold.
  if (error && /hold/.test(error.message)) ({ data, error } = await q(`${base}, price_type, price_unit`, ""));
  if (error && /price_type|price_unit/.test(error.message)) ({ data, error } = await q(base, ""));
  if (error) return { rows: [], ready: !/does not exist|schema cache|relationship/i.test(error.message) };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows = ((data ?? []) as any[]).map((o) => ({
    id: o.id, kind: o.kind, order_date: o.order_date, reference: o.reference, po_number: o.po_number, ship_to: o.ship_to,
    delivery_date: o.delivery_date, bill_to: o.bill_to, payment_terms: o.payment_terms, deal_id: o.deal_id, status: o.status, notes: o.notes, total: o.total == null ? null : Number(o.total),
    sent_to: o.sent_to, source: o.source, created_by: o.created_by as string | null, contact_id: o.contact_id ?? null, hold: o.hold ?? null,
    desk_status: o.desk_status ?? null, desk: o.desk ?? null,
    created_by_name: (Array.isArray(o.profiles) ? o.profiles[0]?.full_name : o.profiles?.full_name) ?? null,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    lines: ((o.order_lines ?? []) as any[]).sort((a, b) => a.position - b.position).map((l) => ({
      product_id: l.product_id, sku: l.sku, description: l.description, pack: l.pack, qty: Number(l.qty), unit: l.unit,
      unit_price: l.unit_price == null ? null : Number(l.unit_price), amount: l.amount == null ? null : Number(l.amount), lbs: l.lbs == null ? null : Number(l.lbs),
      price_type: l.price_type ?? null, price_unit: l.price_unit ?? null,
    })),
  }));
  return { rows, ready: true };
}
