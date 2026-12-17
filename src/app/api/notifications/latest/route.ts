import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** What the phone shows when a push knock arrives: my newest unread notification (or a plain line). */
export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ title: "Tudela Draws CRM", body: "You have a new notification.", href: "/alerts" }, { headers: { "cache-control": "no-store" } });
  const { data } = await supabase.from("notifications").select("title, body, href").eq("user_id", user.id).is("read_at", null).order("created_at", { ascending: false }).limit(1).maybeSingle();
  return NextResponse.json({ title: data?.title ?? "Tudela Draws CRM", body: data?.body ?? "You have a new notification.", href: data?.href ?? "/alerts" }, { headers: { "cache-control": "no-store" } });
}
