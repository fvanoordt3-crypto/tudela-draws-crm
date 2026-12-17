"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/lib/supabase/admin";
import { sha256Hex } from "@/lib/passkey";

export type JoinState = { error?: string } | undefined;

/** Who an invite link is for, if it is still good. */
export async function inviteFor(userId: string, token: string): Promise<{ email: string; name: string } | null> {
  const db = adminClient();
  if (!db || !/^[0-9a-f-]{36}$/.test(userId) || !/^[0-9a-f]{48}$/.test(token)) return null;
  const { data } = await db.auth.admin.getUserById(userId);
  const u = data.user;
  const meta = (u?.app_metadata ?? {}) as { invite_hash?: string; invite_exp?: number };
  if (!u?.email || !meta.invite_hash || (meta.invite_exp ?? 0) < Date.now() || meta.invite_hash !== (await sha256Hex(token))) return null;
  return { email: u.email, name: String(u.user_metadata?.full_name ?? "") };
}

/** Choose a password from an invite link and go straight into the CRM. The link then stops working. */
export async function acceptInvite(_: JoinState, form: FormData): Promise<JoinState> {
  const userId = String(form.get("u") ?? ""), token = String(form.get("t") ?? "");
  const password = String(form.get("password") ?? "");
  const lang = form.get("lang") === "it" ? "it" : "en";
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  if (password.length < 10 || !/[a-z]/i.test(password) || !/\d/.test(password)) return { error: L("Use at least 10 characters, with letters and at least one number.", "Al menos 10 caracteres, con letras y al menos un número.") };
  const who = await inviteFor(userId, token);
  const db = adminClient();
  if (!who || !db) return { error: L("This link has expired or was already used. Ask your manager for a new one.", "Este enlace venció o ya se usó. Pide un nuevo enlace a tu encargado.") };
  const name = String(form.get("full_name") ?? "").trim().slice(0, 80);
  const { error } = await db.auth.admin.updateUserById(userId, { password, app_metadata: { invite_hash: null, invite_exp: null }, ...(name ? { user_metadata: { full_name: name } } : {}) });
  if (error) return { error: error.message };
  if (name) await db.from("profiles").update({ full_name: name }).eq("id", userId);
  const supabase = await createClient();
  const { error: signErr } = await supabase.auth.signInWithPassword({ email: who.email, password });
  if (signErr) return { error: signErr.message };
  redirect("/?welcome=1");
}
