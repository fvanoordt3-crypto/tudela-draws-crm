"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getTz, requireProfile } from "@/lib/session";
import { eventDay, eventMarker, fetchCalendar, fromCrm, guessType, isAddable, matchContacts, normalizeIcsUrl, parseCalendar, type CalEvent, type MatchContact } from "@/lib/calendar-import";
import { connectionRow, createEvent, getAccessToken, isConnection, listEvents, markConnection, revoke, updateEvent } from "@/lib/oauth";
import { timedCalendarLinks } from "@/lib/calendar-links";
import { keepCrmMarker, type Provider } from "@/lib/calendar-api";
import { meetingLines, meetingLink, meetingName } from "@/lib/meeting-link";
import { contactsToLogInvite, heldBody, inviteBody, inviteMarker, scheduledBody, scheduledMarker, uidFromInvite } from "@/lib/invite-log";

const REASON = {
  bad_link: "That does not look like a Google, Outlook or iCloud calendar address. Copy the 'Secret address in iCal format'.",
  unreachable: "We could not reach that calendar. Check the address and try again.",
  not_calendar: "That address did not return a calendar.",
  too_big: "That calendar is too large.",
} as const;

type CalContact = { id: string; name: string; company: string | null; company_id: string | null; email?: string | null };
export interface CalRow {
  ev: CalEvent; day: string; type: string; logged: boolean;
  /** the first contact (kept for older callers) and every contact on the event */
  contact: CalContact | null; contacts: CalContact[];
  /** guests whose email isn't in the CRM yet (not colleagues or meeting rooms) */
  unknown: string[];
  /** put in the calendar by the CRM, so it is logged by itself once it has happened */
  crm: boolean;
}

/** Company email domains: colleagues are never offered as "add to CRM". */
const OWN_DOMAINS = ["tudeladraws.com"];

/** Is a calendar linked for this rep? (the address itself is never sent to the browser) */
export async function calendarLinked(): Promise<boolean> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  return Boolean(data.user?.user_metadata?.calendar_ics);
}

export async function linkCalendar(url: string): Promise<{ ok?: true; events?: number; error?: string }> {
  await requireProfile();
  const pasted = (url.match(/(?:https?|webcal):\/\/\S+/i)?.[0] ?? url).trim();
  if (/calendar\.google\.com\/calendar\/(u\/\d+\/)?(r|embed|render)\b/i.test(pasted)) return { error: "Esa es una página de Google Calendar, no la dirección secreta. En Configuración de Google Calendar, abre tu calendario, baja a Integrar calendario y copia la Dirección secreta en formato iCal (termina en .ics)." };
  const clean = normalizeIcsUrl(pasted);
  if (!clean) return { error: REASON.bad_link };
  const res = await fetchCalendar(clean);
  if (!res.ok) return { error: REASON[res.reason] };
  const now = Date.now();
  const events = parseCalendar(res.text, now - 7 * 86400000, now + 14 * 86400000);
  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ data: { calendar_ics: clean } });
  if (error) return { error: error.message };
  revalidatePath("/"); revalidatePath("/account");
  return { ok: true, events: events.length };
}

export async function unlinkCalendar() {
  await requireProfile();
  const supabase = await createClient();
  await supabase.auth.updateUser({ data: { calendar_ics: null } });
  revalidatePath("/"); revalidatePath("/account");
  return { ok: true };
}

/** How the calendar is linked, and whether it is working right now. */
export interface CalStatus {
  mode: "google" | "microsoft" | "ics" | "none";
  working: boolean;
  email?: string | null;
  error?: string;
  checkedAt?: string;
  canSend?: boolean;
  /** the time zone the linked calendar is set to (Google only) */
  zone?: string | null;
}

/** My calendar events in a window: through the connected Google/Microsoft account, else the pasted iCal address. */
async function readMyCalendar(fromMs: number, toMs: number): Promise<{ status: CalStatus; events: CalEvent[] }> {
  const supabase = await createClient();
  const conn = await getAccessToken(supabase);
  if (conn) {
    if (!isConnection(conn)) return { status: { mode: conn.provider, working: false, email: conn.email, error: conn.error }, events: [] };
    const r = await listEvents(conn, fromMs, toMs);
    const row = await connectionRow(supabase);
    if (!r.ok) { if (row) await markConnection(supabase, row.user_id, false, r.error); return { status: { mode: conn.provider, working: false, email: conn.email, error: r.error, canSend: conn.canSend }, events: [] }; }
    // Note when it last worked (at most every 10 minutes).
    if (row && (row.status !== "ok" || !row.last_ok_at || Date.now() - Date.parse(row.last_ok_at) > 600_000)) await markConnection(supabase, row.user_id, true);
    return { status: { mode: conn.provider, working: true, email: conn.email, checkedAt: new Date().toISOString(), canSend: conn.canSend, zone: r.zone ?? null }, events: r.events };
  }
  const { data: u } = await supabase.auth.getUser();
  const link = u.user?.user_metadata?.calendar_ics as string | undefined;
  if (!link) return { status: { mode: "none", working: false }, events: [] };
  const res = await fetchCalendar(link);
  if (!res.ok) return { status: { mode: "ics", working: false, error: REASON[res.reason] }, events: [] };
  return { status: { mode: "ics", working: true, checkedAt: new Date().toISOString() }, events: parseCalendar(res.text, fromMs, toMs) };
}

/** Live check for the Account page and the "Test now" button. */
export async function calendarStatus(): Promise<CalStatus & { events: number }> {
  await requireProfile();
  const now = Date.now();
  const { status, events } = await readMyCalendar(now, now + 14 * 86400000);
  return { ...status, events: events.length };
}

/** Forget the connected Google/Microsoft account (and tell Google to drop it too). */
export async function disconnectCalendar() {
  const me = await requireProfile();
  const supabase = await createClient();
  const row = await connectionRow(supabase);
  if (row) { await revoke(row.provider, row.refresh_token_enc); await supabase.from("calendar_connections").delete().eq("user_id", me.id); }
  revalidatePath("/"); revalidatePath("/account");
  return { ok: true };
}

/**
 * My calendar from the Monday of last week to two weeks ahead. Each event is matched to contacts
 * (any guest whose email is in the CRM, whoever owns them, else a full name in the title).
 * Events the CRM put in the calendar are logged as activities by themselves once they have happened.
 */
export async function loadCalendar(range?: { from: number; to: number }): Promise<{ linked: boolean; error?: string; status: CalStatus; rows: CalRow[]; autoLogged: number }> {
  const me = await requireProfile();
  const supabase = await createClient();
  const now = Date.now();
  // Default: last week to two weeks ahead. My day's week calendar widens it to the week being looked at.
  const from = range?.from ?? now - 9 * 86400000;
  const to = range?.to ?? now + 16 * 86400000;
  const [{ status, events }, tz] = await Promise.all([readMyCalendar(from, to), getTz()]);
  const linked = status.mode !== "none";
  if (!linked) return { linked, status, rows: [], autoLogged: 0 };
  if (!status.working) return { linked, status, error: status.error, rows: [], autoLogged: 0 };
  if (!events.length) return { linked, status, rows: [], autoLogged: 0 };
  const myDomain = (me.email ?? "").split("@")[1]?.toLowerCase();
  const own = Array.from(new Set([...OWN_DOMAINS, ...(myDomain && !/gmail|outlook|hotmail|yahoo|icloud/.test(myDomain) ? [myDomain] : [])]));
  const guests = Array.from(new Set(events.flatMap((e) => e.attendees))).filter((a) => a && a !== (me.email ?? "").toLowerCase()).slice(0, 300);
  const [{ data: mine }, { data: byMail }, { data: done }] = await Promise.all([
    supabase.from("contacts").select("id, full_name, email, company_name, company_id").eq("owner_id", me.id).is("deleted_at", null).limit(5000),
    guests.length ? supabase.from("contacts").select("id, full_name, email, company_name, company_id").in("email", guests).is("deleted_at", null) : Promise.resolve({ data: [] }),
    supabase.from("activities").select("subject").eq("owner_id", me.id).like("subject", "cal:%").gte("occurred_at", new Date(from - 2 * 86400000).toISOString()).lt("occurred_at", new Date(to).toISOString()).limit(2000),
  ]);
  const have = new Set((done ?? []).map((d) => d.subject));
  // Invites I sent from the CRM (logged when sent; an invite can go out weeks before the meeting).
  const { data: invRows } = await supabase.from("activities").select("id, subject, body, contact_id, occurred_at").eq("owner_id", me.id).or("subject.like.inv:%,subject.like.sch:%")
    .gte("occurred_at", new Date(from - 90 * 86400000).toISOString()).limit(2000);
  type Inv = { id: string; subject: string; body: string | null; contact_id: string | null; occurred_at: string };
  const invByUid = new Map<string, Inv[]>();
  for (const a of (invRows ?? []) as Inv[]) { const u = uidFromInvite(a.subject); if (u) invByUid.set(u, [...(invByUid.get(u) ?? []), a]); }
  const list = [...((byMail ?? []) as MatchContact[]), ...((mine ?? []) as MatchContact[])];
  const toCal = (m: MatchContact): CalContact => ({ id: m.id, name: m.full_name, company: m.company_name, company_id: m.company_id, email: m.email?.toLowerCase() ?? null });
  const rows: CalRow[] = events.map((ev) => {
    const m = matchContacts(ev, list, me.email);
    const contacts = m.known.map(toCal);
    return {
      ev, day: eventDay(ev, tz), type: guessType(ev.title), contact: contacts[0] ?? null, contacts,
      unknown: m.unknown.filter((e) => isAddable(e, own)).slice(0, 5),
      logged: have.has(eventMarker(ev.uid, ev.start)), crm: fromCrm(ev),
    };
  });

  // Booked from the CRM and now over: log it on each contact and tick off the planned task (once).
  let autoLogged = 0;
  if (me.role !== "viewer") {
    // Invites I sent from the CRM to contacts that weren't logged yet (sent before this was built, or the guest
    // was added to the CRM afterwards): log them now. Ones already logged follow a moved meeting.
    let invWrites = 0;
    for (const r of rows) {
      if (invWrites >= 20 || r.logged || Date.parse(r.ev.end) < now || !r.crm) continue;
      const sent = invByUid.get(r.ev.uid) ?? [];
      const todo = contactsToLogInvite(r.ev, r.contacts, [me.email, status.email], new Set(sent.map((a) => a.contact_id ?? "")));
      if (todo.length) { invWrites++; await logInvites(supabase, me.id, r.ev.uid, todo, r.ev.title, r.ev.start); }
      for (const a of sent) {
        const sch = a.subject.startsWith("sch:");
        const lang = (sch ? /^(Chiamata|Incontro|Visita)\b/.test(a.body ?? "") : a.body?.startsWith("Invito")) ? "it" : "en";
        const body = sch ? scheduledBody(r.ev.title, r.ev.start, lang) : inviteBody(r.ev.title, r.ev.start, lang);
        if (a.body !== body && invWrites < 20) { invWrites++; await supabase.from("activities").update({ body }).eq("id", a.id).eq("owner_id", me.id); }
      }
    }
    // Planned visits from "Plan a day" are confirmed with the Visited button instead (the visit may not happen).
    const over = rows.filter((r) => r.crm && !/^(Visit|Visita): /.test(r.ev.title) && !r.logged && (r.contacts.length || invByUid.has(r.ev.uid)) && !r.ev.allDay && Date.parse(r.ev.end) < now && Date.parse(r.ev.start) > now - 8 * 86400000);
    for (const r of over.slice(0, 20)) {
      const marker = eventMarker(r.ev.uid, r.ev.start);
      // The "invite sent" entries become the meeting itself (same entry, now held), so it is never logged twice.
      const sent = invByUid.get(r.ev.uid) ?? [];
      let failed = false;
      for (const a of sent) {
        const { error } = await supabase.from("activities").update({
          type: r.type, subject: marker, outcome: null, body: heldBody(r.ev.title, r.ev.location, a.occurred_at), occurred_at: r.ev.start,
        }).eq("id", a.id).eq("owner_id", me.id);
        if (error) failed = true;
      }
      const has = new Set(sent.map((a) => a.contact_id));
      const rest = r.contacts.filter((c) => !has.has(c.id));
      if (rest.length) {
        const { error } = await supabase.from("activities").insert(rest.map((c) => ({
          type: r.type, subject: marker, body: heldBody(r.ev.title, r.ev.location, null),
          contact_id: c.id, company_id: c.company_id, owner_id: me.id, occurred_at: r.ev.start,
        })));
        if (error) failed = true;
      }
      if (failed && !sent.length) continue;
      r.logged = true; autoLogged++;
      const at = Date.parse(r.ev.start);
      await supabase.from("tasks").update({ status: "done", completed_at: new Date().toISOString() })
        .eq("assignee_id", me.id).eq("status", "open").in("contact_id", r.contacts.map((c) => c.id))
        .gte("due_at", new Date(at - 60000).toISOString()).lte("due_at", new Date(at + 60000).toISOString());
    }
  }
  return { linked, status, rows, autoLogged };
}

/** One tap: record a calendar event as an activity on the matched contact (once). */
export async function logCalendarEvent(input: { contactId: string; uid: string; start: string; title: string; type: string; outcome?: string | null }) {
  const me = await requireProfile();
  const supabase = await createClient();
  const marker = eventMarker(input.uid, input.start);
  const { data: dup } = await supabase.from("activities").select("id").eq("owner_id", me.id).eq("subject", marker).eq("contact_id", input.contactId).limit(1);
  if (dup?.length) return { ok: true as const, already: true };
  const type = ["call", "visit", "meeting"].includes(input.type) ? input.type : "meeting";
  const when = /^\d{4}-\d{2}-\d{2}$/.test(input.start) ? `${input.start}T12:00:00Z` : input.start;
  // The invite I sent for this booking becomes the meeting (one entry, not two).
  const { data: sent } = await supabase.from("activities").select("id, occurred_at").eq("owner_id", me.id).eq("subject", inviteMarker(input.uid)).eq("contact_id", input.contactId).limit(1);
  if (sent?.length) {
    const { error } = await supabase.from("activities").update({
      type, subject: marker, body: heldBody(input.title, "", sent[0].occurred_at), outcome: input.outcome ?? null, occurred_at: when,
    }).eq("id", sent[0].id);
    if (error) return { error: error.message };
  } else {
    // On the person's company too, so the meeting shows on the account.
    const { data: c } = await supabase.from("contacts").select("company_id").eq("id", input.contactId).maybeSingle();
    const { error } = await supabase.from("activities").insert({
      type, subject: marker, body: `From my calendar: ${input.title}`.slice(0, 500), outcome: input.outcome ?? null,
      contact_id: input.contactId, company_id: c?.company_id ?? null, owner_id: me.id, occurred_at: when,
    });
    if (error) return { error: error.message };
  }
  revalidatePath("/"); revalidatePath(`/contacts/${input.contactId}`);
  return { ok: true as const };
}


export interface ScheduleInput {
  contactId: string;
  kind: "call" | "meeting" | "visit";
  startIso: string;
  minutes: number;
  notes?: string;
  invite?: boolean;
  video?: boolean;
  /** The rep's own Teams/Zoom link (Settings → Video meetings), written into the invite. */
  meetingUrl?: string;
  lang?: "en" | "it";
}

export type ScheduleResult =
  | { error: string }
  | { ok: true; pushed: true; provider: Provider; link: string | null; video: string | null; invited: string | null; title: string; logged?: boolean }
  | { ok: true; pushed: false; why?: string; title: string; google: string; ics: string; logged?: boolean; video?: string | null };

/**
 * Schedule from the CRM: it goes on My Day (a task) and, when the rep's Google/Microsoft account is connected,
 * straight into their calendar, with an invite to the contact if asked. Otherwise one-tap "add to calendar" links.
 */
export async function scheduleMeeting(input: ScheduleInput): Promise<ScheduleResult> {
  const me = await requireProfile();
  if (me.role === "viewer") return { error: "Las cuentas de solo lectura no pueden agendar." };
  const it = input.lang === "it";
  const start = Date.parse(input.startIso);
  if (!Number.isFinite(start)) return { error: it ? "Fecha u hora no válida." : "That date or time is not valid." };
  if (start < Date.now() - 3600_000) return { error: it ? "Esa hora ya pasó." : "That time has already passed." };
  const minutes = Math.min(Math.max(Math.round(input.minutes || 30), 5), 600);
  const kind = (["call", "meeting", "visit"] as const).includes(input.kind) ? input.kind : "meeting";
  const supabase = await createClient();
  const { data: c } = await supabase.from("contacts").select("id, full_name, email, phone, mobile, company_name, company_id, city, province, custom").eq("id", input.contactId).is("deleted_at", null).maybeSingle();
  if (!c) return { error: it ? "Contacto no encontrado." : "No se encontró el contacto." };
  const label = it ? { call: "Llamada", meeting: "Reunión", visit: "Visita" }[kind] : { call: "Call", meeting: "Meeting", visit: "Visit" }[kind];
  const title = `${label}: ${c.full_name}${c.company_name ? ` (${c.company_name})` : ""}`.slice(0, 200);
  const custom = (c.custom ?? {}) as { street?: string; zip?: string };
  const address = kind === "visit" ? [c.company_name, custom.street, [c.city, c.province, custom.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ") : "";
  const startIso = new Date(start).toISOString();
  const notes = (input.notes ?? "").trim().slice(0, 1500);
  const myLink = kind === "visit" ? null : meetingLink(input.meetingUrl);

  const { data: task, error } = await supabase.from("tasks").insert({
    title, due_at: startIso, kind: kind === "meeting" ? "follow_up" : kind, assignee_id: me.id, contact_id: c.id, company_id: c.company_id,
  }).select("id").single();
  if (error) return { error: error.message };
  revalidatePath("/"); revalidatePath(`/contacts/${c.id}`);

  const crmLink = `${process.env.APP_URL?.replace(/\/$/, "") || "https://tudela-crm.fvanoordt3.workers.dev"}/contacts/${c.id}`;
  const details = [myLink ? meetingLines(myLink, it ? "it" : "en") : "", notes, [c.mobile || c.phone, c.email].filter(Boolean).join(" · "), `Tudela Draws CRM: ${crmLink}`].filter(Boolean).join("\n\n");
  // Booked = on the contact's history right away ("Call scheduled · Fri 12 Dec, 10:00 AM ET"), invite or not.
  const logScheduled = async (ref: string) => {
    await supabase.from("activities").insert({
      type: "note", outcome: "meeting_set", subject: scheduledMarker(kind, ref), body: scheduledBody(title, startIso, it ? "it" : "en"),
      contact_id: c.id, company_id: c.company_id, owner_id: me.id,
    });
    revalidatePath(`/contacts/${c.id}`); if (c.company_id) revalidatePath(`/companies/${c.company_id}`);
  };
  const fallback = async (why?: string): Promise<ScheduleResult> => {
    await logScheduled(`task-${task.id}`);
    return { ok: true, pushed: false, why, title, logged: true, video: myLink, ...timedCalendarLinks(title, startIso, minutes, details) };
  };

  const conn = await getAccessToken(supabase);
  if (!conn) return fallback();
  if (!isConnection(conn)) return fallback(conn.error);
  const inviteTo = input.invite && c.email ? { email: c.email, name: c.full_name } : null;
  const r = await createEvent(conn, { title, startIso, minutes, details, location: (address || (myLink ? meetingName(myLink) : "")) || undefined, invite: inviteTo, video: Boolean(input.video) && kind !== "visit" && !myLink, requestId: task.id });
  if (!r.ok) return fallback(r.error);
  // Remember it is in their calendar so the subscribe feed doesn't show it twice (column added 8 Dec; ignore if missing).
  await supabase.from("tasks").update({ external_event_id: `${conn.provider}:${r.id}`.slice(0, 300) }).eq("id", task.id);
  // Sending the invite is the outreach: logged on the contact now, accepted or not.
  const logged = inviteTo ? await logInvites(supabase, me.id, r.uid, [{ id: c.id, company_id: c.company_id }], title, startIso, it ? "it" : "en") : 0;
  if (logged) { revalidatePath(`/contacts/${c.id}`); if (c.company_id) revalidatePath(`/companies/${c.company_id}`); }
  else await logScheduled(r.uid || `task-${task.id}`);
  return { ok: true, pushed: true, provider: conn.provider, link: r.link, video: r.video ?? myLink, invited: inviteTo?.email ?? null, title, logged: true };
}


export interface NewEventInput {
  title: string;
  kind: "call" | "meeting" | "visit";
  startIso: string;
  minutes: number;
  location?: string;
  notes?: string;
  /** contacts picked from the CRM, and plain emails typed in */
  contactIds: string[];
  emails: string[];
  video?: boolean;
  /** a Teams/Zoom/Meet link pasted by the rep: goes at the top of the invite */
  meetingUrl?: string;
  lang?: "en" | "it";
}

export type NewEventResult =
  | { error: string }
  | { ok: true; pushed: boolean; why?: string; link: string | null; video: string | null; google?: string; ics?: string; planned: number; unknown: { email: string; name: string }[]; guestEmails?: string[]; logged?: number; inviteContactIds?: string[]; startIso?: string };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * New event from My Day, like in Google/Outlook: any title, time and guests. Guests can be CRM contacts
 * (typed by name) or plain emails. Each contact gets the planned call/meeting/visit on My Day, the event goes
 * in the rep's calendar with the invites, and once it is over it is logged on those contacts by itself.
 * Guests the CRM doesn't know come back so the rep can add them in one tap.
 */
export async function createCalendarEvent(input: NewEventInput): Promise<NewEventResult> {
  const me = await requireProfile();
  if (me.role === "viewer") return { error: "Las cuentas de solo lectura no pueden agendar." };
  const it = input.lang === "it";
  const title = input.title.trim().slice(0, 200);
  if (!title) return { error: it ? "Escribe un título." : "Give the event a title." };
  const start = Date.parse(input.startIso);
  if (!Number.isFinite(start)) return { error: it ? "Fecha u hora no válida." : "That date or time is not valid." };
  const minutes = Math.min(Math.max(Math.round(input.minutes || 30), 5), 600);
  const kind = (["call", "meeting", "visit"] as const).includes(input.kind) ? input.kind : "meeting";
  const supabase = await createClient();
  const ids = Array.from(new Set(input.contactIds)).slice(0, 20);
  const typed = Array.from(new Set(input.emails.map((e) => e.trim().toLowerCase()).filter((e) => EMAIL.test(e)))).slice(0, 20);
  const [{ data: picked }, { data: byMail }] = await Promise.all([
    ids.length ? supabase.from("contacts").select("id, full_name, email, company_id").in("id", ids).is("deleted_at", null) : Promise.resolve({ data: [] }),
    typed.length ? supabase.from("contacts").select("id, full_name, email, company_id").in("email", typed).is("deleted_at", null) : Promise.resolve({ data: [] }),
  ]);
  type C = { id: string; full_name: string; email: string | null; company_id: string | null };
  const contacts = new Map<string, C>();
  for (const c of [...((picked ?? []) as C[]), ...((byMail ?? []) as C[])]) contacts.set(c.id, c);
  const knownMail = new Set([...contacts.values()].map((c) => (c.email ?? "").toLowerCase()).filter(Boolean));
  const unknown = typed.filter((e) => !knownMail.has(e)).map((e) => ({ email: e, name: "" }));
  const startIso = new Date(start).toISOString();

  // On My Day for each contact (the weekly log shows them as planned).
  if (contacts.size) {
    const { error } = await supabase.from("tasks").insert([...contacts.values()].map((c) => ({
      title: title.slice(0, 200), due_at: startIso, kind: kind === "meeting" ? "follow_up" : kind, assignee_id: me.id, contact_id: c.id, company_id: c.company_id,
    })));
    if (error) return { error: error.message };
  }
  revalidatePath("/"); revalidatePath("/log");

  const base = process.env.APP_URL?.replace(/\/$/, "") || "https://tudela-crm.fvanoordt3.workers.dev";
  const first = [...contacts.values()][0];
  const notes = (input.notes ?? "").trim().slice(0, 1500);
  const pasted = kind === "visit" ? null : meetingLink(input.meetingUrl);
  if (input.meetingUrl?.trim() && kind !== "visit" && !pasted) return { error: it ? "El enlace de la reunión debe empezar con https://" : "The meeting link must start with https://" };
  const details = [pasted ? meetingLines(pasted, it ? "it" : "en") : "", notes, `Tudela Draws CRM: ${first ? `${base}/contacts/${first.id}` : base}`].filter(Boolean).join("\n\n");
  const guests = [...[...contacts.values()].filter((c) => c.email).map((c) => ({ email: c.email!, name: c.full_name })), ...unknown];
  const location = ((input.location ?? "").trim() || (pasted ? meetingName(pasted) : "")).slice(0, 300);
  const fallback = (why?: string): NewEventResult => ({ ok: true, pushed: false, why, link: null, video: pasted, planned: contacts.size, unknown, guestEmails: guests.map((g) => g.email), inviteContactIds: [...contacts.values()].filter((c) => c.email).map((c) => c.id), startIso, ...timedCalendarLinks(title, startIso, minutes, details) });

  const conn = await getAccessToken(supabase);
  if (!conn) return fallback();
  if (!isConnection(conn)) return fallback(conn.error);
  const r = await createEvent(conn, { title, startIso, minutes, details, location: location || undefined, invite: null, invites: guests, video: Boolean(input.video) && kind !== "visit" && !pasted, requestId: `${me.id.slice(0, 8)}-${start}` });
  if (!r.ok) return fallback(r.error);
  // Sending the invites is the outreach: logged now on every invited contact, accepted or not.
  const invited = [...contacts.values()].filter((c) => c.email);
  const logged = invited.length ? await logInvites(supabase, me.id, r.uid, invited, title, startIso, it ? "it" : "en") : 0;
  for (const c of invited) revalidatePath(`/contacts/${c.id}`);
  return { ok: true, pushed: true, link: r.link, video: r.video ?? pasted, planned: contacts.size, unknown, logged };
}

export interface EditEventInput {
  id: string;
  /** the agenda as it was when opened, to keep the "Tudela Draws CRM:" line */
  oldNotes: string;
  /** the start as it was, to move the CRM's planned tasks for this booking with it */
  oldStartIso?: string; oldTitle?: string;
  title?: string; startIso?: string; minutes?: number; location?: string; notes?: string;
  /** send the change to the guests (Google/Outlook email them the update) */
  notify: boolean;
  lang?: "en" | "it";
}

/**
 * Change a booking from My Day: time, length, title, place and agenda. Written straight into the rep's
 * Google/Outlook calendar (the same event, not a copy), so it shows there and the guests get the update.
 */
export async function updateCalendarEvent(input: EditEventInput): Promise<{ ok: true } | { error: string }> {
  const me = await requireProfile();
  const it = input.lang === "it";
  if (me.role === "viewer") return { error: it ? "Las cuentas de solo lectura no pueden editar." : "Read-only accounts can't change events." };
  if (!input.id) return { error: it ? "Evento no encontrado." : "Event not found." };
  const change: { title?: string; startIso?: string; minutes?: number; location?: string; notes?: string } = {};
  if (input.title !== undefined) {
    const t = input.title.trim().slice(0, 200);
    if (!t) return { error: it ? "Escribe un título." : "Give the event a title." };
    change.title = t;
  }
  if (input.startIso) {
    const s = Date.parse(input.startIso);
    if (!Number.isFinite(s)) return { error: it ? "Fecha u hora no válida." : "That date or time is not valid." };
    change.startIso = new Date(s).toISOString();
    change.minutes = Math.min(Math.max(Math.round(input.minutes || 30), 5), 24 * 60);
  }
  if (input.location !== undefined) change.location = input.location.trim().slice(0, 300);
  if (input.notes !== undefined) change.notes = keepCrmMarker(input.oldNotes ?? "", input.notes.replace(/\r/g, "")).slice(0, 8000);
  if (!Object.keys(change).length) return { ok: true };
  const supabase = await createClient();
  const conn = await getAccessToken(supabase);
  if (!conn) return { error: it ? "Conecta primero el calendario de Google u Outlook (Cuenta)." : "Connect your Google or Outlook calendar first (Account)." };
  if (!isConnection(conn)) return { error: conn.error };
  const r = await updateEvent(conn, input.id, change, input.notify);
  if (!r.ok) return { error: r.error };
  // Planned calls/meetings on My Day made for this booking move with it.
  const was = input.oldStartIso ? Date.parse(input.oldStartIso) : NaN;
  if (change.startIso && input.oldTitle && Number.isFinite(was) && Date.parse(change.startIso) !== was) {
    await supabase.from("tasks").update({ due_at: change.startIso }).eq("assignee_id", me.id).eq("status", "open").eq("title", input.oldTitle.slice(0, 200))
      .gte("due_at", new Date(was - 60000).toISOString()).lte("due_at", new Date(was + 60000).toISOString());
  }
  revalidatePath("/"); revalidatePath("/log");
  return { ok: true };
}

type Supa = Awaited<ReturnType<typeof createClient>>;

/**
 * "Invite sent" on each invited contact (and their company), once per booking: an email-type entry with
 * outcome "meeting set", dated when it went out. When the meeting is over it turns into the meeting itself.
 */
async function logInvites(supabase: Supa, ownerId: string, uid: string, contacts: { id: string; company_id: string | null }[], title: string, startIso: string, lang: "en" | "it" = "en"): Promise<number> {
  if (!uid || !contacts.length) return 0;
  const ids = contacts.map((c) => c.id);
  const [{ data: a }, { data: b }] = await Promise.all([
    supabase.from("activities").select("contact_id").eq("owner_id", ownerId).eq("subject", inviteMarker(uid)).in("contact_id", ids),
    supabase.from("activities").select("contact_id").eq("owner_id", ownerId).like("subject", `cal:${uid}@%`).in("contact_id", ids),
  ]);
  const already = new Set([...(a ?? []), ...(b ?? [])].map((x) => x.contact_id));
  const todo = contacts.filter((c) => !already.has(c.id));
  if (!todo.length) return 0;
  const { error } = await supabase.from("activities").insert(todo.map((c) => ({
    type: "email", outcome: "meeting_set", subject: inviteMarker(uid), body: inviteBody(title, startIso, lang),
    contact_id: c.id, company_id: c.company_id, owner_id: ownerId,
  })));
  return error ? 0 : todo.length;
}

/**
 * Calendar not connected: the rep emails the invite from their own mail app. That email is the outreach,
 * so it is logged on each invited contact when they tap (the screen offers Undo).
 */
export async function logInviteEmailed(contactIds: string[], title: string, startIso: string, lang: "en" | "it" = "en"): Promise<{ ids?: string[]; error?: string }> {
  const me = await requireProfile();
  if (me.role === "viewer") return { error: "not allowed" };
  const supabase = await createClient();
  const ids = Array.from(new Set(contactIds)).slice(0, 20);
  if (!ids.length) return { ids: [] };
  const { data: cs } = await supabase.from("contacts").select("id, company_id").in("id", ids).is("deleted_at", null);
  if (!cs?.length) return { error: "No se encontró el contacto." };
  const { data, error } = await supabase.from("activities").insert(cs.map((c) => ({
    type: "email", outcome: "meeting_set", subject: title.slice(0, 300), body: inviteBody(title, startIso, lang),
    contact_id: c.id, company_id: c.company_id, owner_id: me.id,
  }))).select("id");
  if (error) return { error: error.message };
  revalidatePath("/");
  for (const c of cs) revalidatePath(`/contacts/${c.id}`);
  return { ids: (data ?? []).map((d) => d.id as string) };
}
