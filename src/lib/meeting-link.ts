import { mapsLink } from "@/lib/place";
// A video-call link pasted into a CRM invite (Microsoft Teams, Zoom, Google Meet, Webex).
// Teams users make one in Teams → Calendar → Meet now → "Get a link to share" (or from any Teams meeting).

const KNOWN: [RegExp, string][] = [
  [/(^|\.)teams\.(microsoft|live)\.com$/i, "Microsoft Teams"],
  [/(^|\.)zoom\.us$/i, "Zoom"],
  [/^meet\.google\.com$/i, "Google Meet"],
  [/(^|\.)webex\.com$/i, "Webex"],
];

/** The pasted link, cleaned, or null if it is not a web address. Picks the link out of a pasted invitation text too. */
export function meetingLink(raw: string | null | undefined): string | null {
  const m = (raw ?? "").match(/https:\/\/[^\s<>"']+/i);
  if (!m) return null;
  try {
    const u = new URL(m[0].replace(/[).,;]+$/, ""));
    if (u.protocol !== "https:" || !u.hostname.includes(".")) return null;
    return u.toString().slice(0, 1500);
  } catch { return null; }
}

/** "Microsoft Teams", "Zoom"… or "Online meeting". */
export function meetingName(url: string): string {
  try {
    const host = new URL(url).hostname;
    return KNOWN.find(([re]) => re.test(host))?.[1] ?? "Online meeting";
  } catch { return "Online meeting"; }
}

/** The lines that go at the top of the invite and the CRM note. */
export function meetingLines(url: string, lang: "en" | "it" = "en"): string {
  const name = meetingName(url);
  return lang === "it" ? `Únete a la reunión ${name}: ${url}` : `Join the ${name} meeting: ${url}`;
}

/** A ready-to-send invitation email (opens the rep's mail app) for when the calendar is not connected yet. */
export function inviteMailto(o: { to: string[]; title: string; when: string; meeting?: string | null; location?: string; notes?: string; lang?: "en" | "it" }): string {
  const it = o.lang === "it";
  const lines = [
    it ? `Hola,` : `Hello,`,
    "",
    it ? `te invito a: ${o.title}` : `You're invited to: ${o.title}`,
    `${it ? "Cuándo" : "When"}: ${o.when}`,
    o.meeting ? meetingLines(o.meeting, it ? "it" : "en") : "",
    o.location ? `${it ? "Dónde" : "Where"}: ${o.location}` : "",
    o.location && mapsLink(o.location) !== o.location ? `${it ? "Mapa" : "Map"}: ${mapsLink(o.location)}` : "",
    o.notes ? `\n${o.notes}` : "",
  ].filter((l, i) => l !== "" || i === 1);
  return `mailto:${o.to.map(encodeURIComponent).join(",")}?subject=${encodeURIComponent(o.title)}&body=${encodeURIComponent(lines.join("\n"))}`;
}

/**
 * Each rep's default for video calls (Settings → Video meetings), kept on their own sign-in
 * (no database table): "link" = their personal Teams/Zoom link goes in every call and meeting,
 * "auto" = a new Google Meet / Teams link made by the connected calendar, "none" = no video unless picked.
 */
export type VideoDefault = "link" | "auto" | "none";
export interface MeetingPrefs { video: VideoDefault; link: string | null }

export function meetingPrefsFrom(meta: Record<string, unknown> | null | undefined): MeetingPrefs {
  const link = meetingLink(typeof meta?.meeting_link === "string" ? meta.meeting_link : null);
  const v = meta?.meeting_video;
  const video: VideoDefault = v === "auto" || v === "none" || v === "link" ? v : link ? "link" : "none";
  return { video: video === "link" && !link ? "none" : video, link };
}

/** What a new call/meeting form starts with: the rep's own link pasted in, or the "make a link" box ticked. */
export function startingVideo(p: MeetingPrefs, provider: "google" | "microsoft" | null): { url: string; auto: boolean } {
  if (p.video === "link" && p.link) return { url: p.link, auto: false };
  if (p.video === "auto" && provider) return { url: "", auto: true };
  return { url: "", auto: false };
}
