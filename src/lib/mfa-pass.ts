import "server-only";
import { cookies } from "next/headers";
import { createClient as createAdmin } from "@supabase/supabase-js";
import { b64url, deviceName, relyingParty, sha256Hex } from "@/lib/passkey";

/**
 * Skipping the 6-digit code, decided on the server only.
 * - Face ID / fingerprint / Windows Hello sign-in is already two steps (device + face), so it counts.
 * - "Don't ask again on this computer": after the code was entered once, for 30 days.
 * A pass is tied to one sign-in session; the database checks it before showing any data.
 */
export const TRUST_COOKIE = "mc_trusted";
export const TRUST_DAYS = 30;

export const adminDb = () => {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return key ? createAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL!, key, { auth: { persistSession: false, autoRefreshToken: false } }) : null;
};

/** The sign-in session id inside a Supabase access token (issued to us by Supabase a moment ago). */
export function sessionIdFromToken(accessToken: string): string | null {
  try {
    const part = accessToken.split(".")[1];
    const json = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(part.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((part.length + 3) % 4)), (c) => c.charCodeAt(0))));
    return typeof json.session_id === "string" ? json.session_id : null;
  } catch { return null; }
}

/** Record that this session passed the second step without the code. */
export async function grantPass(sessionId: string, userId: string, reason: "passkey" | "trusted_device", expiresAt: Date): Promise<boolean> {
  const db = adminDb();
  if (!db) return false;
  await db.from("mfa_passes").delete().eq("user_id", userId).lt("expires_at", new Date().toISOString());
  const { error } = await db.from("mfa_passes").upsert({ session_id: sessionId, user_id: userId, reason, expires_at: expiresAt.toISOString() }, { onConflict: "session_id" });
  return !error;
}

/** Remember this computer (call only right after the code was entered: the session must be aal2). */
export async function trustComputer(userId: string, userAgent: string): Promise<boolean> {
  const db = adminDb();
  if (!db) return false;
  const token = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const expires = new Date(Date.now() + TRUST_DAYS * 86400_000);
  const { error } = await db.from("mfa_trusted_devices").insert({ token_hash: await sha256Hex(token), user_id: userId, device_name: deviceName(userAgent), expires_at: expires.toISOString() });
  if (error) return false;
  await db.from("mfa_trusted_devices").delete().eq("user_id", userId).lt("expires_at", new Date().toISOString());
  const secure = (await relyingParty()).origin.startsWith("https");
  (await cookies()).set(TRUST_COOKIE, token, { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: TRUST_DAYS * 86400 });
  return true;
}

/** Is this computer remembered for this person? Returns when the trust ends. */
export async function trustedUntil(userId: string): Promise<Date | null> {
  const token = (await cookies()).get(TRUST_COOKIE)?.value;
  const db = adminDb();
  if (!token || !db) return null;
  const { data } = await db.from("mfa_trusted_devices").select("expires_at").eq("token_hash", await sha256Hex(token)).eq("user_id", userId).gt("expires_at", new Date().toISOString()).maybeSingle();
  return data ? new Date(data.expires_at) : null;
}
