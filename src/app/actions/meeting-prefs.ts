"use server";

import { revalidatePath } from "next/cache";
import { requireProfile } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { meetingLink, meetingPrefsFrom, type MeetingPrefs, type VideoDefault } from "@/lib/meeting-link";

/** Save the rep's video-meeting default on their own sign-in; their booking page picks up the link too. */
export async function saveMeetingPrefs(raw: { video: VideoDefault; link: string }, lang: "en" | "it" = "en"): Promise<{ ok?: true; prefs?: MeetingPrefs; error?: string }> {
  const it = lang === "it";
  const me = await requireProfile();
  if (me.role === "viewer") return { error: it ? "Las cuentas de solo lectura no agendan reuniones." : "Read-only accounts don't schedule meetings." };
  const typed = (raw.link ?? "").trim();
  const link = typed ? meetingLink(typed) : null;
  if (typed && !link) return { error: it ? "Pega el enlace completo, que empieza con https://" : "Paste the whole link, starting with https://" };
  const video: VideoDefault = raw.video === "auto" || raw.video === "link" ? raw.video : "none";
  if (video === "link" && !link) return { error: it ? "Pega primero tu enlace de Teams (o Zoom)." : "Paste your Teams (or Zoom) link first." };
  const supabase = await createClient();
  const { data, error } = await supabase.auth.updateUser({ data: { meeting_video: video, meeting_link: link } });
  if (error) return { error: error.message };
  // Booking page (if switched on): clients who book get this link. Ignored when booking links aren't set up yet.
  await supabase.from("booking_pages").update({ meeting_url: video === "link" ? link : null }).eq("user_id", me.id).then(() => null, () => null);
  revalidatePath("/account");
  return { ok: true, prefs: meetingPrefsFrom(data.user?.user_metadata) };
}
