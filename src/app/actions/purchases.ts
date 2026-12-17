"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/session";

const CHANNELS = ["web", "instagram", "whatsapp", "popup", "store", "other"];

/** Log what a consumer bought, for loyalty and reactivation. */
export async function addPurchase(form: FormData) {
  const me = await requireProfile();
  if (me.role === "viewer") return { error: "Solo lectura." };
  const contactId = String(form.get("contact_id") ?? "");
  const items = String(form.get("items") ?? "").trim().slice(0, 500);
  if (!contactId || !items) return { error: "Escribe qué compró." };
  const channel = String(form.get("channel") ?? "web");
  const totalRaw = String(form.get("total") ?? "").replace(/[^\d.,]/g, "").replace(",", ".");
  const total = totalRaw ? Number(totalRaw) : null;
  const supabase = await createClient();
  const { error } = await supabase.from("purchases").insert({
    contact_id: contactId,
    items,
    channel: CHANNELS.includes(channel) ? channel : "other",
    total: total != null && Number.isFinite(total) ? total : null,
    purchased_on: String(form.get("purchased_on") || "") || undefined,
  });
  if (error) return { error: error.message };
  revalidatePath(`/contacts/${contactId}`);
  return { ok: true };
}

export async function deletePurchase(id: string, contactId: string) {
  const supabase = await createClient();
  const { error } = await supabase.from("purchases").delete().eq("id", id);
  if (error) return { error: error.message };
  revalidatePath(`/contacts/${contactId}`);
  return { ok: true };
}
