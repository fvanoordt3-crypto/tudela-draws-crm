// Sends an in-app notification (the bell) to people, and knocks on their phones/computers when
// push is set up. Reusable for any approval or hand-off. Server only.
import type { createClient } from "@/lib/supabase/server";
import { knock, vapidKeys } from "@/lib/web-push";

type Supa = Awaited<ReturnType<typeof createClient>>;
export interface NewNotification { kind: string; title: string; body?: string | null; href?: string | null; ref_id?: string | null }

/** True when the notifications table exists (SQL 24 run). */
export const missingTable = (msg: string | undefined) => !!msg && /does not exist|schema cache|relation/i.test(msg);

export async function notify(supabase: Supa, userIds: string[], n: NewNotification, me: string): Promise<{ ok: boolean; pushed: number }> {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (!ids.length) return { ok: true, pushed: 0 };
  const rows = ids.map((user_id) => ({ user_id, kind: n.kind.slice(0, 40), title: n.title.slice(0, 200), body: n.body ? n.body.slice(0, 1000) : null, href: n.href ?? null, ref_id: n.ref_id ?? null, created_by: me }));
  const { error } = await supabase.from("notifications").insert(rows);
  if (error) return { ok: false, pushed: 0 };
  const keys = vapidKeys();
  if (!keys) return { ok: true, pushed: 0 };
  const { data } = await supabase.rpc("push_endpoints", { uids: ids });
  const endpoints = ((data ?? []) as unknown[]).map((x) => (typeof x === "string" ? x : (x as { push_endpoints?: string })?.push_endpoints)).filter((x): x is string => !!x);
  if (!endpoints.length) return { ok: true, pushed: 0 };
  const r = await knock(endpoints, keys);
  await Promise.all(r.gone.map((ep) => supabase.rpc("drop_push_endpoint", { ep })));
  return { ok: true, pushed: r.sent };
}

/** Everyone who approves: active admins and managers (not the person asking). */
export async function approvers(supabase: Supa, except?: string): Promise<{ id: string; full_name: string | null }[]> {
  const { data } = await supabase.from("profiles").select("id, full_name").eq("active", true).in("role", ["admin", "manager"]);
  return ((data ?? []) as { id: string; full_name: string | null }[]).filter((p) => p.id !== except);
}
