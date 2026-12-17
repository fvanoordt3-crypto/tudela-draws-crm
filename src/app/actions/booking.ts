"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getTz, requireProfile } from "@/lib/session";
import { createEvent } from "@/lib/oauth";
import { timedCalendarLinks } from "@/lib/calendar-links";
import { BOOKING_DEFAULTS, cleanSettings, freeSlots, slugify, type BookingSettings } from "@/lib/booking";
import { meetingLines, meetingLink, meetingName, meetingPrefsFrom } from "@/lib/meeting-link";
import { anonDb, bookingProof, bookingServerCheck, busyTimes, loadBookingPage, visitorHash } from "@/lib/booking.server";

async function baseUrl(): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") || h.get("host");
  if (host && !host.startsWith("localhost") && !host.startsWith("127.")) return `https://${host}`;
  return process.env.APP_URL?.replace(/\/$/, "") || "https://tudela-crm.fvanoordt3.workers.dev";
}

type Row = BookingSettings & { user_id: string; server_check: string | null; meeting_url?: string | null };

/** The rep's own Teams/Zoom link if they chose it as their default (Settings → Video meetings), from the session: no trip. */
async function myMeetingUrl(supabase: Awaited<ReturnType<typeof createClient>>): Promise<string | null> {
  try {
    (supabase.auth as unknown as { suppressGetSessionWarning: boolean }).suppressGetSessionWarning = true;
    const { data } = await supabase.auth.getSession();
    const p = meetingPrefsFrom(data.session?.user?.user_metadata);
    return p.video === "link" ? p.link : null;
  } catch { return null; }
}

/** The signed-in rep's booking page, made with the defaults (9-5 Mon-Fri, their time zone) the first time. */
async function ensureMine(): Promise<{ row: Row; error?: undefined } | { error: string; row?: undefined }> {
  const me = await requireProfile();
  if (me.role === "viewer") return { error: "Las cuentas de solo lectura no tienen enlace de reserva." };
  const supabase = await createClient();
  const check = await bookingServerCheck(me.id);
  const meetingUrl = await myMeetingUrl(supabase);
  const { data, error } = await supabase.from("booking_pages").select("*").eq("user_id", me.id).maybeSingle();
  if (error) return { error: "Los enlaces de reserva todavía no están activados." };
  if (data) {
    const row = data as Row;
    const fix: Partial<Row> = {};
    if (check && row.server_check !== check) fix.server_check = check;
    if ((row.meeting_url ?? null) !== meetingUrl) fix.meeting_url = meetingUrl;
    if (Object.keys(fix).length) await supabase.from("booking_pages").update(fix).eq("user_id", me.id);
    return { row: { ...row, server_check: check, meeting_url: meetingUrl } };
  }
  const base = slugify(me.full_name || me.email.split("@")[0]);
  const tz = await getTz();
  for (let i = 0; i < 5; i++) {
    const slug = i === 0 ? base : `${base.slice(0, 46)}-${i + 1}`;
    const row = { ...BOOKING_DEFAULTS, slug, user_id: me.id, time_zone: tz, server_check: check, meeting_url: meetingUrl };
    const { error: e } = await supabase.from("booking_pages").insert(row);
    if (!e) return { row };
    if (e.code !== "23505") return { error: e.message };
    // the rep's own row appeared meanwhile (two tabs): use it
    const { data: again } = await supabase.from("booking_pages").select("*").eq("user_id", me.id).maybeSingle();
    if (again) return { row: again as Row };
  }
  return { error: "No se pudo crear el nombre del enlace de reserva. Elige uno en Configuración." };
}

export async function myBookingLink(): Promise<{ url?: string; enabled?: boolean; error?: string }> {
  const r = await ensureMine();
  if (r.error !== undefined) return { error: r.error };
  return { url: `${await baseUrl()}/book/${r.row.slug}`, enabled: r.row.enabled };
}

export async function myBookingSettings(): Promise<{ settings?: BookingSettings; url?: string; ready?: boolean; error?: string }> {
  const r = await ensureMine();
  if (r.error !== undefined) return { error: r.error };
  const { user_id: _u, server_check, meeting_url: _m, ...settings } = r.row;
  void _m;
  void _u;
  return { settings, url: `${await baseUrl()}/book/${r.row.slug}`, ready: Boolean(server_check) };
}

export async function saveBookingSettings(raw: Partial<BookingSettings>, lang: "en" | "it" = "en"): Promise<{ ok?: true; url?: string; error?: string }> {
  const it = lang === "it";
  const mine = await ensureMine();
  if (mine.error !== undefined) return { error: mine.error };
  const c = cleanSettings(raw);
  if (!c.ok) {
    const msg = {
      slug: it ? "El nombre del enlace: 3-50 letras minúsculas, números o guiones." : "Link name: 3-50 lowercase letters, numbers or dashes.",
      hours: it ? "La hora de fin debe ser después del inicio (al menos una reunión)." : "End time must be after start time (room for at least one meeting).",
      days: it ? "Elige al menos un día." : "Pick at least one day.",
      zone: it ? "Zona horaria no válida." : "That time zone is not valid.",
    }[c.error];
    return { error: msg };
  }
  const supabase = await createClient();
  const { error } = await supabase.from("booking_pages").update({ ...c.value, updated_at: new Date().toISOString() }).eq("user_id", mine.row.user_id);
  if (error) return { error: error.code === "23505" ? (it ? "Este nombre de enlace ya lo usa un colega." : "A colleague already uses that link name.") : error.message };
  revalidatePath("/account");
  return { ok: true, url: `${await baseUrl()}/book/${c.value.slug}` };
}

// ---------- the public page ----------

export interface BookInput {
  slug: string;
  start: string;
  name: string;
  email: string;
  company?: string;
  phone?: string;
  note?: string;
  lang: "en" | "it";
  /** honeypot: a box people never see; bots fill it */
  website?: string;
  /** when the form was shown (ms): real people take a few seconds */
  shownAt?: number;
}

export type BookResult = { ok: true; invited: boolean; email: string; startIso: string; minutes: number; google: string; ics: string; outlook: string; title: string } | { ok: false; error: string };

const outlookLink = (title: string, startIso: string, minutes: number, body: string) =>
  `https://outlook.live.com/calendar/0/deeplink/compose?path=/calendar/action/compose&rru=addevent&subject=${encodeURIComponent(title)}&startdt=${encodeURIComponent(startIso)}&enddt=${encodeURIComponent(new Date(Date.parse(startIso) + minutes * 60000).toISOString())}&body=${encodeURIComponent(body)}`;

export async function bookSlot(input: BookInput): Promise<BookResult> {
  const startMs = Date.parse(input.start);
  const fake = (): BookResult => ({ ok: true, invited: true, email: input.email, startIso: input.start, minutes: 30, google: "", ics: "", outlook: "", title: "" });
  // Bots: act as if it worked, save nothing.
  if ((input.website ?? "").trim() || (input.shownAt && Date.now() - input.shownAt < 2500)) return fake();
  if (!Number.isFinite(startMs)) return { ok: false, error: "time" };
  const db = anonDb();
  const info = await loadBookingPage(db, String(input.slug ?? "").toLowerCase());
  if (!info) return { ok: false, error: "off" };
  const proof = await bookingProof(info.user_id);
  if (!proof || !info.ready) return { ok: false, error: "not_ready" };

  // Still free right now? (calendar checked again, not trusted from the page)
  const { busy, conn } = await busyTimes(db, info);
  if (!freeSlots(info, busy, Date.now()).includes(startMs)) return { ok: false, error: "taken" };

  const h = await headers();
  const ip = h.get("cf-connecting-ip") || h.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
  const { data, error } = await db.rpc("booking_create", {
    p_user: info.user_id, p_proof: proof,
    p: { start: new Date(startMs).toISOString(), name: input.name, email: input.email, company: input.company, phone: input.phone, note: input.note, lang: input.lang, ip_hash: await visitorHash(ip) },
  });
  if (error) return { ok: false, error: "failed" };
  const r = data as { ok: boolean; error?: string; id: string; contact_id: string; title: string; meeting_min: number; video: boolean; meeting_url?: string | null };
  if (!r?.ok) return { ok: false, error: r?.error ?? "failed" };

  const startIso = new Date(startMs).toISOString();
  const minutes = r.meeting_min;
  const name = input.name.trim().slice(0, 120);
  const company = (input.company ?? "").trim().slice(0, 160);
  const title = `Tudela Draws: ${info.name} / ${name}${company ? ` (${company})` : ""}`.slice(0, 200);
  const base = process.env.APP_URL?.replace(/\/$/, "") || "https://tudela-crm.fvanoordt3.workers.dev";
  // The rep's own Teams link (if saved) goes in the invite instead of a new Meet/Teams link.
  const repLink = meetingLink(r.meeting_url);
  const forGuest = [repLink ? meetingLines(repLink, input.lang === "it" ? "it" : "en") : "", (input.note ?? "").trim().slice(0, 1500), [input.phone?.trim(), input.email.trim()].filter(Boolean).join(" · ")].filter(Boolean).join("\n\n");
  let invited = false;
  if (conn) {
    const ev = await createEvent(conn, {
      title, startIso, minutes, details: [forGuest, `Tudela Draws CRM: ${base}/contacts/${r.contact_id}`].filter(Boolean).join("\n\n"),
      location: repLink ? meetingName(repLink) : undefined,
      invite: { email: input.email.trim().toLowerCase(), name }, video: r.video && !repLink, requestId: r.id,
    });
    if (ev.ok) {
      invited = true;
      await db.rpc("booking_attach", { p_user: info.user_id, p_proof: proof, p_id: r.id, p_event: `${conn.provider}:${ev.id}`, p_uid: ev.uid });
    }
  }
  const links = timedCalendarLinks(title, startIso, minutes, forGuest);
  return { ok: true, invited, email: input.email.trim(), startIso, minutes, google: links.google, ics: links.ics, outlook: outlookLink(title, startIso, minutes, forGuest), title };
}

