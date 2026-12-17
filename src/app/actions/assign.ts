"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { isManager, requireProfile, loadTeamTerritory } from "@/lib/session";
import { canEditRecord, type AssignableRow, type Territory } from "@/lib/assignment";
import { applyContactFilters, type ContactFilters } from "@/lib/contact-filters";
import { loadCompanyList, type CompanyListParams } from "@/lib/company-list";

const UUID = /^[0-9a-f-]{36}$/i;
const MAX = 2000;
const REP_MAX = 200;

function missingFunction(e: { code?: string; message?: string }) {
  return e.code === "PGRST202" || e.code === "42883" || (/assign_records/.test(e.message ?? "") && /(find|exist)/i.test(e.message ?? ""));
}

type Kind = "contact" | "company";
export type AssignTarget = { ids: string[] } | { contactFilter: ContactFilters } | { companyFilter: CompanyListParams };

/**
 * Hand records to a rep by name (custom.assigned_to), or give them back to the territory rule (repId = null).
 * A hand pick wins over the territory; only active reps receive.
 * joe (11 Dec): ANY rep may pass ANY contact or company to any rep (they agree between themselves who works
 * which client). Reps pass what they tick (up to REP_MAX); "all N in this filter" stays with managers/admin.
 * Assigning an account also assigns the people who work there. Who passed it and when is kept
 * (custom.assigned_by / assigned_at) and the receiving rep sees it in their bell.
 */
export async function assignRecords(kind: Kind, target: AssignTarget, repId: string | null) {
  const me = await requireProfile();
  const manager = isManager(me);
  if (me.role !== "rep" && !manager) return { error: "Read-only accounts can't assign records." };
  if (!manager && !("ids" in target)) return { error: "Tick the records you want to pass on (whole filtered lists: ask a manager)." };
  if (!manager && "ids" in target && target.ids.length > REP_MAX) return { error: `Pass up to ${REP_MAX} at a time.` };
  const supabase = await createClient();
  const terr = await loadTeamTerritory();
  if (repId && !terr.repIds.has(repId)) return { error: "Records can only be assigned to an active Account Executive (managers and admins oversee)." };

  let ids: string[] = [];
  if ("ids" in target) ids = target.ids.filter((x) => UUID.test(x)).slice(0, MAX);
  else if ("contactFilter" in target && kind === "contact") {
    const { query } = await applyContactFilters(supabase, supabase.from("contacts").select("id"), target.contactFilter ?? {}, me.id);
    const { data, error } = await query.limit(MAX);
    if (error) return { error: error.message };
    ids = ((data ?? []) as { id: string }[]).map((r) => r.id);
  } else if ("companyFilter" in target && kind === "company") {
    const { rows } = await loadCompanyList(supabase, me, target.companyFilter ?? {}, MAX);
    ids = rows.map((r) => r.id as string);
  }
  if (!ids.length) return { error: "Nothing selected." };

  // The database does it in one step (only the assignment changes; see crm-import/15-reps-pass-contacts.sql).
  let n = 0;
  let people = 0;
  let viaDb = false;
  for (let i = 0; i < ids.length; i += 500) {
    const { data, error } = await supabase.rpc("assign_records", { p_kind: kind, p_ids: ids.slice(i, i + 500), p_rep: repId });
    if (error) {
      if (i === 0 && missingFunction(error)) break; // SQL 15 not run yet: old way below
      return { error: error.message };
    }
    viaDb = true;
    const r = (data ?? {}) as { n?: number; people?: number };
    n += r.n ?? 0;
    people += r.people ?? 0;
  }
  if (!viaDb) {
    // Before SQL 15, the database only lets a rep change records they may edit.
    if (!manager && !(await repMayPass(supabase, me, kind, ids, terr))) {
      return { error: "This contact is a colleague's: passing it on needs a one-time database update (ask joe to run SQL 15)." };
    }
    const table = kind === "contact" ? "contacts" : "companies";
    const changed = await setManual(supabase, table, "id", ids, repId, me.id);
    if ("error" in changed) return changed;
    n = changed.n;
    if (kind === "company") {
      const r = await setManual(supabase, "contacts", "company_id", ids, repId, me.id);
      if ("error" in r) return r;
      people = r.n;
    }
  }
  revalidatePath("/contacts");
  revalidatePath("/companies");
  revalidatePath("/");
  return { ok: true, n, people, name: repId ? terr.names.get(repId) ?? "" : "" };
}

type Supa = Awaited<ReturnType<typeof createClient>>;

/** Every record must be one this rep may edit (same rule as the contact page and the database). */
async function repMayPass(supabase: Supa, me: { id: string; role: string }, kind: Kind, raw: string[], terr: Territory): Promise<boolean> {
  const ids = raw.filter((x) => UUID.test(x)).slice(0, REP_MAX);
  if (!ids.length) return false;
  if (kind === "company") {
    const { data } = await supabase.from("companies").select("id, owner_id, province, custom").in("id", ids);
    return (data?.length ?? 0) === ids.length && data!.every((r) => canEditRecord(me, r as AssignableRow, terr));
  }
  const { data } = await supabase.from("contacts").select("id, owner_id, province, custom, companies(province)").in("id", ids);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (data?.length ?? 0) === ids.length && data!.every((r: any) => canEditRecord(me, { ...r, companyProvince: r.companies?.province ?? null }, terr));
}

/** Write custom.assigned_to on every row (read first: custom holds other details that must stay). */
async function setManual(supabase: Supa, table: "contacts" | "companies", col: "id" | "company_id", ids: string[], repId: string | null, by: string): Promise<{ n: number } | { error: string }> {
  let n = 0;
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const { data, error } = await supabase.from(table).select("id, custom").in(col, chunk).is("deleted_at", null);
    if (error) return { error: error.message };
    const rows = (data ?? []) as { id: string; custom: Record<string, unknown> | null }[];
    for (let j = 0; j < rows.length; j += 20) {
      const results = await Promise.all(rows.slice(j, j + 20).map((r) => {
        const custom = { ...(r.custom ?? {}) };
        if (repId) Object.assign(custom, { assigned_to: repId, assigned_by: by, assigned_at: new Date().toISOString() });
        else { delete custom.assigned_to; delete custom.assigned_by; delete custom.assigned_at; }
        return supabase.from(table).update({ custom }).eq("id", r.id);
      }));
      const bad = results.find((x) => x.error);
      if (bad?.error) return { error: bad.error.message };
      n += results.length;
    }
  }
  return { n };
}
