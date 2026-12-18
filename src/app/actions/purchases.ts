"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/session";

const CHANNELS = ["web", "instagram", "whatsapp", "facebook", "popup", "store", "other"];
const STATUSES = ["done", "in_progress", "to_ship", "to_receive", "waiting_payment", "wanted", "on_hold", "cancelled"];

/** Log what a consumer bought, for loyalty and reactivation. */
export async function addPurchase(form: FormData) {
  const me = await requireProfile();
  if (me.role === "viewer") return { error: "Solo lectura." };
  const contactId = String(form.get("contact_id") ?? "");
  const items = String(form.get("items") ?? "").trim().slice(0, 500);
  if (!contactId || !items) return { error: "Escribe qué compró." };
  const channel = String(form.get("channel") ?? "web");
  const num = (k: string) => { const raw = String(form.get(k) ?? "").replace(/[^\d.,]/g, "").replace(",", "."); const n = raw ? Number(raw) : null; return n != null && Number.isFinite(n) ? n : null; };
  const total = num("total");
  const cost = num("cost");
  const status = String(form.get("status") ?? "done");
  const text = (k: string, max: number) => String(form.get(k) ?? "").trim().slice(0, max) || null;
  const supabase = await createClient();
  const { error } = await supabase.from("purchases").insert({
    contact_id: contactId,
    items,
    channel: CHANNELS.includes(channel) ? channel : "other",
    total,
    cost,
    status: STATUSES.includes(status) ? status : "done",
    origin: text("origin", 60),
    payment_method: text("payment_method", 60),
    purchased_on: String(form.get("purchased_on") || "") || undefined,
    delivery_zone: text("delivery_zone", 60),
    delivery_fee: num("delivery_fee"),
  });
  if (error) return { error: error.message };
  revalidatePath(`/contacts/${contactId}`);
  revalidatePath("/ventas");
  revalidatePath("/utilidad");
  return { ok: true };
}

/** Change a sale's status (to ship → done...) from the contact page. */
export async function setPurchaseStatus(id: string, contactId: string, status: string) {
  const me = await requireProfile();
  if (me.role === "viewer") return { error: "Solo lectura." };
  if (!STATUSES.includes(status)) return { error: "Estado no válido." };
  const supabase = await createClient();
  const { error } = await supabase.from("purchases").update({ status, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) return { error: error.message };
  revalidatePath(`/contacts/${contactId}`);
  revalidatePath("/ventas");
  revalidatePath("/utilidad");
  return { ok: true };
}

export async function deletePurchase(id: string, contactId: string) {
  const supabase = await createClient();
  const { error } = await supabase.from("purchases").delete().eq("id", id);
  if (error) return { error: error.message };
  revalidatePath(`/contacts/${contactId}`);
  return { ok: true };
}
