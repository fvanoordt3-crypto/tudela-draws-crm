import "server-only";
import type { createClient } from "@/lib/supabase/server";
import type { AccountFile } from "@/lib/account-files";

type Supa = Awaited<ReturnType<typeof createClient>>;
const one = (v: unknown) => (Array.isArray(v) ? v[0] : v) as { full_name?: string } | null;

/** An account's files, newest first. Empty (not an error) until database step 19 is run. */
export async function loadAccountFiles(supabase: Supa, companyId: string): Promise<AccountFile[]> {
  const { data, error } = await supabase.from("account_files")
    .select("id, name, kind, path, size_bytes, mime, activity_id, uploaded_by, created_at, profiles!account_files_uploaded_by_fkey(full_name)")
    .eq("company_id", companyId).is("deleted_at", null).order("created_at", { ascending: false }).limit(200);
  if (error) return [];
  return (data ?? []).map((f) => ({
    id: f.id as string, name: f.name as string, kind: f.kind as string, path: f.path as string,
    size: (f.size_bytes as number | null) ?? null, mime: (f.mime as string | null) ?? null,
    activity_id: (f.activity_id as string | null) ?? null, uploaded_by: (f.uploaded_by as string | null) ?? null,
    uploader: one(f.profiles)?.full_name ?? null, created_at: f.created_at as string,
  }));
}

/** Which of these activities have meeting notes, and how many files each has (for the feed buttons). */
export async function activityExtrasHints(supabase: Supa, activityIds: string[], files?: AccountFile[]): Promise<{ notes: Set<string>; files: Map<string, number> }> {
  const out = { notes: new Set<string>(), files: new Map<string, number>() };
  if (!activityIds.length) return out;
  const [{ data: n }, f] = await Promise.all([
    supabase.from("activities").select("id").in("id", activityIds).not("meeting_notes", "is", null),
    files ? Promise.resolve({ data: files.filter((x) => x.activity_id && activityIds.includes(x.activity_id)).map((x) => ({ activity_id: x.activity_id })) })
      : supabase.from("account_files").select("activity_id").in("activity_id", activityIds).is("deleted_at", null),
  ]);
  for (const r of n ?? []) out.notes.add(r.id as string);
  for (const r of (f.data ?? []) as { activity_id: string | null }[]) if (r.activity_id) out.files.set(r.activity_id, (out.files.get(r.activity_id) ?? 0) + 1);
  return out;
}
