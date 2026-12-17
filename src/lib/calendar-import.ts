// Calendar to CRM: read a rep's own calendar (the secret iCal address that Google Calendar,
// Outlook or iCloud give out), list the events in a window, and match them to contacts.
// Read-only: we never write to the calendar. The address is a secret: it is kept only in
// the signed-in rep's own account and never shown to anyone else.
import ICAL from "ical.js";
import { localDate } from "@/lib/dates";

export interface CalEvent {
  uid: string;
  title: string;
  start: string; // ISO time, or YYYY-MM-DD for an all-day event
  end: string;
  allDay: boolean;
  location: string;
  attendees: string[]; // lowercase emails
  description: string;
  /** From a connected Google/Outlook account only: what's needed to open and change the booking. */
  id?: string;
  /** the full description as plain text (the agenda), not cut short */
  notes?: string;
  /** opens the event in Google Calendar / Outlook */
  link?: string | null;
  /** Meet / Teams link */
  video?: string | null;
  organizer?: string | null;
  /** I organise it (or guests may change it), so time and agenda can be changed from the CRM */
  canEdit?: boolean;
}

const HOSTS = [/^calendar\.google\.com$/, /^outlook\.(office365|live|office)\.com$/, /^([a-z0-9-]+\.)?office365\.com$/, /^([a-z0-9-]+\.)?icloud\.com$/, /^([a-z0-9-]+\.)?outlook\.com$/];

/** webcal:// to https://, and only the calendar providers we know (this is fetched by our server). */
export function normalizeIcsUrl(input: string): string | null {
  let s = input.trim().replace(/^webcal:\/\//i, "https://");
  if (!/^https:\/\//i.test(s)) return null;
  try {
    const u = new URL(s);
    if (u.username || u.password || u.port) return null;
    if (!HOSTS.some((re) => re.test(u.hostname.toLowerCase()))) return null;
    s = u.toString();
    return s.length <= 600 ? s : null;
  } catch { return null; }
}

/** Download the calendar text. Redirects are followed by hand so each hop is checked against the same list. */
export async function fetchCalendar(url: string): Promise<{ ok: true; text: string } | { ok: false; reason: "bad_link" | "unreachable" | "not_calendar" | "too_big" }> {
  let current = normalizeIcsUrl(url);
  if (!current) return { ok: false, reason: "bad_link" };
  try {
    for (let hop = 0; hop < 3; hop++) {
      const res = await fetch(current, { redirect: "manual", signal: AbortSignal.timeout(8000), headers: { accept: "text/calendar, */*" }, cache: "no-store" });
      if (res.status >= 300 && res.status < 400) {
        const next = normalizeIcsUrl(new URL(res.headers.get("location") ?? "", current).toString());
        if (!next) return { ok: false, reason: "bad_link" };
        current = next;
        continue;
      }
      if (!res.ok) return { ok: false, reason: res.status === 404 || res.status === 403 ? "bad_link" : "unreachable" };
      if (Number(res.headers.get("content-length") ?? 0) > 12_000_000) return { ok: false, reason: "too_big" };
      const text = await res.text();
      if (text.length > 12_000_000) return { ok: false, reason: "too_big" };
      if (!/BEGIN:VCALENDAR/.test(text)) return { ok: false, reason: "not_calendar" };
      return { ok: true, text };
    }
  } catch { return { ok: false, reason: "unreachable" }; }
  return { ok: false, reason: "unreachable" };
}

const mailOf = (v: unknown) => String(v ?? "").replace(/^mailto:/i, "").trim().toLowerCase();

/** Events overlapping [fromMs, toMs), recurring ones expanded, soonest first. */
export function parseCalendar(ics: string, fromMs: number, toMs: number): CalEvent[] {
  const jcal = ICAL.parse(ics);
  const root = new ICAL.Component(jcal);
  for (const tz of root.getAllSubcomponents("vtimezone")) {
    try { ICAL.TimezoneService.register(tz); } catch { /* a zone we can't read: those events are read as UTC */ }
  }
  const comps = root.getAllSubcomponents("vevent");
  const byUid = new Map<string, { master?: ICAL.Event; overrides: ICAL.Event[] }>();
  for (const c of comps) {
    if (String(c.getFirstPropertyValue("status") ?? "").toUpperCase() === "CANCELLED") continue;
    const ev = new ICAL.Event(c);
    const slot = byUid.get(ev.uid) ?? { overrides: [] };
    if (c.hasProperty("recurrence-id")) slot.overrides.push(ev); else slot.master = ev;
    byUid.set(ev.uid, slot);
  }
  const out: CalEvent[] = [];
  const push = (ev: ICAL.Event, start: ICAL.Time, end: ICAL.Time) => {
    const allDay = start.isDate;
    const s = allDay ? start.toString() : start.toJSDate().toISOString();
    const e = allDay ? end.toString() : end.toJSDate().toISOString();
    const atts: string[] = [];
    for (const a of ev.attendees ?? []) { const m = mailOf(a.getFirstValue()); if (m) atts.push(m); }
    const org = ev.component.getFirstProperty("organizer");
    if (org) { const m = mailOf(org.getFirstValue()); if (m) atts.push(m); }
    out.push({ uid: ev.uid, title: ev.summary || "", start: s, end: e, allDay, location: ev.location || "", attendees: Array.from(new Set(atts)), description: String(ev.description || "").slice(0, 600) });
  };
  const inWindow = (startMs: number, endMs: number) => startMs < toMs && Math.max(endMs, startMs + 1) > fromMs;
  for (const { master, overrides } of byUid.values()) {
    if (!master) { for (const o of overrides) { const s = o.startDate.toJSDate().getTime(); if (inWindow(s, o.endDate.toJSDate().getTime())) push(o, o.startDate, o.endDate); } continue; }
    if (!master.isRecurring()) {
      const s = master.startDate.toJSDate().getTime();
      if (inWindow(s, master.endDate.toJSDate().getTime())) push(master, master.startDate, master.endDate);
      continue;
    }
    for (const o of overrides) { try { master.relateException(o); } catch { /* ignore a stray override */ } }
    const it = master.iterator();
    const dur = master.duration;
    for (let n = 0, next = it.next(); next && n < 4000; next = it.next(), n++) {
      const s = next.toJSDate().getTime();
      if (s >= toMs) break;
      const d = master.getOccurrenceDetails(next);
      const e = d.endDate ? d.endDate.toJSDate().getTime() : s + dur.toSeconds() * 1000;
      if (!inWindow(d.startDate.toJSDate().getTime(), e)) continue;
      push(d.item, d.startDate, d.endDate ?? next);
    }
  }
  out.sort((a, b) => a.start.localeCompare(b.start));
  return out;
}

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9@. ]+/g, " ").replace(/\s+/g, " ").trim();

export interface MatchContact { id: string; full_name: string; email: string | null; company_name: string | null; company_id: string | null }

/** The contact an event is about: an attendee's email, else a full name in the title. */
export function matchContact(ev: CalEvent, contacts: MatchContact[], myEmail?: string | null): MatchContact | null {
  const me = (myEmail ?? "").toLowerCase();
  for (const a of ev.attendees) {
    if (a === me) continue;
    const hit = contacts.find((c) => c.email && c.email.toLowerCase() === a);
    if (hit) return hit;
  }
  const hay = ` ${fold(`${ev.title} ${ev.description}`)} `;
  let best: MatchContact | null = null;
  for (const c of contacts) {
    const n = fold(c.full_name);
    if (n.split(" ").length < 2 || n.length < 5) continue;
    if (hay.includes(` ${n} `) && (!best || n.length > fold(best.full_name).length)) best = c;
  }
  return best;
}

/** Every contact on an event: all attendees we know by email, else the one named in the title. Plus the guests we don't know. */
export function matchContacts(ev: CalEvent, contacts: MatchContact[], myEmail?: string | null): { known: MatchContact[]; unknown: string[] } {
  const me = (myEmail ?? "").toLowerCase();
  const byEmail = new Map(contacts.filter((c) => c.email).map((c) => [c.email!.toLowerCase(), c]));
  const known: MatchContact[] = [];
  const unknown: string[] = [];
  for (const a of ev.attendees) {
    if (!a || a === me) continue;
    const hit = byEmail.get(a);
    if (hit) { if (!known.some((k) => k.id === hit.id)) known.push(hit); } else unknown.push(a);
  }
  if (!known.length) { const one = matchContact(ev, contacts, myEmail); if (one) known.push(one); }
  return { known, unknown };
}

/** Our own colleagues and room/resource calendars are not people to add to the CRM. */
export const isAddable = (email: string, ownDomains: string[]) => {
  const d = email.split("@")[1] ?? "";
  return !!d && !ownDomains.includes(d) && !/resource\.calendar\.google\.com$|group\.calendar\.google\.com$|^noreply|no-reply/.test(email);
};

/** Events the CRM itself put in the calendar carry this line in their description. */
export const fromCrm = (ev: CalEvent) => /Tudela Draws CRM:/.test(ev.description);

export const guessType = (title: string): "call" | "visit" | "meeting" =>
  /\b(call|phone|chiamat\w*|telefon\w*)\b/i.test(title) ? "call" : /\b(visit\w*|ride[- ]?along|tasting|degustazion\w*|store check)\b/i.test(title) ? "visit" : "meeting";

/** The marker stored on a logged activity (its subject) so an event is never logged twice. */
export const eventMarker = (uid: string, start: string) => `cal:${uid}@${start}`.slice(0, 200);

/** Today's date (US Eastern) of an event start, for grouping. */
export const eventDay = (ev: CalEvent, tz?: string) => (ev.allDay ? ev.start.slice(0, 10) : localDate(new Date(ev.start), tz));

/** A first guess at a guest's name from their email: "anna.rossi@shop.com" -> Anna Rossi. Single words stay as the first name. */
export function guestFromEmail(email: string): { first: string; last: string; domain: string } {
  const [local = "", domain = ""] = email.trim().toLowerCase().split("@");
  const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);
  const words = local.replace(/\+.*$/, "").replace(/\d+/g, "").split(/[._-]+/).filter((w) => w.length > 1);
  if (words.length >= 2) return { first: cap(words[0]), last: words.slice(1).map(cap).join(" "), domain };
  return { first: words[0] ? cap(words[0]) : "", last: "", domain };
}
