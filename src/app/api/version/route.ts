import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/** The version currently published, so pages left open can tell they are out of date. */
export function GET() {
  return NextResponse.json({ build: process.env.NEXT_PUBLIC_BUILD_ID ?? "dev" }, { headers: { "cache-control": "no-store" } });
}
