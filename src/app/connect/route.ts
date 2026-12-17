import { NextResponse } from "next/server";
import { oauthSetup } from "@/lib/oauth";

export const dynamic = "force-dynamic";

/**
 * One tap "Connect my email and calendar": straight to the Google (or Microsoft) sign-in when
 * only one is set up, so a rep never has to find the right settings page.
 */
export async function GET(req: Request) {
  const origin = process.env.APP_URL?.replace(/\/$/, "") || new URL(req.url).origin;
  const s = oauthSetup();
  if (s.google && !s.microsoft) return NextResponse.redirect(`${origin}/api/oauth/google/start`);
  if (s.microsoft && !s.google) return NextResponse.redirect(`${origin}/api/oauth/microsoft/start`);
  return NextResponse.redirect(`${origin}/account#mailbox`);
}
