"use server";

import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/session";
import { vapidKeys } from "@/lib/web-push";

export interface NotificationRow { id: string; kind: string; title: string; body: string | null; href: string | null; created_at: string; read_at: string | null }

/** The latest notifications for me (the Alerts page list). Empty before SQL 24. */
export async function myNotifications(limit = 30): Promise<NotificationRow[]> {
  const me = await requireProfile();
  const supabase = await createClient();
  const { data } = await supabase.from("notifications").select("id, kind, title, body, href, created_at, read_at").eq("user_id", me.id).order("created_at", { ascending: false }).limit(Math.min(100, limit));
  return (data ?? []) as NotificationRow[];
}

export async function unreadNotifications(): Promise<number> {
  const me = await requireProfile();
  const supabase = await createClient();
  const { count } = await supabase.from("notifications").select("id", { count: "exact", head: true }).eq("user_id", me.id).is("read_at", null);
  return count ?? 0;
}

/** Marks some (or all) of my notifications as read. */
export async function markNotificationsRead(ids?: string[]): Promise<void> {
  const me = await requireProfile();
  const supabase = await createClient();
  let q = supabase.from("notifications").update({ read_at: new Date().toISOString() }).eq("user_id", me.id).is("read_at", null);
  if (ids?.length) q = q.in("id", ids.slice(0, 100));
  await q;
}

/** The app's public push key, or null when push isn't set up (bell only). */
export async function pushPublicKey(): Promise<string | null> {
  await requireProfile();
  return vapidKeys()?.publicKey ?? null;
}

/** This device turned notifications on (or off). */
export async function savePushSubscription(endpoint: string): Promise<{ ok?: true; error?: string }> {
  const me = await requireProfile();
  if (!/^https:\/\/[^\s]{10,1000}$/.test(endpoint)) return { error: "bad endpoint" };
  const supabase = await createClient();
  await supabase.from("push_subscriptions").delete().eq("endpoint", endpoint);
  const { error } = await supabase.from("push_subscriptions").insert({ user_id: me.id, endpoint });
  return error ? { error: error.message } : { ok: true };
}
export async function removePushSubscription(endpoint: string): Promise<void> {
  await requireProfile();
  const supabase = await createClient();
  await supabase.from("push_subscriptions").delete().eq("endpoint", endpoint);
}
