import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: vi.fn(), headers: vi.fn() }));
import { sessionIdFromToken } from "@/lib/mfa-pass";

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");

describe("sessionIdFromToken", () => {
  it("reads the session id from a Supabase access token", () => {
    expect(sessionIdFromToken(`${b64({ alg: "HS256" })}.${b64({ sub: "u1", session_id: "4f1c-aa", aal: "aal1" })}.sig`)).toBe("4f1c-aa");
  });
  it("returns null for broken or missing values", () => {
    expect(sessionIdFromToken("nonsense")).toBeNull();
    expect(sessionIdFromToken(`${b64({})}.${b64({ sub: "u1" })}.sig`)).toBeNull();
  });
});
