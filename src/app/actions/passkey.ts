"use server";

// Quick sign-in with Face ID, Touch ID, fingerprint or Windows Hello.
// The face or fingerprint is checked by the phone itself and never reaches us:
// the phone signs a one-time challenge with a key that only it holds, and we
// check that signature with the public half we saved when the rep turned it on.
// No password is ever stored.
import { cookies, headers } from "next/headers";
import { createClient as createAdmin } from "@supabase/supabase-js";
import {
  generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/session";
import {
  DEVICE_COOKIE, UNLOCK_COOKIE, UNLOCK_HOURS, b64url, deviceName, fromB64url, relyingParty, setChallenge, setDeviceCookie, setUnlockCookie, sha256Hex, takeChallenge,
} from "@/lib/passkey";
import { grantPass, sessionIdFromToken } from "@/lib/mfa-pass";

type Result = { ok: true } | { ok: false; error: string };
const safeNext = (n: unknown) => (typeof n === "string" && n.startsWith("/") && !n.startsWith("//") && !n.startsWith("/unlock") ? n : "/");

/** Start a fresh unlock of this device for the signed-in user. */
async function unlockDevice(supabase: Awaited<ReturnType<typeof createClient>>, userId: string) {
  const token = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const expires = new Date(Date.now() + UNLOCK_HOURS * 3600_000).toISOString();
  const { error } = await supabase.from("device_unlocks").insert({ token_hash: await sha256Hex(token), user_id: userId, expires_at: expires });
  if (error) throw new Error(error.message);
  await setUnlockCookie(token);
  // Tidy up this person's old unlocks.
  await supabase.from("device_unlocks").delete().eq("user_id", userId).lt("expires_at", new Date().toISOString());
}

// ---------------------------------------------------------------------------
// Turn on Face ID / fingerprint for this device
// ---------------------------------------------------------------------------

export async function passkeyRegisterOptions() {
  const me = await requireProfile();
  const supabase = await createClient();
  const { rpID, rpName } = await relyingParty();
  const { data: existing } = await supabase.from("passkeys").select("credential_id, transports").eq("user_id", me.id);
  const options = await generateRegistrationOptions({
    rpName, rpID,
    userName: me.email, userDisplayName: me.full_name,
    userID: new TextEncoder().encode(me.id),
    attestationType: "none",
    excludeCredentials: (existing ?? []).map((c) => ({ id: c.credential_id, transports: c.transports ?? undefined })),
    authenticatorSelection: { residentKey: "preferred", userVerification: "required", authenticatorAttachment: "platform" },
  });
  await setChallenge(options.challenge);
  return options;
}

export async function passkeyRegisterVerify(response: RegistrationResponseJSON): Promise<Result> {
  const me = await requireProfile();
  const supabase = await createClient();
  const { rpID, origin } = await relyingParty();
  const challenge = await takeChallenge();
  if (!challenge) return { ok: false, error: "expired" };
  try {
    const v = await verifyRegistrationResponse({ response, expectedChallenge: challenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true });
    if (!v.verified || !v.registrationInfo) return { ok: false, error: "not_verified" };
    const { credential } = v.registrationInfo;
    const ua = (await headers()).get("user-agent") ?? "";
    const { error } = await supabase.from("passkeys").upsert({
      user_id: me.id, credential_id: credential.id, public_key: b64url(credential.publicKey), counter: credential.counter,
      transports: credential.transports ?? null, device_name: deviceName(ua), last_used_at: new Date().toISOString(),
    }, { onConflict: "credential_id" });
    if (error) return { ok: false, error: error.message };
    await setDeviceCookie(credential.id);
    await unlockDevice(supabase, me.id);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "failed" };
  }
}

/** Turn quick sign-in off: on this device, or a device picked on the Account page. */
export async function passkeyRemove(id?: string): Promise<Result> {
  const me = await requireProfile();
  const supabase = await createClient();
  const jar = await cookies();
  const here = jar.get(DEVICE_COOKIE)?.value;
  let q = supabase.from("passkeys").delete().eq("user_id", me.id);
  q = id ? q.eq("id", id) : q.eq("credential_id", here ?? "-");
  const { data } = await q.select("credential_id");
  if (!id || (data ?? []).some((r) => r.credential_id === here)) { jar.delete(DEVICE_COOKIE); jar.delete(UNLOCK_COOKIE); }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Open the app with Face ID / fingerprint (already signed in on this device)
// ---------------------------------------------------------------------------

export async function passkeyUnlockOptions() {
  const me = await requireProfile();
  const supabase = await createClient();
  const { rpID } = await relyingParty();
  const here = (await cookies()).get(DEVICE_COOKIE)?.value;
  const { data } = await supabase.from("passkeys").select("credential_id, transports").eq("user_id", me.id);
  const creds = (data ?? []).sort((a, b) => Number(b.credential_id === here) - Number(a.credential_id === here));
  // Turned off from another device: this one opens normally again.
  if (!creds.length) (await cookies()).delete(DEVICE_COOKIE);
  const options = await generateAuthenticationOptions({
    rpID, userVerification: "required",
    allowCredentials: creds.map((c) => ({ id: c.credential_id, transports: c.transports ?? undefined })),
  });
  await setChallenge(options.challenge);
  return { options, hasKeys: creds.length > 0 };
}

export async function passkeyUnlockVerify(response: AuthenticationResponseJSON, next?: string): Promise<Result & { next?: string }> {
  const me = await requireProfile();
  const supabase = await createClient();
  const { rpID, origin } = await relyingParty();
  const challenge = await takeChallenge();
  if (!challenge) return { ok: false, error: "expired" };
  const { data: key } = await supabase.from("passkeys").select("id, credential_id, public_key, counter, transports").eq("user_id", me.id).eq("credential_id", response.id).maybeSingle();
  if (!key) return { ok: false, error: "unknown_device" };
  try {
    const v = await verifyAuthenticationResponse({
      response, expectedChallenge: challenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true,
      credential: { id: key.credential_id, publicKey: fromB64url(key.public_key), counter: Number(key.counter), transports: key.transports ?? undefined },
    });
    if (!v.verified) return { ok: false, error: "not_verified" };
    await supabase.from("passkeys").update({ counter: v.authenticationInfo.newCounter, last_used_at: new Date().toISOString() }).eq("id", key.id);
    await setDeviceCookie(key.credential_id);
    await unlockDevice(supabase, me.id);
    return { ok: true, next: safeNext(next) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "failed" };
  }
}

/** Lock the app on this device (after it sat unused): the next open asks for Face ID again. */
export async function lockDevice(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(UNLOCK_COOKIE)?.value;
  jar.delete(UNLOCK_COOKIE);
  if (token) {
    const supabase = await createClient();
    await supabase.from("device_unlocks").delete().eq("token_hash", await sha256Hex(token));
  }
}

// ---------------------------------------------------------------------------
// Sign in with Face ID after signing out (needs the server key set in hosting)
// ---------------------------------------------------------------------------

const admin = () => {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return key ? createAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL!, key, { auth: { persistSession: false, autoRefreshToken: false } }) : null;
};

export async function passkeySignInAvailable(): Promise<boolean> {
  return !!process.env.SUPABASE_SERVICE_ROLE_KEY && !!(await cookies()).get(DEVICE_COOKIE)?.value;
}

export async function passkeySignInOptions() {
  const here = (await cookies()).get(DEVICE_COOKIE)?.value;
  if (!here || !admin()) return null;
  const { rpID } = await relyingParty();
  const options = await generateAuthenticationOptions({ rpID, userVerification: "required", allowCredentials: [{ id: here }] });
  await setChallenge(options.challenge);
  return options;
}

export async function passkeySignInVerify(response: AuthenticationResponseJSON): Promise<Result> {
  const db = admin();
  if (!db) return { ok: false, error: "not_set_up" };
  const { rpID, origin } = await relyingParty();
  const challenge = await takeChallenge();
  if (!challenge) return { ok: false, error: "expired" };
  const { data: key } = await db.from("passkeys").select("id, user_id, credential_id, public_key, counter, transports").eq("credential_id", response.id).maybeSingle();
  if (!key) return { ok: false, error: "unknown_device" };
  try {
    const v = await verifyAuthenticationResponse({
      response, expectedChallenge: challenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true,
      credential: { id: key.credential_id, publicKey: fromB64url(key.public_key), counter: Number(key.counter), transports: key.transports ?? undefined },
    });
    if (!v.verified) return { ok: false, error: "not_verified" };
    const { data: prof } = await db.from("profiles").select("email, active").eq("id", key.user_id).maybeSingle();
    if (!prof?.email || !prof.active) return { ok: false, error: "inactive" };
    // A one-time sign-in link made on the server and used straight away: it never leaves the server.
    const { data: link, error: linkErr } = await db.auth.admin.generateLink({ type: "magiclink", email: prof.email });
    if (linkErr || !link.properties?.hashed_token) return { ok: false, error: linkErr?.message ?? "link" };
    const supabase = await createClient();
    const { data: signedIn, error } = await supabase.auth.verifyOtp({ type: "magiclink", token_hash: link.properties.hashed_token });
    if (error) return { ok: false, error: error.message };
    // Face / fingerprint on this device is already two steps: no 6-digit code needed for this session.
    const sessionId = signedIn.session ? sessionIdFromToken(signedIn.session.access_token) : null;
    if (sessionId) await grantPass(sessionId, key.user_id, "passkey", new Date(Date.now() + 30 * 86400_000));
    await db.from("passkeys").update({ counter: v.authenticationInfo.newCounter, last_used_at: new Date().toISOString() }).eq("id", key.id);
    await unlockDevice(supabase, key.user_id);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "failed" };
  }
}

/** Signing in with the password also opens a locked device (the password is the full key). */
export async function unlockAfterPassword(): Promise<void> {
  if (!(await cookies()).get(DEVICE_COOKIE)?.value) return;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (user) await unlockDevice(supabase, user.id).catch(() => {});
}
