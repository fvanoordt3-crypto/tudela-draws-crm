"use server";

// "Don't ask for the code again on this computer" (30 days). See src/lib/mfa-pass.ts.
import { cookies, headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { TRUST_COOKIE, adminDb, grantPass, sessionIdFromToken, trustComputer, trustedUntil } from "@/lib/mfa-pass";

async function current() {
  const supabase = await createClient();
  const { data: { session } } = await supabase.auth.getSession();
  const { data: { user } } = await supabase.auth.getUser(); // checked with Supabase, not just read from the cookie
  if (!session || !user || session.user.id !== user.id) return null;
  return { supabase, user, sessionId: sessionIdFromToken(session.access_token) };
}

/** Right after the 6-digit code: remember this computer for 30 days. */
export async function rememberThisComputer(): Promise<boolean> {
  const me = await current();
  if (!me) return false;
  const { data: aal } = await me.supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.currentLevel !== "aal2") return false; // only after the code was really entered
  return trustComputer(me.user.id, (await headers()).get("user-agent") ?? "");
}

/** Right after a password sign-in: if this computer is remembered, skip the code. */
export async function skipCodeOnTrustedComputer(): Promise<boolean> {
  const me = await current();
  if (!me?.sessionId) return false;
  const { data: aal } = await me.supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (!aal || aal.nextLevel !== "aal2" || aal.currentLevel === "aal2") return false;
  const until = await trustedUntil(me.user.id);
  return until ? grantPass(me.sessionId, me.user.id, "trusted_device", until) : false;
}

/** Account page: ask for the code again on every computer. */
export async function forgetTrustedComputers(): Promise<void> {
  const me = await current();
  if (!me) return;
  await adminDb()?.from("mfa_trusted_devices").delete().eq("user_id", me.user.id);
  (await cookies()).delete(TRUST_COOKIE);
}
