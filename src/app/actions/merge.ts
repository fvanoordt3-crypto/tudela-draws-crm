"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireProfile, isManager } from "@/lib/session";

/**
 * Combine two records of the same person into one (the older one stays).
 * The database function fills every empty field of the one that stays with the other's data,
 * joins tags and extra details, moves purchases, activities, tasks and deals, and archives the other.
 */
export async function mergeContacts(a: string, b: string): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const me = await requireProfile();
  if (!isManager(me)) return { ok: false, error: "Solo un administrador puede combinar contactos." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("merge_contacts", { p_a: a, p_b: b });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/data-health");
  revalidatePath("/contacts");
  return { ok: true, id: data as string };
}
