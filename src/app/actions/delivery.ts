"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/session";
import { ZONES } from "@/lib/delivery";

/** Save the delivery % of each zone, in the order of ZONES (src/lib/delivery.ts). */
export async function saveDeliveryPcts(pcts: number[]) {
  const me = await requireProfile();
  if (me.role !== "admin") return { error: "Solo un administrador puede cambiar el delivery." };
  const clean = ZONES.map((_, i) => Math.min(100, Math.max(0, Math.round((Number(pcts[i]) || 0) * 10) / 10)));
  const supabase = await createClient();
  const { error } = await supabase.from("app_settings").upsert({ key: "delivery_pcts", value: clean.join(","), updated_by: me.id, updated_at: new Date().toISOString() });
  if (error) return { error: error.message };
  revalidatePath("/ventas");
  return { ok: true };
}
