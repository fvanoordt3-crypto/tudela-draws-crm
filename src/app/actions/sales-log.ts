"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { canWrite, getTz, isManager, requireProfile } from "@/lib/session";
import { localDate } from "@/lib/dates";
import { whenToIso } from "@/lib/when";
import { companyKey } from "@/lib/normalize";
import { fold } from "@/lib/picklists";
import { logKey, matchRep, type SalesLogRow } from "@/lib/sales-log-import";
import { ensureCompany } from "./contacts";

export interface SalesLogResult {
  added: number;
  planned: number;
  duplicates: number;
  newCompanies: string[];
  unknownReps: string[];
  batch: string | null;
  error?: string;
}

/**
 * Save the rows of an uploaded weekly Sales Log. Past days become logged activities,
 * future days (the "next week" part) become follow-up tasks. Rows already in the CRM
 * (same rep, day, type and company) are skipped, so a file can be uploaded twice safely.
 * Managers may upload for a rep (`forRep`) or a team file with a Rep column.
 */
export async function importSalesLog(rows: SalesLogRow[], forRep: string | null): Promise<SalesLogResult> {
  const me = await requireProfile();
  const empty: SalesLogResult = { added: 0, planned: 0, duplicates: 0, newCompanies: [], unknownReps: [], batch: null };
  if (!canWrite(me)) return { ...empty, error: "Cuenta de solo lectura." };
  if (!rows.length) return empty;
  if (rows.length > 2000) return { ...empty, error: "Demasiadas filas: divide el archivo (máximo 2,000)." };
  const supabase = await createClient();
  const tz = await getTz();
  const manager = isManager(me);
  const today = localDate();

  const { data: people } = await supabase.from("profiles").select("id, full_name, email").eq("active", true);
  const team = people ?? [];
  const unknownReps = new Set<string>();
  const ownerOf = (r: SalesLogRow): string => {
    if (!manager) return me.id; // a rep's file is always theirs
    if (forRep) return forRep;
    const hit = matchRep(r.rep, team);
    if (!hit && r.rep) unknownReps.add(r.rep);
    return hit ?? me.id;
  };

  // Companies: one lookup per distinct name; new ones are created for the rep who visited them.
  const companyIds = new Map<string, string | null>();
  const newCompanies: string[] = [];
  for (const r of rows) {
    if (!r.company) continue;
    const key = companyKey(r.company);
    if (companyIds.has(key)) continue;
    const { count: before } = await supabase.from("companies").select("id", { count: "exact", head: true }).is("deleted_at", null);
    const id = await ensureCompany(supabase, r.company, ownerOf(r)).catch(() => null);
    const { count: after } = await supabase.from("companies").select("id", { count: "exact", head: true }).is("deleted_at", null);
    if (id && (after ?? 0) > (before ?? 0)) newCompanies.push(r.company);
    companyIds.set(key, id);
  }

  // People: matched by name within the company (or anywhere, if no company). Not created: a name in a log is not a contact card.
  const names = Array.from(new Set(rows.map((r) => r.contact).filter((x): x is string => !!x)));
  const contactsByName = new Map<string, { id: string; company_id: string | null }[]>();
  for (let i = 0; i < names.length; i += 50) {
    const chunk = names.slice(i, i + 50);
    const { data } = await supabase.from("contacts").select("id, full_name, company_id").is("deleted_at", null).or(chunk.map((n) => `full_name.ilike.${n.replace(/[,()*%]/g, " ").trim()}`).join(","));
    for (const c of data ?? []) {
      const k = fold(c.full_name);
      contactsByName.set(k, [...(contactsByName.get(k) ?? []), { id: c.id, company_id: c.company_id }]);
    }
  }
  const contactFor = (r: SalesLogRow, companyId: string | null): string | null => {
    if (!r.contact) return null;
    const list = contactsByName.get(fold(r.contact)) ?? [];
    const inCompany = companyId ? list.find((c) => c.company_id === companyId) : null;
    return inCompany?.id ?? (list.length === 1 && (!companyId || !list[0].company_id) ? list[0].id : null);
  };

  // What is already logged in those days, to skip repeats.
  const dates = rows.map((r) => r.date).sort();
  const owners = Array.from(new Set(rows.map(ownerOf)));
  const { data: existing } = await supabase.from("activities").select("owner_id, type, occurred_at, company_id, contact_id, companies(name), contacts(full_name, company_name)")
    .in("owner_id", owners).gte("occurred_at", whenToIso(dates[0], "00:00", tz)).lte("occurred_at", whenToIso(dates[dates.length - 1], "23:59", tz)).limit(5000);
  const seen = new Set<string>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const a of (existing ?? []) as any[]) {
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date(a.occurred_at));
    seen.add(logKey(a.owner_id, day, a.type, a.companies?.name ?? a.contacts?.company_name ?? a.contacts?.full_name ?? null));
  }

  const batch = `log:${Date.now().toString(36)}`;
  const acts: Record<string, unknown>[] = [];
  const tasks: Record<string, unknown>[] = [];
  let duplicates = 0;
  for (const r of rows) {
    const owner = ownerOf(r);
    const companyId = r.company ? companyIds.get(companyKey(r.company)) ?? null : null;
    const contactId = contactFor(r, companyId);
    const who = r.company ?? r.contact;
    // A name we could not match is kept in the note, so nothing typed is lost.
    const body = [r.contact && !contactId ? `With ${r.contact}` : null, !companyId && r.company ? r.company : null, r.notes].filter(Boolean).join(" · ") || null;
    if (r.date > today) {
      tasks.push({ title: (r.notes ?? `${r.type === "call" ? "Call" : "Visit"} ${who}`).slice(0, 200), due_at: whenToIso(r.date, "09:00", tz), kind: r.type === "call" ? "call" : r.type === "visit" ? "visit" : "follow_up", assignee_id: owner, contact_id: contactId, company_id: companyId });
      continue;
    }
    const key = logKey(owner, r.date, r.type, who);
    if (seen.has(key)) { duplicates++; continue; }
    seen.add(key);
    if (!companyId && !contactId) { duplicates++; continue; } // nowhere to attach it; never happens with a company name
    acts.push({ type: r.type, outcome: r.outcome, body, subject: batch, contact_id: contactId, company_id: companyId, owner_id: owner, occurred_at: whenToIso(r.date, "12:00", tz) });
  }
  for (let i = 0; i < acts.length; i += 500) {
    const { error } = await supabase.from("activities").insert(acts.slice(i, i + 500));
    if (error) return { ...empty, error: error.message };
  }
  if (tasks.length) {
    const { error } = await supabase.from("tasks").insert(tasks);
    if (error) return { ...empty, added: acts.length, batch, error: error.message };
  }
  revalidatePath("/");
  revalidatePath("/log");
  return { added: acts.length, planned: tasks.length, duplicates, newCompanies, unknownReps: Array.from(unknownReps), batch: acts.length ? batch : null };
}

/** Take back one upload: removes the activities it added (only the uploader's or, for managers, any). */
export async function undoSalesLog(batch: string) {
  const me = await requireProfile();
  if (!/^log:[a-z0-9]+$/.test(batch)) return { error: "bad batch" };
  const supabase = await createClient();
  let q = supabase.from("activities").delete().eq("subject", batch);
  if (!isManager(me)) q = q.eq("owner_id", me.id);
  const { error } = await q;
  revalidatePath("/log");
  return error ? { error: error.message } : { ok: true };
}
