"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { adminClient } from "@/lib/supabase/admin";
import { sha256Hex } from "@/lib/passkey";
import { createClient } from "@/lib/supabase/server";
import { isManager, requireProfile } from "@/lib/session";

export async function setRole(userId: string, role: string) {
  const me = await requireProfile();
  if (me.role !== "admin") return { error: "admin only" };
  const supabase = await createClient();
  const { error } = await supabase.from("profiles").update({ role }).eq("id", userId);
  revalidatePath("/team");
  return error ? { error: error.message } : { ok: true };
}

export async function setActive(userId: string, active: boolean) {
  const me = await requireProfile();
  if (me.role !== "admin" || userId === me.id) return { error: "not allowed" };
  const supabase = await createClient();
  const { error } = await supabase.from("profiles").update({ active }).eq("id", userId);
  revalidatePath("/team");
  return error ? { error: error.message } : { ok: true };
}

export async function reassignAll(fromId: string, toId: string) {
  const me = await requireProfile();
  if (!isManager(me)) return { error: "not allowed" };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("reassign_records", { p_from: fromId, p_to: toId });
  revalidatePath("/team");
  return error ? { error: error.message } : { ok: true, moved: data as number };
}

/** Decide a shared contact: keep the current owner, or transfer it to the rep who claimed it. */
export async function resolveConflict(id: string, decision: "kept" | "transferred") {
  const me = await requireProfile();
  if (!isManager(me)) return { error: "not allowed" };
  const supabase = await createClient();
  const { data: c } = await supabase.from("ownership_conflicts").select("*").eq("id", id).single();
  if (!c) return { error: "not found" };
  if (decision === "transferred") {
    await supabase.from("contacts").update({ owner_id: c.claimed_by }).eq("id", c.contact_id);
    await supabase.from("contact_known_by").upsert({ contact_id: c.contact_id, user_id: c.current_owner }, { ignoreDuplicates: true });
  }
  await supabase.from("ownership_conflicts").update({ status: decision, resolved_by: me.id, resolved_at: new Date().toISOString() }).eq("id", id);
  revalidatePath("/team");
  return { ok: true };
}

/** Add an email ("name@company.com") or a whole domain ("company.com") to the sign-up list. */
export async function addSignup(entry: string) {
  const me = await requireProfile();
  if (!isManager(me)) return { error: "not allowed" };
  const e = entry.trim().toLowerCase().replace(/^@/, "");
  if (!/^([^\s@]+@)?[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(e)) return { error: "Enter an email address or a domain like company.com" };
  const supabase = await createClient();
  const { error } = await supabase.from("signup_allowlist").upsert({ entry: e }, { ignoreDuplicates: true });
  revalidatePath("/team");
  return error ? { error: error.message } : { ok: true };
}

export async function removeSignup(entry: string) {
  const me = await requireProfile();
  if (!isManager(me)) return { error: "not allowed" };
  const supabase = await createClient();
  await supabase.from("signup_allowlist").delete().eq("entry", entry);
  revalidatePath("/team");
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Invite a person in one step: name, email, role -> a personal link to share.
// ---------------------------------------------------------------------------

export type InviteResult = { ok: true; link: string; instant: boolean; name: string; email: string } | { ok?: false; error: string };

const INVITE_DAYS = 30;

function randomToken(): string {
  const b = new Uint8Array(24);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

async function siteOrigin(): Promise<string> {
  const h = await headers();
  return h.get("origin") ?? `https://${h.get("host") ?? "tudela-crm.fvanoordt3.workers.dev"}`;
}

/** A fresh invite token for an account nobody has signed in to yet; returns the link. */
async function issueInvite(db: NonNullable<ReturnType<typeof adminClient>>, userId: string, origin: string): Promise<string> {
  const token = randomToken();
  await db.auth.admin.updateUserById(userId, { app_metadata: { invite_hash: await sha256Hex(token), invite_exp: Date.now() + INVITE_DAYS * 86400000 } });
  return `${origin}/join?u=${userId}&t=${token}`;
}

/**
 * Add someone to the team. With the server key set, their account is created now with
 * the right role, and the link lets them choose a password and go straight in: no
 * confirmation email, no waiting. Without it, the link opens "Create account" with
 * their email filled in.
 */
export async function inviteMember(form: FormData): Promise<InviteResult> {
  const me = await requireProfile();
  if (!isManager(me)) return { error: "not allowed" };
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const name = String(form.get("full_name") ?? "").trim().replace(/\s+/g, " ").slice(0, 80);
  const role = ["rep", "manager", "admin", "viewer"].includes(String(form.get("role"))) ? String(form.get("role")) : "rep";
  if (!/^[^\s@]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(email)) return { error: "Enter a valid email address." };
  if (role !== "rep" && me.role !== "admin") return { error: "Only an admin can add managers or admins." };
  const supabase = await createClient();
  await supabase.from("signup_allowlist").upsert({ entry: email }, { ignoreDuplicates: true });
  const origin = await siteOrigin();
  const db = adminClient();
  if (!db) {
    revalidatePath("/team");
    const q = new URLSearchParams({ signup: "1", email, ...(name ? { name } : {}) });
    return { ok: true, instant: false, name, email, link: `${origin}/login?${q}` };
  }
  const { data: existing } = await db.from("profiles").select("id").eq("email", email).maybeSingle();
  let userId = existing?.id as string | undefined;
  if (userId) {
    const { data: u } = await db.auth.admin.getUserById(userId);
    if (u.user?.last_sign_in_at) return { error: "This person already has an account. They can sign in, or use \"Forgot password\"." };
  } else {
    const { data, error } = await db.auth.admin.createUser({ email, password: randomToken() + "A1", email_confirm: true, user_metadata: { full_name: name || email.split("@")[0] } });
    if (error || !data.user) return { error: error?.message ?? "Could not create the account." };
    userId = data.user.id;
  }
  await db.from("profiles").update({ role, active: true, ...(name ? { full_name: name } : {}) }).eq("id", userId);
  const link = await issueInvite(db, userId, origin);
  revalidatePath("/team");
  return { ok: true, instant: true, name, email, link };
}

/** A new link for someone who has not used theirs yet (the old one stops working). */
export async function resendInvite(userId: string): Promise<InviteResult> {
  const me = await requireProfile();
  if (!isManager(me)) return { error: "not allowed" };
  const db = adminClient();
  if (!db) return { error: "not_set_up" };
  const { data: u } = await db.auth.admin.getUserById(userId);
  if (!u.user) return { error: "not found" };
  if (u.user.last_sign_in_at) return { error: "They have already signed in." };
  const link = await issueInvite(db, userId, await siteOrigin());
  return { ok: true, instant: true, link, name: String(u.user.user_metadata?.full_name ?? ""), email: u.user.email ?? "" };
}

/** Whether invites can create accounts straight away (the server key is set). */
export async function invitesInstant(): Promise<boolean> {
  return !!adminClient();
}
