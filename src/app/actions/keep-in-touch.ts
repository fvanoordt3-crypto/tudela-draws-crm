"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { canWrite, requireProfile } from "@/lib/session";
import { asTier } from "@/lib/keep-in-touch";

const UUID = /^[0-9a-f-]{36}$/i;

/**
 * Set an account's tier (A/B/C/D, or none). The tier sets how often My day reminds the team to get in touch.
 * Any rep may set it (joe, 11 Dec: reps edit any record). A tier set by hand is marked (custom.tier_by_hand)
 * so the restaurant focus re-score never overwrites it.
 */
export async function setCompanyTier(id: string, tier: string | null) {
  const me = await requireProfile();
  if (!canWrite(me)) return { error: "Read-only accounts can't change tiers." };
  if (!UUID.test(id)) return { error: "Unknown account." };
  const t = tier ? asTier(tier) : null;
  if (tier && !t) return { error: "Tier must be A, B, C or D." };
  const supabase = await createClient();
  const { data: row, error: readErr } = await supabase.from("companies").select("custom").eq("id", id).maybeSingle();
  if (readErr || !row) return { error: readErr?.message ?? "Account not found." };
  const custom = { ...((row.custom ?? {}) as Record<string, unknown>) };
  if (t) custom.tier_by_hand = true;
  else delete custom.tier_by_hand;
  const { error } = await supabase.from("companies").update({ tier: t, custom }).eq("id", id);
  if (error) return { error: error.message.includes("row-level") ? "You can't change this account." : error.message };
  revalidatePath(`/companies/${id}`);
  revalidatePath("/companies");
  revalidatePath("/");
  return { ok: true };
}
