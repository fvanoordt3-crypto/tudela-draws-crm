// Free phone/computer notifications (Web Push, the standard every browser supports; on iPhone only
// for the app installed on the Home Screen). No push service account, no payload encryption: the
// app sends an empty "knock" signed with its VAPID key, and the device's service worker then asks
// the app what is new (/api/notifications/latest) and shows it. Light on server CPU: one small
// signature per send, cached for the request.
//
// Keys: VAPID_PUBLIC_KEY (65-byte uncompressed P-256 point, base64url) and VAPID_PRIVATE_KEY
// (32-byte d, base64url), set in Cloudflare. Without them the bell still works; there is just no push.

const b64url = (buf: ArrayBuffer | Uint8Array) => {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const fromB64url = (s: string) => {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

export interface VapidKeys { publicKey: string; privateKey: string; subject: string }

export function vapidKeys(env: Record<string, string | undefined> = process.env): VapidKeys | null {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim(), privateKey = env.VAPID_PRIVATE_KEY?.trim();
  if (!publicKey || !privateKey) return null;
  return { publicKey, privateKey, subject: env.VAPID_SUBJECT?.trim() || "mailto:crm@tudeladraws.com" };
}

/** The VAPID token for one push service (e.g. https://fcm.googleapis.com), valid 12 hours. */
export async function vapidAuth(endpoint: string, keys: VapidKeys, now = Date.now()): Promise<string> {
  const pub = fromB64url(keys.publicKey);
  if (pub.length !== 65 || pub[0] !== 4) throw new Error("VAPID_PUBLIC_KEY is not a P-256 public key");
  const jwk: JsonWebKey = { kty: "EC", crv: "P-256", d: keys.privateKey, x: b64url(pub.slice(1, 33)), y: b64url(pub.slice(33, 65)), ext: true };
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const enc = new TextEncoder();
  const header = b64url(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64url(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: keys.subject })));
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(`${header}.${claims}`));
  return `vapid t=${header}.${claims}.${b64url(sig)}, k=${keys.publicKey}`;
}

/**
 * Knocks on each device. Returns the endpoints that are gone (404/410) so they can be forgotten.
 * Never throws: a failed push must not stop the request or the approval.
 */
export async function knock(endpoints: string[], keys: VapidKeys, f: typeof fetch = fetch): Promise<{ sent: number; gone: string[] }> {
  const gone: string[] = [];
  let sent = 0;
  const auth = new Map<string, string>();
  await Promise.all(endpoints.slice(0, 30).map(async (ep) => {
    try {
      const origin = new URL(ep).origin;
      if (!auth.has(origin)) auth.set(origin, await vapidAuth(ep, keys));
      const res = await f(ep, { method: "POST", headers: { Authorization: auth.get(origin)!, TTL: "86400", Urgency: "high", "Content-Length": "0" } });
      if (res.status === 404 || res.status === 410) gone.push(ep);
      else if (res.ok) sent++;
    } catch { /* bad endpoint or network: skip */ }
  }));
  return { sent, gone };
}
