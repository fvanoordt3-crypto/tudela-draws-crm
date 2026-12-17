// Time zones the Account Executives work in. Each AE has one: picked in Settings, or their device's own when not picked.
import { safeZone, zonedMs } from "./dates";

export const ZONES: { id: string; en: string; it: string }[] = [
  { id: "America/Lima", en: "Peru (Lima)", it: "Perú (Lima)" },
  { id: "America/New_York", en: "Eastern (New York, Florida, Georgia)", it: "Este de EE. UU. (Nueva York, Florida)" },
  { id: "America/Chicago", en: "Central (Chicago, Houston, Dallas)", it: "Centro de EE. UU. (Chicago, Houston)" },
  { id: "America/Denver", en: "Mountain (Denver, Salt Lake City)", it: "Montaña (Denver)" },
  { id: "America/Phoenix", en: "Arizona (no daylight saving)", it: "Arizona (sin horario de verano)" },
  { id: "America/Los_Angeles", en: "Pacific (Los Angeles, Las Vegas, Seattle)", it: "Pacífico (Los Ángeles, Seattle)" },
  { id: "America/Anchorage", en: "Alaska", it: "Alaska" },
  { id: "Pacific/Honolulu", en: "Hawaii", it: "Hawái" },
  { id: "America/Mexico_City", en: "Mexico City (Central Mexico)", it: "Ciudad de México" },
  { id: "America/Tijuana", en: "Tijuana (Baja California)", it: "Tijuana (Baja California)" },
  { id: "Europe/Rome", en: "Italy (Rome)", it: "Italia (Roma)" },
];

/** "Central (Chicago, Houston, Dallas)" for a known zone, else the city part of the IANA name ("America/Bogota" -> "Bogota"). */
export function zoneName(id: string | null | undefined, lang: "en" | "it"): string {
  if (!id) return "";
  const z = ZONES.find((x) => x.id === id);
  return z ? z[lang] : (id.split("/").pop() ?? id).replace(/_/g, " ");
}

/** Short clock label like "CST" / "GMT-6" for a zone right now. */
export function zoneAbbr(id: string, at = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: id, timeZoneName: "short" }).formatToParts(at).find((p) => p.type === "timeZoneName")?.value ?? "";
  } catch { return ""; }
}

/** A saved choice is only kept when it is a real zone; anything else means "follow my device". */
export function cleanZone(v: unknown): string | null {
  if (typeof v !== "string" || !v.trim()) return null;
  const z = safeZone(v.trim());
  return z === v.trim() ? z : null;
}

/** The AE's zone in the browser: the CRM's tz cookie (their saved choice or this device's zone), else the device's zone. */
export function myZone(): string {
  if (typeof document !== "undefined") {
    const c = document.cookie.match(/(?:^|; )tz=([^;]*)/)?.[1];
    if (c) { const z = cleanZone(decodeURIComponent(c)); if (z) return z; }
  }
  try { return safeZone(Intl.DateTimeFormat().resolvedOptions().timeZone); } catch { return "America/Lima"; }
}

/** YYYY-MM-DD of a moment on the AE's clock (browser: their zone). */
export function zoneYmd(d: Date, tz = myZone()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

/** HH:MM (24 h) of a moment on the AE's clock. */
export function zoneHm(d: Date, tz = myZone()): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${String(+p.hour % 24).padStart(2, "0")}:${p.minute}`;
}

/** A date + HH:MM picked on screen, read on the AE's clock, as an ISO instant (what gets saved and sent to Google/Outlook). */
export function zonedIso(day: string, time: string, tz = myZone()): string {
  const [h, m] = time.split(":").map(Number);
  return new Date(zonedMs(day, h * 60 + m, tz)).toISOString();
}
