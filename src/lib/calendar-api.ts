// Google Calendar and Microsoft Graph, without any SDK: the sign-in addresses, the scopes,
// turning their events into our CalEvent, and building a new event. Pure functions, so they are tested.
import type { CalEvent } from "@/lib/calendar-import";

export type Provider = "google" | "microsoft";
export const PROVIDERS: Provider[] = ["google", "microsoft"];

export const GOOGLE_SEND = "https://www.googleapis.com/auth/gmail.send";
export const MS_SEND = "Mail.Send";

export const SCOPES: Record<Provider, string[]> = {
  google: ["openid", "email", "https://www.googleapis.com/auth/calendar.events", GOOGLE_SEND],
  microsoft: ["openid", "email", "offline_access", "User.Read", "Calendars.ReadWrite", MS_SEND],
};

export const canSendWith = (provider: Provider, scopes: string[]) =>
  provider === "google" ? scopes.includes(GOOGLE_SEND) : scopes.some((s) => s.toLowerCase() === MS_SEND.toLowerCase() || s.toLowerCase().endsWith("/mail.send"));

const msBase = (tenant?: string) => `https://login.microsoftonline.com/${encodeURIComponent(tenant || "common")}/oauth2/v2.0`;

export function authorizeUrl(provider: Provider, o: { clientId: string; redirectUri: string; state: string; loginHint?: string; tenant?: string }) {
  const q = new URLSearchParams({ client_id: o.clientId, redirect_uri: o.redirectUri, response_type: "code", scope: SCOPES[provider].join(" "), state: o.state });
  if (o.loginHint) q.set("login_hint", o.loginHint);
  if (provider === "google") {
    q.set("access_type", "offline");
    q.set("prompt", "consent"); // always returns a refresh token
    q.set("include_granted_scopes", "true");
    return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
  }
  q.set("response_mode", "query");
  q.set("prompt", "select_account");
  return `${msBase(o.tenant)}/authorize?${q}`;
}

export const tokenUrl = (provider: Provider, tenant?: string) => (provider === "google" ? "https://oauth2.googleapis.com/token" : `${msBase(tenant)}/token`);

/** The email inside a sign-in id_token (it came straight from Google/Microsoft over HTTPS, so it is not re-verified). */
export function emailFromIdToken(idToken: string | undefined): string | null {
  if (!idToken) return null;
  try {
    const part = idToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const json = JSON.parse(atob(part + "=".repeat((4 - (part.length % 4)) % 4)));
    const e = json.email ?? json.preferred_username ?? json.upn;
    return typeof e === "string" ? e.toLowerCase() : null;
  } catch { return null; }
}

// ---------- reading events ----------

interface GoogleEvent {
  id: string; iCalUID?: string; status?: string; summary?: string; description?: string; location?: string;
  start?: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string };
  attendees?: { email?: string; responseStatus?: string; self?: boolean }[]; organizer?: { email?: string; self?: boolean };
  htmlLink?: string; hangoutLink?: string; guestsCanModify?: boolean;
}

/** Calendar descriptions often come as HTML ("<b>Booked by</b><br>..."): plain text with the line breaks kept. */
export function htmlToText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|li|h\d)>/gi, "\n").replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\r/g, "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function fromGoogle(e: GoogleEvent): CalEvent | null {
  if (e.status === "cancelled" || !e.start) return null;
  const allDay = !e.start.dateTime;
  const start = allDay ? e.start.date! : new Date(e.start.dateTime!).toISOString();
  const end = allDay ? (e.end?.date ?? e.start.date!) : new Date(e.end?.dateTime ?? e.start.dateTime!).toISOString();
  const atts = [...(e.attendees ?? []).map((a) => a.email), e.organizer?.email].filter(Boolean).map((m) => m!.toLowerCase());
  const notes = htmlToText(e.description ?? "");
  return {
    uid: e.iCalUID || e.id, title: e.summary ?? "", start, end, allDay, location: e.location ?? "", attendees: Array.from(new Set(atts)), description: notes.slice(0, 600),
    id: e.id, notes, link: e.htmlLink ?? null, video: e.hangoutLink ?? null, organizer: e.organizer?.email?.toLowerCase() ?? null,
    canEdit: Boolean(e.organizer?.self || e.guestsCanModify),
  };
}

interface GraphEvent {
  id: string; iCalUId?: string; isCancelled?: boolean; isAllDay?: boolean; subject?: string; bodyPreview?: string;
  start?: { dateTime: string; timeZone?: string }; end?: { dateTime: string; timeZone?: string };
  location?: { displayName?: string }; attendees?: { emailAddress?: { address?: string } }[]; organizer?: { emailAddress?: { address?: string } };
  webLink?: string; isOrganizer?: boolean; body?: { contentType?: string; content?: string }; onlineMeeting?: { joinUrl?: string } | null;
}

/** Graph returns times in UTC without a "Z" when asked with Prefer: outlook.timezone="UTC". */
const graphTime = (t: { dateTime: string; timeZone?: string }) => new Date(/[zZ]|[+-]\d\d:\d\d$/.test(t.dateTime) ? t.dateTime : `${t.dateTime}Z`).toISOString();

export function fromGraph(e: GraphEvent): CalEvent | null {
  if (e.isCancelled || !e.start) return null;
  const allDay = Boolean(e.isAllDay);
  const start = allDay ? e.start.dateTime.slice(0, 10) : graphTime(e.start);
  const end = allDay ? (e.end?.dateTime ?? e.start.dateTime).slice(0, 10) : graphTime(e.end ?? e.start);
  const atts = [...(e.attendees ?? []).map((a) => a.emailAddress?.address), e.organizer?.emailAddress?.address].filter(Boolean).map((m) => m!.toLowerCase());
  const notes = e.body?.content ? (e.body.contentType === "html" ? htmlToText(e.body.content) : e.body.content.trim()) : (e.bodyPreview ?? "");
  return {
    uid: e.iCalUId || e.id, title: e.subject ?? "", start, end, allDay, location: e.location?.displayName ?? "", attendees: Array.from(new Set(atts)), description: (notes || e.bodyPreview || "").slice(0, 600),
    id: e.id, notes, link: e.webLink ?? null, video: e.onlineMeeting?.joinUrl ?? null, organizer: e.organizer?.emailAddress?.address?.toLowerCase() ?? null,
    canEdit: Boolean(e.isOrganizer),
  };
}

export function eventsUrl(provider: Provider, fromMs: number, toMs: number) {
  const from = new Date(fromMs).toISOString(), to = new Date(toMs).toISOString();
  if (provider === "google") {
    const q = new URLSearchParams({ timeMin: from, timeMax: to, singleEvents: "true", orderBy: "startTime", maxResults: "250" });
    return `https://www.googleapis.com/calendar/v3/calendars/primary/events?${q}`;
  }
  const q = new URLSearchParams({ startDateTime: from, endDateTime: to, $top: "250", $orderby: "start/dateTime", $select: "id,iCalUId,isCancelled,isAllDay,subject,bodyPreview,body,start,end,location,attendees,organizer,isOrganizer,webLink,onlineMeeting" });
  return `https://graph.microsoft.com/v1.0/me/calendarView?${q}`;
}

// ---------- creating an event ----------

export interface NewEvent {
  title: string; startIso: string; minutes: number; details: string; location?: string;
  invite?: { email: string; name: string } | null; video?: boolean; requestId: string;
  /** more than one guest (the CRM's New event); `invite` stays for the one-contact scheduler */
  invites?: { email: string; name: string }[];
}

/** Everyone to invite, once each. */
export const guestsOf = (n: NewEvent) => {
  const seen = new Set<string>();
  return [...(n.invite ? [n.invite] : []), ...(n.invites ?? [])].filter((g) => { const k = g.email.toLowerCase(); if (!g.email || seen.has(k)) return false; seen.add(k); return true; });
};

export function googleEventBody(n: NewEvent) {
  const end = new Date(Date.parse(n.startIso) + n.minutes * 60000).toISOString();
  return {
    summary: n.title, description: n.details, location: n.location || undefined,
    start: { dateTime: new Date(n.startIso).toISOString() }, end: { dateTime: end },
    attendees: guestsOf(n).length ? guestsOf(n).map((g) => ({ email: g.email, displayName: g.name || undefined })) : undefined,
    reminders: { useDefault: false, overrides: [{ method: "popup", minutes: 15 }] },
    conferenceData: n.video ? { createRequest: { requestId: n.requestId, conferenceSolutionKey: { type: "hangoutsMeet" } } } : undefined,
  };
}

export function graphEventBody(n: NewEvent) {
  const utc = (ms: number) => new Date(ms).toISOString().replace("Z", "");
  const s = Date.parse(n.startIso);
  return {
    subject: n.title, body: { contentType: "text", content: n.details },
    start: { dateTime: utc(s), timeZone: "UTC" }, end: { dateTime: utc(s + n.minutes * 60000), timeZone: "UTC" },
    location: n.location ? { displayName: n.location } : undefined,
    attendees: guestsOf(n).map((g) => ({ emailAddress: { address: g.email, name: g.name || g.email }, type: "required" })),
    isReminderOn: true, reminderMinutesBeforeStart: 15,
    isOnlineMeeting: n.video || undefined, onlineMeetingProvider: n.video ? "teamsForBusiness" : undefined,
    transactionId: n.requestId,
  };
}

export function createEventUrl(provider: Provider, n: NewEvent) {
  if (provider === "microsoft") return "https://graph.microsoft.com/v1.0/me/events";
  const q = new URLSearchParams({ sendUpdates: guestsOf(n).length ? "all" : "none" });
  if (n.video) q.set("conferenceDataVersion", "1");
  return `https://www.googleapis.com/calendar/v3/calendars/primary/events?${q}`;
}

// ---------- changing an event ----------

/** What can be changed on a booking from the CRM. Only the fields given are sent. */
export interface EventChange { startIso?: string; minutes?: number; title?: string; location?: string; notes?: string }

export function updateEventUrl(provider: Provider, id: string, notify: boolean) {
  if (provider === "microsoft") return `https://graph.microsoft.com/v1.0/me/events/${encodeURIComponent(id)}`;
  return `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(id)}?sendUpdates=${notify ? "all" : "none"}`;
}

export function googlePatchBody(c: EventChange) {
  const b: Record<string, unknown> = {};
  if (c.title !== undefined) b.summary = c.title;
  if (c.location !== undefined) b.location = c.location;
  if (c.notes !== undefined) b.description = c.notes;
  if (c.startIso) {
    const s = Date.parse(c.startIso);
    b.start = { dateTime: new Date(s).toISOString() };
    b.end = { dateTime: new Date(s + (c.minutes ?? 30) * 60000).toISOString() };
  }
  return b;
}

export function graphPatchBody(c: EventChange) {
  const utc = (ms: number) => new Date(ms).toISOString().replace("Z", "");
  const b: Record<string, unknown> = {};
  if (c.title !== undefined) b.subject = c.title;
  if (c.location !== undefined) b.location = { displayName: c.location };
  if (c.notes !== undefined) b.body = { contentType: "text", content: c.notes };
  if (c.startIso) {
    const s = Date.parse(c.startIso);
    b.start = { dateTime: utc(s), timeZone: "UTC" };
    b.end = { dateTime: utc(s + (c.minutes ?? 30) * 60000), timeZone: "UTC" };
  }
  return b;
}

/** The "Tudela Draws CRM:" line marks events booked from the CRM (they log themselves): an edited agenda keeps it. */
export function keepCrmMarker(oldNotes: string, newNotes: string): string {
  const line = oldNotes.split("\n").find((l) => /Tudela Draws CRM:/.test(l));
  if (!line || /Tudela Draws CRM:/.test(newNotes)) return newNotes;
  return `${newNotes.trimEnd()}\n\n${line.trim()}`.trim();
}

/** A short, plain reason a rep can act on, from an API error. */
export function explainApiError(status: number, body: string): string {
  if (status === 401 || /invalid_grant|interaction_required|consent_required/i.test(body)) return "The sign-in expired or was removed. Press Reconnect.";
  if (status === 403 && /insufficient|scope|accessNotConfigured|has not been used/i.test(body)) return "Calendar access was not granted, or the Calendar API is off in Google Cloud. Press Reconnect and tick every box.";
  if (status === 403 && /forbiddenForNonOrganizer|non-?organizer|ErrorAccessDenied/i.test(body)) return "Only the organiser can change this event.";
  if (status === 404) return "This event was deleted or moved in the calendar. Refresh the page.";
  if (status === 429) return "Google/Microsoft asked us to slow down. Try again in a minute.";
  if (status >= 500) return "Google/Microsoft is not answering right now. Try again in a minute.";
  return `Calendar error ${status}.`;
}
