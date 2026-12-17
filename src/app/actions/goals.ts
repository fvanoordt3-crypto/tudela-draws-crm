"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { isManager, requireProfile } from "@/lib/session";
import { GOAL_KEYS } from "@/lib/goals";

const num = (v: FormDataEntryValue | null) => {
  const s = typeof v === "string" ? v.trim() : "";
  if (!s) return null;
  const n = Math.round(Number(s));
  return Number.isFinite(n) && n > 0 ? Math.min(n, 1000) : null;
};

/** Save the weekly goals table from the Team page. Field names: "<who>:<key>", who = "team" or a profile id. */
export async function saveGoals(form: FormData): Promise<{ error?: string }> {
  const me = await requireProfile();
  if (!isManager(me)) return { error: "Solo un administrador pone metas." };
  const supabase = await createClient();
  const who = new Set<string>();
  for (const k of form.keys()) if (k.includes(":")) who.add(k.split(":")[0]);
  for (const w of who) {
    const profile_id = w === "team" ? null : w;
    const vals = Object.fromEntries(GOAL_KEYS.map((k) => [k, num(form.get(`${w}:${k}`))]));
    const empty = GOAL_KEYS.every((k) => vals[k] == null);
    let del = supabase.from("activity_goals").delete();
    del = profile_id ? del.eq("profile_id", profile_id) : del.is("profile_id", null);
    const { error: dErr } = await del;
    if (dErr) return { error: /activity_goals/.test(dErr.message) ? "Goals are not switched on yet: run the database change in Supabase first." : dErr.message };
    if (empty) continue;
    const { error } = await supabase.from("activity_goals").insert({ profile_id, ...vals, updated_by: me.id });
    if (error) return { error: error.message };
  }
  revalidatePath("/team");
  revalidatePath("/");
  return {};
}
