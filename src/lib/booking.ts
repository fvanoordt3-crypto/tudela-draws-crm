// Personal booking links: the pure part (settings, free times), shared by the public page,
// the rep's Settings card and the tests. No database or network here.

export interface BookingSettings {
  slug: string;
  enabled: boolean;
  time_zone: string;
  /** 0 = Sunday ... 6 = Saturday */
  days: number[];
  /** minutes after midnight, rep's time zone */
  start_min: number;
  end_min: number;
  meeting_min: number;
  buffer_min: number;
  days_ahead: number;
  notice_hours: number;
  video: boolean;
  intro: string | null;
}

export const BOOKING_DEFAULTS: Omit<BookingSettings, "slug"> = {
  enabled: true, time_zone: "America/Lima", days: [1, 2, 3, 4, 5], start_min: 540, end_min: 1020,
  meeting_min: 30, buffer_min: 0, days_ahead: 30, notice_hours: 4, video: true, intro: null,
};

export const MEETING_LENGTHS = [15, 20, 30, 45, 60, 90];
export const BUFFERS = [0, 5, 10, 15, 30];
export const AHEAD = [7, 14, 30, 60, 90];
export const NOTICE = [0, 1, 2, 4, 12, 24, 48];
export const US_ZONES = ["America/Lima", "America/Chicago", "America/Denver", "America/Phoenix", "America/Los_Angeles", "America/Anchorage", "Pacific/Honolulu", "America/Mexico_City", "America/Tijuana", "Europe/Rome"];

/** "Maurizio Gamberucci" -> "maurizio-gamberucci" (accents dropped, 3-50 characters). */
export function slugify(s: string): string {
  const out = s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50).replace(/-+$/, "");
  return out.length >= 3 ? out : `${out || "rep"}-${Math.random().toString(36).slice(2, 6)}`;
}

export const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/;

/** "9:00" / "17:30" -> minutes; null when unreadable. */
export function parseHm(s: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const v = Number(m[1]) * 60 + Number(m[2]);
  return Number(m[1]) <= 24 && Number(m[2]) < 60 && v <= 1440 ? v : null;
}
export const hm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

const pick = <T,>(v: unknown, list: readonly T[], dflt: T): T => (list.includes(v as T) ? (v as T) : dflt);

/** Settings as typed in the form, made safe; `error` names what to fix. */
export function cleanSettings(raw: Partial<BookingSettings>): { ok: true; value: Omit<BookingSettings, "slug"> & { slug: string } } | { ok: false; error: "slug" | "hours" | "days" | "zone" } {
  const slug = String(raw.slug ?? "").trim().toLowerCase();
  if (!SLUG_RE.test(slug)) return { ok: false, error: "slug" };
  const days = Array.from(new Set((raw.days ?? []).map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))).sort();
  if (!days.length) return { ok: false, error: "days" };
  const start = Math.round(Number(raw.start_min)), end = Math.round(Number(raw.end_min));
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end > 1440 || end <= start) return { ok: false, error: "hours" };
  const zone = String(raw.time_zone ?? "");
  try { new Intl.DateTimeFormat("en-US", { timeZone: zone }); } catch { return { ok: false, error: "zone" }; }
  if (!zone) return { ok: false, error: "zone" };
  const meeting = pick(Number(raw.meeting_min), MEETING_LENGTHS, 30);
  if (end - start < meeting) return { ok: false, error: "hours" };
  return {
    ok: true,
    value: {
      slug, enabled: raw.enabled !== false, time_zone: zone, days, start_min: start, end_min: end, meeting_min: meeting,
      buffer_min: pick(Number(raw.buffer_min), BUFFERS, 0), days_ahead: pick(Number(raw.days_ahead), AHEAD, 30),
      notice_hours: pick(Number(raw.notice_hours), NOTICE, 4), video: raw.video !== false,
      intro: String(raw.intro ?? "").trim().slice(0, 500) || null,
    },
  };
}

// ---------- time zones ----------

/** Minutes the zone is ahead of UTC at that moment (New York in winter = -300). */
export function zoneOffset(ms: number, tz: string): number {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(ms));
  const g = (t: string) => Number(p.find((x) => x.type === t)?.value);
  const asUtc = Date.UTC(g("year"), g("month") - 1, g("day"), g("hour") % 24, g("minute"), g("second"));
  return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / 60000);
}

/** The moment a wall-clock time happens in a zone: ("2026-12-15", 540, "America/Chicago") -> 15:00 UTC. */
export function zonedToUtc(day: string, minutes: number, tz: string): number {
  const guess = Date.parse(`${day}T00:00:00Z`) + minutes * 60000;
  let ms = guess - zoneOffset(guess, tz) * 60000;
  ms = guess - zoneOffset(ms, tz) * 60000; // second pass settles the clock-change days
  return ms;
}

/** YYYY-MM-DD and weekday (0 = Sunday) of a moment, in a zone. */
export function dayIn(ms: number, tz: string): { day: string; dow: number } {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
  return { day, dow: new Date(`${day}T00:00:00Z`).getUTCDay() };
}

const addDay = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

// ---------- free times ----------

export interface Busy { start: number; end: number }

/** Calendar events as busy blocks: all-day events don't block (holidays, reminders), timed ones do. */
export function busyFrom(events: { start: string; end: string; allDay: boolean }[]): Busy[] {
  return events.filter((e) => !e.allDay).map((e) => ({ start: Date.parse(e.start), end: Date.parse(e.end) })).filter((b) => Number.isFinite(b.start) && Number.isFinite(b.end) && b.end > b.start);
}

/**
 * Start times (ms) a client can book: inside working hours on working days, from `notice_hours`
 * from now to `days_ahead` days out, a whole meeting long, and `buffer_min` clear of anything busy.
 * Starts are on the quarter hour (or the meeting length, when that's shorter than 15).
 */
export function freeSlots(s: Pick<BookingSettings, "time_zone" | "days" | "start_min" | "end_min" | "meeting_min" | "buffer_min" | "days_ahead" | "notice_hours">, busy: Busy[], now: number): number[] {
  const step = Math.min(15, s.meeting_min) * 60000;
  const len = s.meeting_min * 60000, buf = s.buffer_min * 60000;
  const earliest = now + s.notice_hours * 3600000;
  const last = now + s.days_ahead * 86400000;
  const blocks = busy.map((b) => ({ start: b.start - buf, end: b.end + buf })).sort((a, b) => a.start - b.start);
  const out: number[] = [];
  const first = dayIn(now, s.time_zone).day;
  for (let i = 0; i <= s.days_ahead; i++) {
    const day = addDay(first, i);
    const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
    if (!s.days.includes(dow)) continue;
    const open = zonedToUtc(day, s.start_min, s.time_zone), close = zonedToUtc(day, s.end_min, s.time_zone);
    for (let t = open; t + len <= close; t += step) {
      if (t < earliest || t > last) continue;
      if (blocks.some((b) => b.start < t + len && b.end > t)) continue;
      out.push(t);
    }
  }
  return out;
}

// ---------- words ----------

export type BLang = "en" | "it";

/** Language for a visitor: ?lang= first, then the browser's own languages. */
export function bookingLang(query: string | undefined, acceptLanguage: string | null): BLang {
  if (query === "it" || query === "en") return query;
  const first = (acceptLanguage ?? "").split(",")[0]?.trim().toLowerCase() ?? "";
  return first.startsWith("it") ? "it" : "en";
}

export const BOOK_TEXT = {
  en: {
    title: (n: string) => `Book a time with ${n}`,
    sub: "Tudela Draws",
    length: (m: number) => `${m} min`,
    video: "Video call link included",
    pick: "Pick a day",
    times: "Available times",
    none: "No free times in the next weeks. Please write to us instead.",
    tzNote: (z: string) => `Times are shown in your time zone (${z}).`,
    yourDetails: "Your details",
    name: "Name and surname", email: "Work email", company: "Company", phone: "Phone", note: "What would you like to talk about?",
    optional: "optional",
    confirm: "Confirm booking",
    back: "Change time",
    sending: "Booking...",
    doneTitle: "You're booked",
    doneInvite: (e: string) => `A calendar invitation is on its way to ${e}.`,
    doneNoInvite: "Add it to your calendar:",
    google: "Google Calendar", outlook: "Outlook", ics: "Apple / other (.ics)",
    errors: {
      details: "Please enter your name and a valid email.",
      time: "That time is no longer available. Please pick another.",
      taken: "Someone just booked that time. Please pick another.",
      busy: "Too many bookings from here. Please try again later or write to us.",
      off: "This booking page is turned off.",
      not_ready: "This booking page isn't ready yet. Please write to us instead.",
      failed: "Something went wrong. Please try again.",
    } as Record<string, string>,
    notFound: "This booking link doesn't exist or is turned off.",
    privacy: "We use your details only to arrange this meeting and follow up on it.",
  },
  it: {
    title: (n: string) => `Reserva una cita con ${n}`,
    sub: "Tudela Draws",
    length: (m: number) => `${m} min`,
    video: "Enlace de videollamada incluido",
    pick: "Elige un día",
    times: "Horarios disponibles",
    none: "No hay horarios libres en las próximas semanas. Escríbenos directamente.",
    tzNote: (z: string) => `Los horarios están en tu zona horaria (${z}).`,
    yourDetails: "Tus datos",
    name: "Nombre y apellido", email: "Correo", company: "Empresa", phone: "Teléfono", note: "¿De qué te gustaría conversar?",
    optional: "opcional",
    confirm: "Confirmar reserva",
    back: "Cambiar horario",
    sending: "Reservando...",
    doneTitle: "Reserva confirmada",
    doneInvite: (e: string) => `Una invitación de calendario está llegando a ${e}.`,
    doneNoInvite: "Agrégala a tu calendario:",
    google: "Google Calendar", outlook: "Outlook", ics: "Apple / otro (.ics)",
    errors: {
      details: "Ingresa tu nombre y un correo válido.",
      time: "Ese horario ya no está disponible. Elige otro.",
      taken: "Alguien acaba de reservar ese horario. Elige otro.",
      busy: "Demasiadas reservas desde aquí. Intenta más tarde o escríbenos.",
      off: "Esta página de reservas está desactivada.",
      not_ready: "Esta página de reservas aún no está lista. Escríbenos directamente.",
      failed: "Algo salió mal. Intenta de nuevo.",
    } as Record<string, string>,
    notFound: "Este enlace de reservas no existe o está desactivado.",
    privacy: "Usamos tus datos solo para organizar esta reunión y su seguimiento.",
  },
} as const;
