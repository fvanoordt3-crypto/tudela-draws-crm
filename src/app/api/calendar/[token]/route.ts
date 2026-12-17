import { createClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";

const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
// iCalendar lines are folded at 75 characters.
const fold = (line: string) => line.match(/.{1,73}/g)!.join("\r\n ");

/** A rep's private calendar feed (subscribe once in iPhone, Google or Outlook calendar). */
export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const clean = token.replace(/\.ics$/, "");
  if (!/^[0-9a-f-]{36}$/i.test(clean)) return new Response("Not found", { status: 404 });
  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  const { data, error } = await supabase.rpc("calendar_feed", { p_token: clean });
  if (error) return new Response("Calendar unavailable", { status: 503 });
  const origin = new URL(req.url).origin;
  const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
  const events = (data ?? []).map((e: { uid: string; day: string; title: string; details: string | null; contact_id: string | null; start_at?: string | null }) => {
    const start = e.day.replace(/-/g, "");
    const end = new Date(Date.parse(`${e.day}T00:00:00Z`) + 86400000).toISOString().slice(0, 10).replace(/-/g, "");
    const ts = (iso: string) => new Date(iso).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
    const timed = e.start_at ? [`DTSTART:${ts(e.start_at)}`, `DTEND:${ts(new Date(Date.parse(e.start_at) + 30 * 60000).toISOString())}`, "TRANSP:OPAQUE"] : [`DTSTART;VALUE=DATE:${start}`, `DTEND;VALUE=DATE:${end}`, "TRANSP:TRANSPARENT"];
    const url = e.contact_id ? `${origin}/contacts/${e.contact_id}` : origin;
    return [
      "BEGIN:VEVENT",
      `UID:${e.uid}@tudela-crm`,
      `DTSTAMP:${stamp}`,
      ...timed.slice(0, 2),
      fold(`SUMMARY:${esc(e.title)}`),
      fold(`DESCRIPTION:${esc([e.details, url].filter(Boolean).join("\n"))}`),
      fold(`URL:${url}`),
      timed[2],
      "END:VEVENT",
    ].join("\r\n");
  });
  const body = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Tudela Draws CRM//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "X-WR-CALNAME:Tudela Draws CRM", "X-WR-TIMEZONE:America/Lima", "REFRESH-INTERVAL;VALUE=DURATION:PT1H", "X-PUBLISHED-TTL:PT1H", ...events, "END:VCALENDAR", ""].join("\r\n");
  return new Response(body, { headers: { "content-type": "text/calendar; charset=utf-8", "cache-control": "no-store", "content-disposition": 'inline; filename="tudela-crm.ics"' } });
}
