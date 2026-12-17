"use server";

import { createClient } from "@/lib/supabase/server";
import { requireProfile, getTz } from "@/lib/session";
import { alertsFor, URGENT } from "@/lib/alerts";

/** Number shown on the bell: things that need action today. */
export async function alertCount(): Promise<number> {
  const me = await requireProfile();
  const supabase = await createClient();
  const [list, unread] = await Promise.all([
    alertsFor(supabase, me.id, await getTz()),
    // Notifications not read yet (sample requests to approve, approvals, ...). 0 before SQL 24.
    supabase.from("notifications").select("id", { count: "exact", head: true }).eq("user_id", me.id).is("read_at", null).then((r) => r.count ?? 0, () => 0),
  ]);
  return list.filter((a) => URGENT.includes(a.kind)).length + unread;
}
