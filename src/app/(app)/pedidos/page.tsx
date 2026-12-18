import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/session";
import { OrdersList, BoletasPanel, PaySettings, SunatSettings, ShopLink } from "./parts";

// Orders from the checkout link and the iPad, the boletas, and the settings to charge and to invoice.
export const dynamic = "force-dynamic";

export default async function PedidosPage() {
  const me = await requireProfile();
  const supabase = await createClient();
  const admin = me.role === "admin";
  const [{ data: orders }, { data: boletas }, { data: summaries }, { data: settings }, { data: sunat }] = await Promise.all([
    supabase.from("shop_orders").select("id, token, number, status, source, customer_name, email, phone, district, delivery, total, payment_method, voucher_path, created_at, shop_order_lines(name, variant, qty, amount)").order("created_at", { ascending: false }).limit(100),
    supabase.from("boletas").select("id, env, serie, numero, issue_date, customer_name, total, status, sunat_message, order_id").order("created_at", { ascending: false }).limit(100),
    supabase.from("boleta_summaries").select("id, env, file_name, ticket, status, sunat_message, created_at").order("created_at", { ascending: false }).limit(10),
    supabase.from("app_settings").select("key, value").in("key", ["pay_bank", "pay_yape_number", "pay_yape_qr", "pay_plin_qr", "sunat_env"]),
    admin ? supabase.rpc("sunat_settings") : Promise.resolve({ data: null }),
  ]);
  const s = Object.fromEntries((settings ?? []).map((r) => [r.key, r.value as string]));
  const paths = (orders ?? []).map((o) => o.voucher_path).filter(Boolean) as string[];
  const { data: signed } = paths.length ? await supabase.storage.from("vouchers").createSignedUrls(paths, 3600) : { data: [] };
  const voucherUrl = Object.fromEntries((signed ?? []).map((x) => [x.path, x.signedUrl]));
  const env = s.sunat_env === "prod" ? "prod" : "beta";
  return (
    <div className="mx-auto max-w-5xl space-y-8 p-4">
      <div>
        <h1 className="text-2xl font-semibold">Pedidos</h1>
        <p className="text-sm text-stone-500">Pedidos del link de la tienda y de la Caja (iPad). Al confirmar el pago se registran la venta y el cliente, baja el stock y sale la boleta.</p>
      </div>
      <ShopLink />
      <OrdersList orders={(orders ?? []).map((o) => ({ ...o, voucher_url: o.voucher_path ? voucherUrl[o.voucher_path] ?? null : null })) as never} canConfirm={admin || me.role === "manager"} />
      <BoletasPanel boletas={(boletas ?? []) as never} summaries={(summaries ?? []) as never} env={env} admin={admin} />
      {admin && <PaySettings initial={{ bank: s.pay_bank ?? "", yapeNumber: s.pay_yape_number ?? "", yapeQr: s.pay_yape_qr ?? "", plinQr: s.pay_plin_qr ?? "" }} />}
      {admin && <SunatSettings env={env} saved={(sunat ?? {}) as never} />}
    </div>
  );
}
