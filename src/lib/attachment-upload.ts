"use client";

import { createClient } from "@/lib/supabase/client";
import { safeFileName, UPLOAD_PREFIX, type Attachment } from "@/lib/email-attachments";

/** Puts a file (an upload or a PDF made in the browser) in the rep's attachments folder. */
export async function uploadAttachment(file: Blob, name: string, lang: "en" | "it"): Promise<Attachment | { error: string }> {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const supabase = createClient();
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) return { error: L("Sign in again first.", "Inicia sesión de nuevo.") };
  const path = `${UPLOAD_PREFIX}/${u.user.id}/${Date.now()}-${safeFileName(name)}`;
  const mime = file.type || undefined;
  const { error } = await supabase.storage.from("sales-files").upload(path, file, { contentType: mime });
  if (error) {
    return {
      error: /row-level|policy|unauthor|403/i.test(error.message)
        ? L("Uploading your own files needs a one-time setup by the admin (database step 10). Files from the sales folder work already.", "Subir archivos propios requiere una configuración única del administrador (paso de base de datos 10). Los archivos del material de ventas ya funcionan.")
        : error.message,
    };
  }
  return { name, path, size: file.size, mime };
}
