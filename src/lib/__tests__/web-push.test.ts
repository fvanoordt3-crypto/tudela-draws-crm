import { describe, expect, it } from "vitest";
import { generateKeyPairSync } from "node:crypto";
import { knock, vapidAuth, vapidKeys } from "../web-push";

function keys() {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const pub = publicKey.export({ format: "jwk" }), pr = privateKey.export({ format: "jwk" });
  const raw = Buffer.concat([Buffer.from([4]), Buffer.from(pub.x!, "base64url"), Buffer.from(pub.y!, "base64url")]).toString("base64url");
  return { publicKey: raw, privateKey: pr.d!, subject: "mailto:test@example.com", jwk: pub };
}

describe("web push (VAPID, no payload)", () => {
  it("is off without keys", () => {
    expect(vapidKeys({})).toBeNull();
    expect(vapidKeys({ VAPID_PUBLIC_KEY: "a", VAPID_PRIVATE_KEY: "b" })?.subject).toMatch(/^mailto:/);
  });
  it("signs a token the public key verifies, for the push service's origin", async () => {
    const k = keys();
    const auth = await vapidAuth("https://fcm.googleapis.com/fcm/send/abc", k, Date.UTC(2026, 11, 14));
    const m = auth.match(/^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/)!;
    expect(m[4]).toBe(k.publicKey);
    const claims = JSON.parse(Buffer.from(m[2], "base64url").toString());
    expect(claims.aud).toBe("https://fcm.googleapis.com");
    expect(claims.sub).toBe("mailto:test@example.com");
    const pub = await crypto.subtle.importKey("jwk", { ...k.jwk, ext: true } as JsonWebKey, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pub, Buffer.from(m[3], "base64url"), new TextEncoder().encode(`${m[1]}.${m[2]}`));
    expect(ok).toBe(true);
  });
  it("knocks with no body and reports gone devices", async () => {
    const k = keys();
    const calls: { url: string; init: RequestInit }[] = [];
    const f = (async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response(null, { status: url.endsWith("gone") ? 410 : 201 }); }) as unknown as typeof fetch;
    const r = await knock(["https://push.example/a", "https://push.example/gone"], k, f);
    expect(r).toEqual({ sent: 1, gone: ["https://push.example/gone"] });
    expect(calls[0].init.body).toBeUndefined();
    expect((calls[0].init.headers as Record<string, string>).TTL).toBe("86400");
  });
});
