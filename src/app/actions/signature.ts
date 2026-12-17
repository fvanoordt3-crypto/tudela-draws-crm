"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { canWrite, requireProfile } from "@/lib/session";
import { getSignature, signaturePublicUrl } from "@/lib/signature.server";
import { cleanSignature, MAX_SIGNATURE_HTML, type Signature } from "@/lib/signature";

const MISSING = (it: boolean) => it
  ? "Las firmas aún no están activas: el administrador debe ejecutar una vez el archivo SQL 32 en Supabase."
  : "Signatures aren't switched on yet: the admin needs to run SQL file 32 in Supabase once.";

/** My saved signature (null = none yet). `ready` is false while the database part isn't set up. */
export async function mySignature(): Promise<{ signature: Signature | null; ready: boolean; folder: string }> {
  const me = await requireProfile();
  const supabase = await createClient();
  const { error } = await supabase.from("email_signatures").select("user_id", { head: true, count: "exact" }).eq("user_id", me.id);
  if (error) return { signature: null, ready: false, folder: me.id };
  return { signature: await getSignature(supabase, me.id), ready: true, folder: me.id };
}

/** Web address of a picture I just uploaded to my own signatures folder. */
export async function signaturePictureUrl(path: string): Promise<{ url?: string; error?: string }> {
  const me = await requireProfile();
  if (!path.startsWith(`${me.id}/`) || path.includes("..")) return { error: "not allowed" };
  return { url: signaturePublicUrl(path) };
}

export async function saveSignature(raw: { html: string; enabled: boolean; logoUrl: string | null; logoWidth: number }, lang: "en" | "it" = "en"): Promise<{ ok?: true; signature?: Signature; error?: string }> {
  const it = lang === "it";
  const me = await requireProfile();
  if (!canWrite(me)) return { error: it ? "Las cuentas de solo lectura no envían correos." : "Read-only accounts don't send email." };
  const sig = cleanSignature(raw);
  if (sig.html.length > MAX_SIGNATURE_HTML) return { error: it ? "La firma es muy larga. Mantenla en pocas líneas." : "The signature is too long. Keep it to a few lines." };
  // The logo must be my own picture in the signatures folder (or a web picture that came with a pasted signature).
  const mine = signaturePublicUrl(`${me.id}/`);
  if (sig.logoUrl && !sig.logoUrl.startsWith(mine)) return { error: it ? "Sube el logo con el botón Logo." : "Upload the logo with the Logo button." };
  const supabase = await createClient();
  const before = await getSignature(supabase, me.id);
  const { error } = await supabase.from("email_signatures").upsert({ user_id: me.id, html: sig.html, enabled: sig.enabled, logo_url: sig.logoUrl, logo_width: sig.logoWidth, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
  if (error) return { error: /email_signatures|schema cache|does not exist/i.test(error.message) ? MISSING(it) : error.message };
  // Tidy: an old logo that is no longer used anywhere in the signature is removed from my folder.
  if (before?.logoUrl && before.logoUrl !== sig.logoUrl && before.logoUrl.startsWith(mine) && !sig.html.includes(before.logoUrl)) {
    const path = decodeURIComponent(before.logoUrl.slice(signaturePublicUrl("").length));
    await supabase.storage.from("email-signatures").remove([path]).then(() => null, () => null);
  }
  revalidatePath("/account");
  return { ok: true, signature: sig };
}
