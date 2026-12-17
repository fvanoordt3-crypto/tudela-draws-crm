"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { isManager, requireProfile } from "@/lib/session";
import { PROVINCES } from "@/lib/provinces";

const CODES = new Set(PROVINCES.map((p) => p.code));

/**
 * Save where each customer sells (the states its products reach), from the coverage sheet the admin
 * or a manager uploads on the Map page. Kept on the account: custom.states_served (+ date and file).
 * Customers not in the file keep what they had.
 */
export async function saveSalesReach(rows: { companyId: string; states: string[] }[], file: string) {
  const me = await requireProfile();
  if (!isManager(me)) return { error: "Solo un administrador puede cambiar dónde vendemos." };
  const clean = rows
    .map((r) => ({ id: String(r.companyId), states: [...new Set(r.states.map((s) => String(s).toUpperCase()))].filter((s) => CODES.has(s)) }))
    .filter((r) => /^[0-9a-f-]{36}$/i.test(r.id));
  if (!clean.length) return { error: "No hay nada que guardar." };
  const supabase = await createClient();
  const { data: current, error } = await supabase.from("companies").select("id, custom").in("id", clean.map((r) => r.id));
  if (error) return { error: error.message };
  const today = new Date().toISOString().slice(0, 10);
  let saved = 0;
  for (const r of clean) {
    const was = (current ?? []).find((c) => c.id === r.id);
    if (!was) continue;
    const custom = { ...((was.custom as Record<string, unknown>) ?? {}), states_served: r.states, states_served_at: today, states_served_source: file.slice(0, 120) };
    const { error: e } = await supabase.from("companies").update({ custom }).eq("id", r.id);
    if (e) return { error: e.message, saved };
    saved++;
  }
  revalidatePath("/map");
  return { ok: true, saved };
}
