import "server-only";
// Reads a rep's saved email signature. Never breaks sending: if the table isn't there yet (SQL not run)
// or anything fails, the email simply goes out without a signature.

import { cleanSignature, type Signature } from "@/lib/signature";
import type { createClient } from "@/lib/supabase/server";

type Supa = Awaited<ReturnType<typeof createClient>>;

export async function getSignature(supabase: Supa, userId: string): Promise<Signature | null> {
  try {
    const { data, error } = await supabase.from("email_signatures").select("html, enabled, logo_url, logo_width").eq("user_id", userId).maybeSingle();
    if (error || !data) return null;
    return cleanSignature({ html: data.html, enabled: data.enabled, logoUrl: data.logo_url, logoWidth: data.logo_width });
  } catch {
    return null;
  }
}

/** The public web address of a picture in the signatures folder (what the customer's mail app loads). */
export function signaturePublicUrl(path: string): string {
  const base = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").replace(/\/$/, "");
  return `${base}/storage/v1/object/public/email-signatures/${path.split("/").map(encodeURIComponent).join("/")}`;
}
