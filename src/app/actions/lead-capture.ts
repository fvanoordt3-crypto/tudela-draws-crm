"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/session";

/** New secret for the store and website links (the old links stop working at once). Admins only. */
export async function rotateLeadKey(): Promise<{ ok: boolean; error?: string }> {
  const me = await requireProfile();
  if (me.role !== "admin") return { ok: false, error: "Solo administradores." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("rotate_lead_capture_key");
  if (error) return { ok: false, error: error.message };
  revalidatePath("/team");
  return { ok: true };
}
