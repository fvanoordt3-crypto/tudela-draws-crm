// Calendar invites are outreach: the moment a rep sends one from the CRM it is logged on each invited
// contact (and their company), whether or not the guest accepts. When the meeting is over the same
// entry becomes the meeting ("held"), so one booking never shows twice in the history.

import { dtf } from "@/lib/intl-cache";
/** Subject of the "invite sent" entry, tied to the calendar booking (its iCal UID). */
export const inviteMarker = (uid: string) => `inv:${uid}`.slice(0, 200);

/**
 * Subject of the "scheduled" entry when a call/meeting/visit is booked WITHOUT sending the contact an invite
 * (or before the calendar is connected): still shown on the contact from the moment it is booked.
 * `ref` is the calendar event's UID when it went in the calendar, else `task-<task id>`.
 */
export const scheduledMarker = (kind: "call" | "meeting" | "visit", ref: string) => `sch:${kind}:${ref}`.slice(0, 200);

/** The event's UID back from an "invite sent" or "scheduled" subject. */
export function uidFromInvite(subject: string | null | undefined): string | null {
  if (!subject) return null;
  if (subject.startsWith("inv:")) return subject.slice(4);
  const m = /^sch:(?:call|meeting|visit):(.+)$/.exec(subject);
  return m && !m[1].startsWith("task-") ? m[1] : null;
}

/** The note on a "scheduled" entry: the booking's title and when. */
export function scheduledBody(title: string, startIso: string, lang: "en" | "it" = "en"): string {
  const when = whenText(startIso, lang);
  return `${title}${when ? ` · ${when}` : ""}`.slice(0, 500);
}

type ActLike = { type: string; outcome?: string | null; subject?: string | null; body?: string | null };
type Kind = "call" | "meeting" | "visit";
const KIND_RE: [Kind, RegExp][] = [["call", /\b(Call|Chiamata):/], ["visit", /\b(Visit|Visita):/]];

/** Which kind of booking an "invite sent"/"scheduled" entry is about. */
function bookingKind(a: ActLike): Kind {
  const m = /^sch:(call|meeting|visit):/.exec(a.subject ?? "");
  if (m) return m[1] as Kind;
  for (const [k, re] of KIND_RE) if (re.test(a.body ?? "")) return k;
  return "meeting";
}

/** A booked call/meeting/visit that hasn't happened yet (invite sent or just scheduled). */
export function isScheduledEntry(a: ActLike): boolean {
  const s = a.subject ?? "";
  if (s.startsWith("inv:") || s.startsWith("sch:")) return true;
  return a.type === "email" && a.outcome === "meeting_set" && /^(Calendar invite sent|Invito calendario inviato):/.test(a.body ?? "");
}

/**
 * An entry the CRM wrote itself (an email that was sent, a booking, a calendar meeting, a sequence or show step).
 * Its text stays as written, so calendar sync can keep updating it; people add their own note beside it.
 */
export function isAutoActivity(a: ActLike): boolean {
  return a.type === "email" || isScheduledEntry(a) || /^(cal|inv|sch|seq|show):/.test(a.subject ?? "");
}

const SCHEDULED: Record<Kind, { en: string; it: string }> = {
  call: { en: "Call scheduled", it: "Llamada agendada" },
  meeting: { en: "Meeting scheduled", it: "Reunión agendada" },
  visit: { en: "Visit scheduled", it: "Visita agendada" },
};

/**
 * The bold line of an activity in any history list, so nothing shows as an unlabelled "Email":
 * a booking reads "Meeting scheduled · invite sent", then "Meeting · held" once it is over; an email
 * started from the email button reads "Email · opened in mail app"; a CRM email shows its subject.
 * `typeLabel` and `outcomeLabel` are the picklist labels already in the reader's language.
 */
export function activityHeadline(a: ActLike, typeLabel: string, outcomeLabel: string | null, lang: "en" | "it" = "en"): string {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const s = a.subject ?? "";
  if (isScheduledEntry(a)) {
    const k = bookingKind(a);
    const invited = s.startsWith("inv:") || a.type === "email";
    return `${SCHEDULED[k][lang]}${invited ? L(" · invite sent", " · invitación enviada") : ""}`;
  }
  const parts = [typeLabel];
  if (s.startsWith("cal:")) parts.push(L("held", "realizada"));
  else if (outcomeLabel) parts.push(outcomeLabel);
  if (a.type === "email" && !s && !(a.body ?? "").trim()) parts.push(L("opened in mail app", "abierto en la app de correo"));
  else if (s && !/^(cal|inv|sch|seq|show):/.test(s) && a.type === "email") parts.push(`"${s.length > 80 ? `${s.slice(0, 79)}…` : s}"`);
  return parts.join(" · ");
}

const TZ = "America/Lima";

/** "Thu 18 Dec, 10:00 AM ET" (the office reference time) for the note on the contact. */
export function whenText(startIso: string, lang: "en" | "it" = "en"): string {
  const d = new Date(startIso);
  if (Number.isNaN(d.getTime())) return "";
  const day = dtf(lang === "it" ? "es-PE" : "en-US", { timeZone: TZ, weekday: "short", day: "numeric", month: "short" }).format(d);
  const time = dtf(lang === "it" ? "es-PE" : "en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit", hour12: lang !== "it" }).format(d);
  return `${day}, ${time} ET`;
}

/** The note written on the contact when the invite goes out. */
export function inviteBody(title: string, startIso: string, lang: "en" | "it" = "en"): string {
  const when = whenText(startIso, lang);
  return (lang === "it" ? `Invitación de calendario enviada: ${title}${when ? ` · ${when}` : ""}` : `Calendar invite sent: ${title}${when ? ` · ${when}` : ""}`).slice(0, 500);
}

/** The note once the meeting is over: the meeting, and when the invite went out. */
export function heldBody(title: string, location: string, sentAt: string | null): string {
  const sent = sentAt ? new Date(sentAt) : null;
  const sentDay = sent && !Number.isNaN(sent.getTime()) ? dtf("en-US", { timeZone: TZ, day: "numeric", month: "short" }).format(sent) : "";
  return [`From my calendar: ${title}`, location ? `Met at ${location}` : "", sentDay ? `Invite sent ${sentDay}` : ""].filter(Boolean).join("\n").slice(0, 500);
}

/**
 * A booking I organised from the CRM whose invited guests include CRM contacts: those still without an
 * "invite sent" (or already logged) entry. Only contacts whose email is on the guest list count: a name in
 * the title is not an invite. Bookings someone else organised are their outreach, not mine.
 */
export function contactsToLogInvite<C extends { id: string; email?: string | null }>(
  ev: { attendees: string[]; organizer?: string | null; allDay: boolean },
  contacts: C[], myEmails: (string | null | undefined)[], alreadyLogged: Set<string>,
): C[] {
  const mine = new Set(myEmails.filter(Boolean).map((e) => e!.toLowerCase()));
  if (ev.allDay || !ev.organizer || !mine.has(ev.organizer.toLowerCase())) return [];
  const guests = new Set(ev.attendees.map((a) => a.toLowerCase()));
  return contacts.filter((c) => c.email && guests.has(c.email.toLowerCase()) && !alreadyLogged.has(c.id));
}
