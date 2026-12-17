"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { requireProfile } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { cleanZone } from "@/lib/time-zones";

/**
 * Save the AE's time zone on their own sign-in (no database column needed), so every device they use shows
 * and saves times in it. null = follow the device (handy when travelling). Their booking page follows too.
 */
export async function saveTimeZone(raw: string | null, deviceZone: string | null, lang: "en" | "it" = "en"): Promise<{ ok?: true; zone?: string | null; error?: string }> {
  const it = lang === "it";
  const me = await requireProfile();
  const zone = raw ? cleanZone(raw) : null;
  if (raw && !zone) return { error: it ? "Zona horaria no reconocida." : "That time zone isn't recognised." };
  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ data: { time_zone: zone } });
  if (error) return { error: error.message };
  const effective = zone ?? cleanZone(deviceZone);
  if (effective) {
    (await cookies()).set("tz", effective, { path: "/", maxAge: 31536000, sameSite: "lax" });
    // Booking hours are in the same zone (ignored when booking links aren't set up yet).
    await supabase.from("booking_pages").update({ time_zone: effective }).eq("user_id", me.id).then(() => null, () => null);
  }
  revalidatePath("/", "layout");
  return { ok: true, zone };
}
