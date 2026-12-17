"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/session";
import { moveState } from "@/lib/territories";
import { TERRITORY_AREAS } from "@/lib/provinces";

/**
 * Admin gives a state (or a whole list of states) to one rep, or to nobody. With `share`, the rep is added
 * and whoever already covers the state keeps it (a shared state, shown striped on the map).
 */
export async function assignStates(states: string[], repId: string | null, share = false) {
  const me = await requireProfile();
  if (me.role !== "admin") return { error: "Only the admin can assign territories." };
  const codes = states.filter((s) => TERRITORY_AREAS.some((p) => p.code === s));
  if (!codes.length) return { error: "No state chosen." };
  const supabase = await createClient();
  const [{ data: people, error }, { data: seats }] = await Promise.all([
    supabase.from("profiles").select("id, territory, role, active"),
    supabase.from("sales_seats").select("key, territory, profile_id"),
  ]);
  if (error) return { error: error.message };
  // Team members who have not joined yet hold their states on their sales seat ("seat:<key>").
  const open = (seats ?? []).filter((s) => !s.profile_id);
  if (repId && !(people ?? []).some((p) => p.id === repId && p.active && (p.role === "rep" || p.role === "manager")) && !open.some((s) => `seat:${s.key}` === repId)) return { error: "Only Account Executives and managers who still sell can have a territory." };
  let list = [
    ...(people ?? []).map((p) => ({ id: p.id as string, territory: (p.territory as string | null) ?? null })),
    ...open.map((s) => ({ id: `seat:${s.key}`, territory: (s.territory as string | null) ?? null })),
  ];
  const changed = new Map<string, string | null>();
  for (const s of codes) {
    for (const c of moveState(list, s, repId, share)) { changed.set(c.id, c.territory); list = list.map((p) => (p.id === c.id ? { ...p, territory: c.territory } : p)); }
  }
  for (const [id, territory] of changed) {
    const { error: e } = id.startsWith("seat:")
      ? await supabase.from("sales_seats").update({ territory }).eq("key", id.slice(5))
      : await supabase.from("profiles").update({ territory }).eq("id", id);
    if (e) return { error: e.message };
  }
  revalidatePath("/territories");
  revalidatePath("/map");
  return { ok: true, moved: codes.length };
}

