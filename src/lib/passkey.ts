import "server-only";
import { cookies, headers } from "next/headers";

/** Cookies for quick sign-in. All are httpOnly: page scripts cannot read them. */
export const DEVICE_COOKIE = "mc_device"; // this device has Face ID / fingerprint turned on (credential id)
export const UNLOCK_COOKIE = "mc_unlock"; // unlocked after a face/fingerprint check (random token, hash in the database)
const CHALLENGE_COOKIE = "mc_wa_chal";
export const UNLOCK_HOURS = 12;

/** The site the passkey belongs to: the address the rep opened, e.g. tudela-crm.fvanoordt3.workers.dev. */
export async function relyingParty() {
  const h = await headers();
  const host = (h.get("x-forwarded-host") ?? h.get("host") ?? "localhost").split(",")[0].trim();
  const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
  const proto = local ? "http" : "https";
  return { rpID: host.split(":")[0], origin: `${proto}://${host}`, rpName: "Tudela Draws CRM" };
}

const secure = async () => (await relyingParty()).origin.startsWith("https");

export async function setChallenge(challenge: string) {
  (await cookies()).set(CHALLENGE_COOKIE, challenge, { httpOnly: true, secure: await secure(), sameSite: "strict", path: "/", maxAge: 300 });
}

export async function takeChallenge(): Promise<string | null> {
  const jar = await cookies();
  const c = jar.get(CHALLENGE_COOKIE)?.value ?? null;
  jar.delete(CHALLENGE_COOKIE);
  return c;
}

export async function setDeviceCookie(credentialId: string) {
  (await cookies()).set(DEVICE_COOKIE, credentialId, { httpOnly: true, secure: await secure(), sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 400 });
}

export async function setUnlockCookie(token: string) {
  (await cookies()).set(UNLOCK_COOKIE, token, { httpOnly: true, secure: await secure(), sameSite: "lax", path: "/", maxAge: 60 * 60 * UNLOCK_HOURS });
}

export const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));

export async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** "iPhone", "Android phone", "Mac", "Windows PC": a name the rep recognises on the Account page. */
export function deviceName(ua: string): string {
  if (/iPhone/i.test(ua)) return "iPhone";
  if (/iPad/i.test(ua)) return "iPad";
  if (/Android/i.test(ua)) return /Mobile/i.test(ua) ? "Android phone" : "Android tablet";
  if (/Macintosh|Mac OS X/i.test(ua)) return "Mac";
  if (/Windows/i.test(ua)) return "Windows PC";
  if (/CrOS/i.test(ua)) return "Chromebook";
  return "This device";
}
