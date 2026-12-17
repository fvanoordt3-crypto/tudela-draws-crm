import "server-only";
import { createClient } from "@/lib/supabase/server";
import { assignedTo, type Territory } from "@/lib/assignment";
import { findIssues, HEALTH_COLUMNS, type ContactIssues, type HealthContact } from "@/lib/data-health";

export type HealthRow = HealthContact & { rep: string | null };

/** Every business contact (the whole team: duplicates can sit with another rep), with its problems. */
export async function loadDataHealth(terr: Territory): Promise<{ rows: HealthRow[]; found: Map<string, ContactIssues> }> {
  const supabase = await createClient();
  const PAGE = 1000; // the database hands out at most 1,000 rows per request
  const base = () => supabase.from("contacts").select(HEALTH_COLUMNS, { count: "exact" }).is("deleted_at", null).eq("audience", "business").order("created_at");
  const first = await base().range(0, PAGE - 1);
  const pages = Math.min(10, Math.ceil((first.count ?? 0) / PAGE));
  const rest = pages > 1 ? await Promise.all(Array.from({ length: pages - 1 }, (_, i) => base().range((i + 1) * PAGE, (i + 2) * PAGE - 1))) : [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const raw = [first, ...rest].flatMap((r) => (r.data ?? []) as any[]);
  const rows: HealthRow[] = raw.map((c) => {
    const row = { ...c, companyProvince: c.companies?.province ?? null } as HealthContact;
    return { ...row, rep: assignedTo(row, terr) };
  });
  return { rows, found: findIssues(rows) };
}

/** A rep's own records: assigned to them, or added by them. */
export const isMine = (r: HealthRow, id: string) => r.rep === id || r.owner_id === id;
