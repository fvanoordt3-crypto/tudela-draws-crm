import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { emailFromIdToken, PROVIDERS, type Provider } from "@/lib/calendar-api";
import { exchangeCode, getAccessToken, isConnection, listEvents, saveConnection } from "@/lib/oauth";
import { createClient } from "@/lib/supabase/server";
import { cleanZone } from "@/lib/time-zones";

export const dynamic = "force-dynamic";

const appOrigin = (req: Request) => process.env.APP_URL?.replace(/\/$/, "") || new URL(req.url).origin;

/** Back from Google/Microsoft: save the sign-in, read the calendar once to prove it works, then say so. */
export async function GET(req: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  const origin = appOrigin(req);
  const back = (q: string) => {
    const res = NextResponse.redirect(`${origin}/account?${q}#calendar`);
    res.cookies.set("mc_oauth", "", { path: "/api/oauth", maxAge: 0 });
    return res;
  };
  const url = new URL(req.url);
  const jar = await cookies();
  const [cp, cs] = (jar.get("mc_oauth")?.value ?? "").split(".");
  if (!PROVIDERS.includes(provider as Provider) || cp !== provider || !cs || url.searchParams.get("state") !== cs) return back("cal=expired");
  if (url.searchParams.get("error")) return back(`cal=denied`);
  const code = url.searchParams.get("code");
  if (!code) return back("cal=denied");
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return NextResponse.redirect(`${origin}/login`);
  const tok = await exchangeCode(provider as Provider, code, `${origin}/api/oauth/${provider}/callback`);
  if ("error" in tok) return back(`cal=failed&why=${encodeURIComponent(String(tok.error))}`);
  const email = emailFromIdToken(tok.idToken);
  const { error } = await saveConnection(supabase, data.user.id, provider as Provider, tok.refresh, email, tok.scopes);
  if (error) return back(`cal=failed&why=${encodeURIComponent(error.message.slice(0, 200))}`);
  // Prove it: read the next two weeks.
  const conn = await getAccessToken(supabase);
  if (!isConnection(conn)) return back(`cal=failed&why=${encodeURIComponent(conn && "error" in conn ? conn.error : "no connection")}`);
  const now = Date.now();
  const r = await listEvents(conn, now, now + 14 * 86400000);
  if (!r.ok) return back(`cal=failed&why=${encodeURIComponent(r.error)}`);
  // The calendar's own time zone becomes the AE's, unless they already picked one in Settings.
  const calZone = cleanZone(r.zone);
  if (calZone && !cleanZone(data.user.user_metadata?.time_zone)) {
    const { error: zErr } = await supabase.auth.updateUser({ data: { time_zone: calZone } });
    if (!zErr) {
      await supabase.from("booking_pages").update({ time_zone: calZone }).eq("user_id", data.user.id).then(() => null, () => null);
      const res = back(`cal=linked&n=${r.events.length}&tz=${encodeURIComponent(calZone)}`);
      res.cookies.set("tz", calZone, { path: "/", maxAge: 31536000, sameSite: "lax" });
      return res;
    }
  }
  return back(`cal=linked&n=${r.events.length}`);
}
