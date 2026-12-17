"use server";

import { createClient } from "@/lib/supabase/server";
import { canWrite, requireProfile } from "@/lib/session";
import type { Attachment } from "@/lib/email-attachments";

export interface AttachableFile extends Attachment { id: string; kind: string }

/** The sales folder (catalogs, price lists, sell sheets), for the "Attach" picker in emails and campaigns. */
export async function listAttachable(): Promise<AttachableFile[]> {
  const me = await requireProfile();
  if (!canWrite(me)) return [];
  const supabase = await createClient();
  const { data } = await supabase.from("sales_files").select("id, name, kind, path, size_bytes, mime").order("created_at", { ascending: false }).limit(200);
  return (data ?? []).map((f) => ({ id: f.id as string, name: f.name as string, kind: (f.kind as string) ?? "other", path: f.path as string, size: (f.size_bytes as number) ?? undefined, mime: (f.mime as string) ?? undefined }));
}
