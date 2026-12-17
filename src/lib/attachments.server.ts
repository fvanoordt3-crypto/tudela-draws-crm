import "server-only";
// Turns the files picked for an email into download links: shipped catalogs get our own public
// address, files in the private bucket get a signed link that keeps working for a year.

import { fileKind, isShipped, LINK_DAYS, type Attachment, type LinkedFile } from "@/lib/email-attachments";
import type { createClient } from "@/lib/supabase/server";

type Supa = Awaited<ReturnType<typeof createClient>>;

export async function linkAttachments(supabase: Supa, list: Attachment[], base: string): Promise<{ files: LinkedFile[]; error?: string }> {
  if (!list.length) return { files: [] };
  const stored = list.filter((a) => !isShipped(a.path)).map((a) => a.path);
  const signed = new Map<string, string>();
  if (stored.length) {
    const { data, error } = await supabase.storage.from("sales-files").createSignedUrls(stored, LINK_DAYS * 86400);
    if (error) return { files: [], error: `Could not prepare the attachments: ${error.message}` };
    for (const s of data ?? []) if (s.path && s.signedUrl) signed.set(s.path, s.signedUrl);
  }
  const files: LinkedFile[] = [];
  for (const a of list) {
    const url = isShipped(a.path) ? `${base.replace(/\/$/, "")}${encodeURI(a.path)}` : signed.get(a.path);
    if (!url) return { files: [], error: `The file “${a.name}” is no longer in the sales folder. Remove it and attach it again.` };
    files.push({ name: a.name, url, size: a.size, kind: fileKind(a) });
  }
  return { files };
}
