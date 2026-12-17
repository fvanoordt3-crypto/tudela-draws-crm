import { NextResponse } from "next/server";
import { authorizeUrl, PROVIDERS, type Provider } from "@/lib/calendar-api";
import { oauthConfig } from "@/lib/oauth";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const appOrigin = (req: Request) => process.env.APP_URL?.replace(/\/$/, "") || new URL(req.url).origin;

/** "Connect Google" / "Connect Microsoft": off to their sign-in page, back to /callback. */
export async function GET(req: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  const origin = appOrigin(req);
  if (!PROVIDERS.includes(provider as Provider)) return NextResponse.redirect(`${origin}/account#calendar`);
  const cfg = oauthConfig(provider as Provider);
  if (!cfg) return NextResponse.redirect(`${origin}/account?cal=not_setup#calendar`);
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return NextResponse.redirect(`${origin}/login`);
  const state = crypto.randomUUID();
  const url = authorizeUrl(provider as Provider, { clientId: cfg.clientId, tenant: cfg.tenant, redirectUri: `${origin}/api/oauth/${provider}/callback`, state, loginHint: data.user.email });
  const res = NextResponse.redirect(url);
  res.cookies.set("mc_oauth", `${provider}.${state}`, { httpOnly: true, secure: true, sameSite: "lax", path: "/api/oauth", maxAge: 600 });
  return res;
}
