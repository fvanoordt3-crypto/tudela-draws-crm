"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/session";
import { checkSummaries, confirmOrder, sendDailySummaries } from "@/lib/checkout.server";
import { getAccessToken, isConnection } from "@/lib/oauth";
import { sendViaMailbox } from "@/lib/mailbox-send";
import { feeFor, zoneOf, zonesWith } from "@/lib/delivery";
import { anonDb } from "@/lib/booking.server";

/** What the checkout screens send: the customer, the products and how they pay. */
export type CheckoutInput = {
  name: string; doc_type?: string; doc_number?: string; email: string; phone?: string;
  district?: string; address?: string; delivery?: "delivery" | "pickup"; payment_method?: string; notes?: string;
  source?: string; lines: { product_id: string; qty: number; variant?: string }[];
};

/** Delivery fee from the district (Lima zones as % of the order). Provinces: 0 here, the team adds the courier cost. */
async function deliveryFee(input: CheckoutInput) {
  if (input.delivery === "pickup" || !input.district) return { fee: 0, zone: null as string | null };
  const supabase = anonDb();
  const { data } = await supabase.rpc("shop_catalog");
  const cat = data as { delivery_pcts?: string | null; products?: { id: string; price: number }[] } | null;
  const price = new Map((cat?.products ?? []).map((p) => [p.id, Number(p.price)]));
  const itemsTotal = input.lines.reduce((s, l) => s + (price.get(l.product_id) ?? 0) * Math.max(1, Math.min(50, l.qty)), 0);
  const zone = zoneOf(input.district, zonesWith(cat?.delivery_pcts));
  return { fee: feeFor(itemsTotal, zone) ?? 0, zone: zone?.name ?? null };
}

/** Customer's own order from the public link (/tienda). No sign-in. */
export async function createWebOrder(input: CheckoutInput) {
  const supabase = anonDb();
  const { fee, zone } = await deliveryFee(input);
  const { data, error } = await supabase.rpc("shop_create_order", { p: { ...input, source: input.source || "web", delivery_fee: fee, delivery_zone: zone } });
  if (error) return { error: error.message };
  return data as { ok?: boolean; token?: string; error?: string };
}

/** In the store or a feria, on the iPad: the order is made and goes straight to payment. */
export async function createStoreOrder(input: CheckoutInput) {
  const me = await requireProfile();
  if (me.role === "viewer") return { error: "Solo lectura." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("shop_create_order", { p: { ...input, source: "store", delivery: "pickup", delivery_fee: 0 } });
  if (error) return { error: error.message };
  const r = data as { ok?: boolean; token?: string; error?: string };
  if (!r?.token) return { error: r?.error ?? "No se pudo crear el pedido." };
  const { data: o } = await supabase.from("shop_orders").select("id, total, number").eq("token", r.token).single();
  return { ok: true, token: r.token, id: o?.id as string, total: Number(o?.total ?? 0), number: o?.number as number };
}

async function baseUrl() {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "tudela-draws-crm.fvanoordt3.workers.dev";
  return `${host.startsWith("localhost") ? "http" : "https"}://${host}`;
}

/** Email the boleta link from the signed-in person's own Gmail/Outlook. Best effort. */
async function emailBoleta(token: string) {
  const supabase = await createClient();
  const { data: o } = await supabase.from("shop_orders").select("customer_name, email, number").eq("token", token).maybeSingle();
  if (!o?.email) return "El cliente no dejó correo.";
  const a = await getAccessToken(supabase);
  if (!a || !isConnection(a) || !a.canSend) return "Para enviar la boleta por correo, conecta tu Gmail en Configuración. El cliente puede escanear el QR.";
  const link = `${await baseUrl()}/pedido/${token}`;
  const first = String(o.customer_name).split(" ")[0];
  const text = `Hola ${first},\n\n¡Gracias por tu compra en Tudela Draws! Aquí está tu boleta electrónica (pedido #${o.number}):\n${link}\n\nTodas las vibras,\nTudela Draws`;
  const html = `<p>Hola ${first},</p><p>¡Gracias por tu compra en Tudela Draws! Aquí está tu boleta electrónica (pedido #${o.number}):</p><p><a href="${link}">Ver y descargar mi boleta</a></p><p>Todas las vibras,<br>Tudela Draws</p>`;
  const r = await sendViaMailbox({ provider: a.provider, email: a.email || "", token: a.token }, { to: o.email, subject: `Tu boleta de Tudela Draws (pedido #${o.number})`, html, text, fromName: "Tudela Draws" });
  return r.ok ? null : r.error ?? "No se pudo enviar el correo.";
}

/** "Confirmar pago": sale + contact + stock + boleta, then the boleta goes to the customer's email. */
export async function confirmPayment(orderId: string, payment?: string) {
  const me = await requireProfile();
  if (me.role !== "admin" && me.role !== "manager") return { error: "Solo Bruno o María Pía pueden confirmar pagos." };
  const supabase = await createClient();
  const r = await confirmOrder(supabase, orderId, me.id, payment);
  if ("error" in r && r.error && !("ok" in r)) return { error: r.error };
  const ok = r as { ok: true; token: string; boleta: { id?: string; label?: string; error?: string } };
  const mailNote = ok.boleta.id && !ok.boleta.error ? await emailBoleta(ok.token) : null;
  revalidatePath("/pedidos");
  revalidatePath("/ventas");
  return { ok: true, token: ok.token, boleta: ok.boleta.label ?? null, note: [ok.boleta.error, mailNote].filter(Boolean).join(" ") || null };
}

export async function cancelOrder(orderId: string) {
  const me = await requireProfile();
  if (me.role === "viewer") return { error: "Solo lectura." };
  const supabase = await createClient();
  const { error } = await supabase.from("shop_orders").update({ status: "cancelled", updated_at: new Date().toISOString() }).eq("id", orderId).neq("status", "paid");
  if (error) return { error: error.message };
  revalidatePath("/pedidos");
  return { ok: true };
}

export async function sendSummariesNow() {
  const me = await requireProfile();
  if (me.role !== "admin") return { error: "Solo un administrador." };
  const r = await sendDailySummaries(await createClient());
  revalidatePath("/pedidos");
  return r;
}

export async function checkSummariesNow() {
  const me = await requireProfile();
  if (me.role !== "admin") return { error: "Solo un administrador." };
  const r = await checkSummaries(await createClient());
  revalidatePath("/pedidos");
  return r;
}

/** Emitter, certificate (already turned into PEM in the browser) and SOL user. */
export async function saveSunatSettings(env: "beta" | "prod", fields: Record<string, string>) {
  const me = await requireProfile();
  if (me.role !== "admin") return { error: "Solo un administrador." };
  const supabase = await createClient();
  if (!/^[12]0\d{9}$/.test(fields.ruc ?? "")) return { error: "El RUC debe tener 11 dígitos y empezar con 10 o 20." };
  if (!fields.business_name?.trim()) return { error: "Falta la razón social (el nombre tal como figura en SUNAT)." };
  const { data, error } = await supabase.rpc("sunat_save_settings", { p_env: env, p: fields });
  if (error) return { error: error.message };
  if (fields.active_env === "beta" || fields.active_env === "prod")
    await supabase.from("app_settings").upsert({ key: "sunat_env", value: fields.active_env, updated_by: me.id, updated_at: new Date().toISOString() });
  revalidatePath("/pedidos");
  return data as { ok?: boolean; error?: string };
}

/** How customers pay: bank account text, Yape number, and the Yape / Plin QR pictures (uploaded to the shop bucket). */
export async function savePaySettings(fields: { pay_bank?: string; pay_yape_number?: string; pay_yape_qr?: string; pay_plin_qr?: string }) {
  const me = await requireProfile();
  if (me.role !== "admin") return { error: "Solo un administrador." };
  const supabase = await createClient();
  const rows = Object.entries(fields).filter(([, v]) => v !== undefined).map(([key, value]) => ({ key, value: String(value).slice(0, 500), updated_by: me.id, updated_at: new Date().toISOString() }));
  const { error } = await supabase.from("app_settings").upsert(rows);
  if (error) return { error: error.message };
  revalidatePath("/pedidos");
  revalidatePath("/caja");
  return { ok: true };
}
