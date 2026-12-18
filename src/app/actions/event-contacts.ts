"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { canWrite, requireProfile } from "@/lib/session";

export type EventRole = "organizer" | "participant" | "sponsor" | "invited";
const ROLES: EventRole[] = ["organizer", "participant", "sponsor", "invited"];

/** Link a contact to an event (organizes it, takes part, sponsors, invited): Hoy shows them before the event. */
export async function linkEventContact(showId: string, contactId: string, role: EventRole): Promise<{ error?: string }> {
  const me = await requireProfile();
  if (!canWrite(me)) return { error: "Solo lectura." };
  if (!ROLES.includes(role)) return { error: "Rol no válido." };
  const supabase = await createClient();
  const { error } = await supabase.from("event_contacts").upsert({ trade_show_id: showId, contact_id: contactId, role }, { onConflict: "trade_show_id,contact_id" });
  if (error) return { error: error.message };
  revalidatePath(`/shows/${showId}`);
  revalidatePath("/");
  return {};
}

export async function unlinkEventContact(showId: string, contactId: string): Promise<{ error?: string }> {
  const me = await requireProfile();
  if (!canWrite(me)) return { error: "Solo lectura." };
  const supabase = await createClient();
  const { error } = await supabase.from("event_contacts").delete().eq("trade_show_id", showId).eq("contact_id", contactId);
  if (error) return { error: error.message };
  revalidatePath(`/shows/${showId}`);
  revalidatePath("/");
  return {};
}
