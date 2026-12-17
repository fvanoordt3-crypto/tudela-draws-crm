import "server-only";
// Personal booking links: the server part. The public page has no sign-in and hosting has no
// server key, so it talks to the database through the booking_* functions (SQL 23) with the anon key.
// A proof made from TOKEN_KEY unlocks the rep's calendar and lets a booking be written.
import { createClient as createAnon, type SupabaseClient } from "@supabase/supabase-js";
import type { Provider } from "@/lib/calendar-api";
import { connectionFromSealed, listEvents, type Connection } from "@/lib/oauth";
import { busyFrom, type Busy, type BookingSettings } from "@/lib/booking";

const hex = (buf: ArrayBuffer) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");

async function hmac(text: string): Promise<string | null> {
  const secret = process.env.TOKEN_KEY;
  if (!secret) return null;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(text)));
}

/** What the server shows the database to act for a rep's booking page. */
export const bookingProof = (userId: string) => hmac(`booking:${userId}`);

/** What the database keeps to check that proof (its SHA-256). Null when hosting has no TOKEN_KEY. */
export async function bookingServerCheck(userId: string): Promise<string | null> {
  const p = await bookingProof(userId);
  return p ? hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(p))) : null;
}

/** A visitor, hashed (never stored as the raw address), for the per-visitor limit. */
export async function visitorHash(ip: string | null): Promise<string | null> {
  return ip ? (await hmac(`ip:${ip}`))?.slice(0, 32) ?? null : null;
}

export const anonDb = () => createAnon(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });

export interface PageInfo extends Omit<BookingSettings, "enabled"> {
  user_id: string;
  name: string;
  ready: boolean;
  busy: [string, string][];
}

export async function loadBookingPage(db: SupabaseClient, slug: string): Promise<PageInfo | null> {
  if (!/^[a-z0-9-]{3,50}$/.test(slug)) return null;
  const { data, error } = await db.rpc("booking_page_info", { p_slug: slug });
  if (error || !data) return null;
  return data as PageInfo;
}

/** The rep's Google/Outlook, when linked and working. */
export async function repConnection(db: SupabaseClient, userId: string): Promise<Connection | null> {
  const proof = await bookingProof(userId);
  if (!proof) return null;
  const { data } = await db.rpc("booking_connection", { p_user: userId, p_proof: proof });
  const c = data as { provider: Provider; email: string | null; sealed: string; scopes: string } | null;
  if (!c?.sealed) return null;
  return connectionFromSealed(userId, c.provider, c.sealed, c.scopes ?? "", c.email, async (s) => { await db.rpc("booking_connection_save", { p_user: userId, p_proof: proof, p_sealed: s }); });
}

/** Everything that makes the rep busy: CRM bookings and planned calls/visits, plus their own calendar. */
export async function busyTimes(db: SupabaseClient, info: PageInfo, now = Date.now()): Promise<{ busy: Busy[]; conn: Connection | null; calendarOk: boolean }> {
  const crm: Busy[] = (info.busy ?? []).map(([s, e]) => ({ start: Date.parse(s), end: Date.parse(e) })).filter((b) => Number.isFinite(b.start) && Number.isFinite(b.end));
  const conn = await repConnection(db, info.user_id);
  if (!conn) return { busy: crm, conn: null, calendarOk: false };
  const r = await listEvents(conn, now - 86400000, now + (info.days_ahead + 1) * 86400000);
  // Calendar not answering: don't offer times that might clash; CRM-only is still honest about what we know.
  if (!r.ok) return { busy: crm, conn, calendarOk: false };
  return { busy: [...crm, ...busyFrom(r.events)], conn, calendarOk: true };
}
