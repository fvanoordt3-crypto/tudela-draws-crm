import "server-only";
// A rep's own Google or Microsoft account, connected once by signing in.
// Shared by the calendar (read events, create meetings) and email sending (send as the rep).
import type { SupabaseClient } from "@supabase/supabase-js";
import { SCOPES, canSendWith, createEventUrl, eventsUrl, explainApiError, fromGoogle, fromGraph, googleEventBody, googlePatchBody, graphEventBody, graphPatchBody, tokenUrl, updateEventUrl, type EventChange, type NewEvent, type Provider } from "@/lib/calendar-api";
import type { CalEvent } from "@/lib/calendar-import";
import { openToken, sealToken } from "@/lib/token-crypto";

export interface OAuthConfig { clientId: string; secret: string; tenant?: string }

export function oauthConfig(provider: Provider): OAuthConfig | null {
  const e = process.env;
  const [id, secret] = provider === "google" ? [e.GOOGLE_CLIENT_ID, e.GOOGLE_CLIENT_SECRET] : [e.MS_CLIENT_ID, e.MS_CLIENT_SECRET];
  if (!id || !secret || !e.TOKEN_KEY) return null;
  return { clientId: id, secret, tenant: provider === "microsoft" ? e.MS_TENANT || "common" : undefined };
}

/** Which "Connect" buttons can be shown, and what is missing for the admin. */
export function oauthSetup() {
  const e = process.env;
  const missing: string[] = [];
  if (!e.TOKEN_KEY) missing.push("TOKEN_KEY");
  if (!e.GOOGLE_CLIENT_ID || !e.GOOGLE_CLIENT_SECRET) missing.push("GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET");
  if (!e.MS_CLIENT_ID || !e.MS_CLIENT_SECRET) missing.push("MS_CLIENT_ID / MS_CLIENT_SECRET");
  return { google: Boolean(oauthConfig("google")), microsoft: Boolean(oauthConfig("microsoft")), missing };
}

interface TokenReply { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; id_token?: string; error?: string; error_description?: string }

async function tokenCall(provider: Provider, cfg: OAuthConfig, body: Record<string, string>): Promise<TokenReply & { status: number }> {
  const res = await fetch(tokenUrl(provider, cfg.tenant), {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.secret, ...body }), signal: AbortSignal.timeout(10000),
  });
  const json = (await res.json().catch(() => ({}))) as TokenReply;
  return { ...json, status: res.status };
}

export async function exchangeCode(provider: Provider, code: string, redirectUri: string) {
  const cfg = oauthConfig(provider);
  if (!cfg) return { error: "not_configured" as const };
  const r = await tokenCall(provider, cfg, { grant_type: "authorization_code", code, redirect_uri: redirectUri, ...(provider === "microsoft" ? { scope: SCOPES.microsoft.join(" ") } : {}) });
  if (!r.access_token || !r.refresh_token) return { error: (r.error_description || r.error || `token ${r.status}`).slice(0, 300) };
  return { access: r.access_token, refresh: r.refresh_token, expiresIn: r.expires_in ?? 3600, scopes: (r.scope ?? "").split(/\s+/).filter(Boolean), idToken: r.id_token };
}

export async function saveConnection(supabase: SupabaseClient, userId: string, provider: Provider, refresh: string, email: string | null, scopes: string[]) {
  const enc = await sealToken(refresh, process.env.TOKEN_KEY!);
  return supabase.from("calendar_connections").upsert({
    user_id: userId, provider, account_email: email, refresh_token_enc: enc, scopes: scopes.join(" "),
    status: "ok", last_error: null, last_ok_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  });
}

export interface Connection { provider: Provider; token: string; email: string | null; scopes: string[]; canSend: boolean }
export interface ConnectionRow { user_id: string; provider: Provider; account_email: string | null; refresh_token_enc: string; scopes: string; status: "ok" | "error"; last_ok_at: string | null; last_error: string | null }

// Access tokens live about an hour: keep them for the life of this server instance.
const cache = new Map<string, { token: string; until: number }>();

export async function connectionRow(supabase: SupabaseClient): Promise<ConnectionRow | null> {
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) return null;
  const { data, error } = await supabase.from("calendar_connections").select("*").eq("user_id", u.user.id).maybeSingle();
  if (error) return null; // table not there yet: behave as "not connected"
  return (data as ConnectionRow) ?? null;
}

export async function markConnection(supabase: SupabaseClient, userId: string, ok: boolean, error?: string) {
  await supabase.from("calendar_connections").update(ok ? { status: "ok", last_error: null, last_ok_at: new Date().toISOString() } : { status: "error", last_error: (error ?? "").slice(0, 300) }).eq("user_id", userId);
}

/**
 * The signed-in rep's connected account with a fresh access token, or null when they never connected.
 * { error } when they did but it no longer works (the reason is also saved for the status line).
 */
export async function getAccessToken(supabase: SupabaseClient): Promise<Connection | null | { error: string; provider: Provider; email: string | null }> {
  const row = await connectionRow(supabase);
  if (!row) return null;
  const scopes = row.scopes.split(/\s+/).filter(Boolean);
  const base = { provider: row.provider, email: row.account_email, scopes, canSend: canSendWith(row.provider, scopes) };
  const hit = cache.get(row.user_id + row.refresh_token_enc.slice(-16));
  if (hit && hit.until > Date.now() + 60_000) return { ...base, token: hit.token };
  const cfg = oauthConfig(row.provider);
  const fail = async (msg: string) => { await markConnection(supabase, row.user_id, false, msg); return { error: msg, provider: row.provider, email: row.account_email }; };
  if (!cfg) return fail("Calendar sign-in is not set up on the server yet. Ask your admin.");
  const refresh = await openToken(row.refresh_token_enc, process.env.TOKEN_KEY!);
  if (!refresh) return fail("The saved sign-in can't be read any more. Press Reconnect.");
  let r: Awaited<ReturnType<typeof tokenCall>>;
  try { r = await tokenCall(row.provider, cfg, { grant_type: "refresh_token", refresh_token: refresh, ...(row.provider === "microsoft" ? { scope: scopes.join(" ") } : {}) }); }
  catch { return { error: "Google/Microsoft is not answering right now. Try again in a minute.", provider: row.provider, email: row.account_email }; }
  if (!r.access_token) return fail(explainApiError(r.status, `${r.error ?? ""} ${r.error_description ?? ""}`));
  // Microsoft hands out a new refresh token each time: keep the newest.
  if (r.refresh_token && r.refresh_token !== refresh) {
    const enc = await sealToken(r.refresh_token, process.env.TOKEN_KEY!);
    await supabase.from("calendar_connections").update({ refresh_token_enc: enc, updated_at: new Date().toISOString() }).eq("user_id", row.user_id);
    row.refresh_token_enc = enc;
  }
  cache.set(row.user_id + row.refresh_token_enc.slice(-16), { token: r.access_token, until: Date.now() + (r.expires_in ?? 3600) * 1000 });
  return { ...base, token: r.access_token };
}

/**
 * A rep's connection for the public booking page (no one signed in): opened from the sealed sign-in the
 * database hands over. `onNewSealed` keeps Microsoft's rotated refresh token. Null when it can't be used.
 */
export async function connectionFromSealed(userId: string, provider: Provider, sealed: string, scopesText: string, email: string | null, onNewSealed: (s: string) => Promise<void>): Promise<Connection | null> {
  const scopes = scopesText.split(/\s+/).filter(Boolean);
  const base = { provider, email, scopes, canSend: canSendWith(provider, scopes) };
  const hit = cache.get(userId + sealed.slice(-16));
  if (hit && hit.until > Date.now() + 60_000) return { ...base, token: hit.token };
  const cfg = oauthConfig(provider);
  if (!cfg) return null;
  const refresh = await openToken(sealed, process.env.TOKEN_KEY!);
  if (!refresh) return null;
  let r: Awaited<ReturnType<typeof tokenCall>>;
  try { r = await tokenCall(provider, cfg, { grant_type: "refresh_token", refresh_token: refresh, ...(provider === "microsoft" ? { scope: scopes.join(" ") } : {}) }); }
  catch { return null; }
  if (!r.access_token) return null;
  let key = sealed;
  if (r.refresh_token && r.refresh_token !== refresh) {
    key = await sealToken(r.refresh_token, process.env.TOKEN_KEY!);
    await onNewSealed(key).catch(() => {});
  }
  cache.set(userId + key.slice(-16), { token: r.access_token, until: Date.now() + (r.expires_in ?? 3600) * 1000 });
  return { ...base, token: r.access_token };
}

export const isConnection = (c: unknown): c is Connection => Boolean(c && typeof c === "object" && "token" in c);

export async function listEvents(conn: Connection, fromMs: number, toMs: number): Promise<{ ok: true; events: CalEvent[]; zone?: string | null } | { ok: false; error: string }> {
  try {
    const res = await fetch(eventsUrl(conn.provider, fromMs, toMs), {
      headers: { authorization: `Bearer ${conn.token}`, ...(conn.provider === "microsoft" ? { prefer: 'outlook.timezone="UTC"' } : {}) },
      signal: AbortSignal.timeout(10000), cache: "no-store",
    });
    if (!res.ok) return { ok: false, error: explainApiError(res.status, await res.text().catch(() => "")) };
    const json = (await res.json()) as { items?: unknown[]; value?: unknown[]; timeZone?: string };
    const raw = (conn.provider === "google" ? json.items : json.value) ?? [];
    const map = conn.provider === "google" ? fromGoogle : fromGraph;
    const events = raw.map((e) => map(e as never)).filter((e): e is CalEvent => Boolean(e));
    events.sort((a, b) => a.start.localeCompare(b.start));
    // Google says which time zone the calendar is set to (Outlook doesn't without an extra permission).
    return { ok: true, events, zone: typeof json.timeZone === "string" ? json.timeZone : null };
  } catch { return { ok: false, error: "Google/Microsoft is not answering right now. Try again in a minute." }; }
}

export async function createEvent(conn: Connection, n: NewEvent): Promise<{ ok: true; id: string; uid: string; link: string | null; video: string | null } | { ok: false; error: string }> {
  try {
    const res = await fetch(createEventUrl(conn.provider, n), {
      method: "POST", headers: { authorization: `Bearer ${conn.token}`, "content-type": "application/json" },
      body: JSON.stringify(conn.provider === "google" ? googleEventBody(n) : graphEventBody(n)), signal: AbortSignal.timeout(10000),
    });
    const text = await res.text();
    if (!res.ok) return { ok: false, error: explainApiError(res.status, text) };
    const j = JSON.parse(text) as { id: string; iCalUID?: string; iCalUId?: string; htmlLink?: string; webLink?: string; hangoutLink?: string; onlineMeeting?: { joinUrl?: string } };
    // uid = the same id the calendar reader gives this booking (iCalUID), so the invite entry can be found again.
    return { ok: true, id: j.id, uid: j.iCalUID || j.iCalUId || j.id, link: j.htmlLink ?? j.webLink ?? null, video: j.hangoutLink ?? j.onlineMeeting?.joinUrl ?? null };
  } catch { return { ok: false, error: "Google/Microsoft is not answering right now. Try again in a minute." }; }
}

/** Change a booking in the rep's own Google/Outlook calendar. Guests get the update when `notify` is on. */
export async function updateEvent(conn: Connection, id: string, change: EventChange, notify: boolean): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const res = await fetch(updateEventUrl(conn.provider, id, notify), {
      method: "PATCH", headers: { authorization: `Bearer ${conn.token}`, "content-type": "application/json" },
      body: JSON.stringify(conn.provider === "google" ? googlePatchBody(change) : graphPatchBody(change)), signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return { ok: false, error: explainApiError(res.status, await res.text().catch(() => "")) };
    return { ok: true };
  } catch { return { ok: false, error: "Google/Microsoft is not answering right now. Try again in a minute." }; }
}

export async function revoke(provider: Provider, sealed: string) {
  if (provider !== "google") return; // Microsoft: removed by the rep at myaccount.microsoft.com; we forget it here
  const refresh = await openToken(sealed, process.env.TOKEN_KEY ?? "");
  if (refresh) await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(refresh)}`, { method: "POST", signal: AbortSignal.timeout(5000) }).catch(() => {});
}
