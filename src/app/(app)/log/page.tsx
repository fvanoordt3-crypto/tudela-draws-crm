import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getT, getTz, isManager, requireProfile } from "@/lib/session";
import { WeekLog } from "@/components/week-log";

export const dynamic = "force-dynamic";

/**
 * The Weekly log now lives inside My day (11 Dec): one page with today on top and the week under it.
 * Old links keep working: /log opens My day on the week, /log?rep=<id> opens that person's My day.
 * Managers keep the whole-team week here (/log?rep=all), linked from Team today.
 */
export default async function WeeklyLogPage({ searchParams }: { searchParams: Promise<{ week?: string; rep?: string }> }) {
  const me = await requireProfile();
  const sp = await searchParams;
  const manager = isManager(me);
  const week = /^\d{4}-\d{2}-\d{2}$/.test(sp.week ?? "") ? sp.week : undefined;
  if (!manager || (sp.rep && sp.rep !== "all")) {
    const rep = manager && sp.rep && sp.rep !== me.id ? sp.rep : null;
    const q = [rep ? `rep=${encodeURIComponent(rep)}` : manager ? "view=mine" : "", week ? `week=${week}` : ""].filter(Boolean).join("&");
    redirect(`/${q ? `?${q}` : ""}#week`);
  }
  const { lang } = await getT();
  const tz = await getTz();
  const supabase = await createClient();
  const { data: people } = await supabase.from("profiles").select("id, full_name").eq("active", true).neq("role", "viewer").order("full_name");
  return <WeekLog supabase={supabase} me={me} people={people ?? []} repId={null} week={week} lang={lang === "it" ? "it" : "en"} tz={tz} base="/log" repParam="all" />;
}
