"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { canWrite, requireProfile } from "@/lib/session";
import { companyKey } from "@/lib/normalize";
import { matchAttendees, type AttendeeDraft, type CrmCompany, type CrmContact } from "@/lib/show-attendees";
import { quickAddContact } from "./contacts";

type Supa = Awaited<ReturnType<typeof createClient>>;

async function loadCrm(supabase: Supa): Promise<{ contacts: CrmContact[]; companies: CrmCompany[] }> {
  const contacts: CrmContact[] = [];
  for (let from = 0; ; from += 1000) {
    const { data } = await supabase.from("contacts").select("id, first_name, last_name, email, email_personal, phone, mobile, linkedin_url, company_id, company_name, owner_id").is("deleted_at", null).range(from, from + 999);
    for (const c of data ?? []) contacts.push({ ...(c as unknown as CrmContact), company_key: companyKey(c.company_name) });
    if (!data || data.length < 1000) break;
  }
  const companies: CrmCompany[] = [];
  for (let from = 0; ; from += 1000) {
    const { data } = await supabase.from("companies").select("id, name, domain").is("deleted_at", null).range(from, from + 999);
    for (const c of data ?? []) companies.push({ id: c.id, name: c.name, key: companyKey(c.name), domain: c.domain });
    if (!data || data.length < 1000) break;
  }
  return { contacts, companies };
}

export interface ImportCounts { people: number; possible: number; company: number; fresh: number; updated: number; error?: string }

/** One chunk of the organizer's list: match each attendee to the CRM and store it on the show. */
export async function importAttendees(showId: string, drafts: AttendeeDraft[]): Promise<ImportCounts> {
  const me = await requireProfile();
  const zero: ImportCounts = { people: 0, possible: 0, company: 0, fresh: 0, updated: 0 };
  if (!canWrite(me)) return { ...zero, error: "No permitido." };
  if (drafts.length > 600) return { ...zero, error: "Archivo demasiado grande." };
  const supabase = await createClient();
  const { contacts, companies } = await loadCrm(supabase);
  const matches = matchAttendees(drafts, contacts, companies);
  const keys = drafts.map((d) => d.key);
  const { data: have, error: e0 } = await supabase.from("show_attendees").select("dedupe_key").eq("show_id", showId).in("dedupe_key", keys);
  if (e0) return { ...zero, error: e0.message.includes("show_attendees") ? "The attendee table is not set up yet. Ask Claude to finish the one-time database step." : e0.message };
  const had = new Set((have ?? []).map((h) => h.dedupe_key));
  const rows = drafts.map((d, i) => ({
    show_id: showId, dedupe_key: d.key, first_name: d.first_name || null, last_name: d.last_name || null, job_title: d.job_title, company_name: d.company_name,
    company_key: d.company_key, email: d.email, phone: d.phone, website: d.website, city: d.city, province: d.province, extra: d.extra,
    contact_id: matches[i].contactId, company_id: matches[i].companyId, match_kind: matches[i].kind, match_reasons: matches[i].reasons, created_by: me.id,
  }));
  const { error } = await supabase.from("show_attendees").upsert(rows, { onConflict: "show_id,dedupe_key" });
  if (error) return { ...zero, error: error.message };
  const out = { ...zero };
  matches.forEach((m) => { if (m.kind === "contact") out.people++; else if (m.kind === "possible") out.possible++; else if (m.kind === "company") out.company++; else out.fresh++; });
  out.updated = drafts.filter((d) => had.has(d.key)).length;
  revalidatePath(`/shows/${showId}`);
  return out;
}

/** Start over with a new list for this show. */
export async function clearAttendees(showId: string) {
  const me = await requireProfile();
  if (!canWrite(me)) return { error: "No permitido." };
  const supabase = await createClient();
  const { error } = await supabase.from("show_attendees").delete().eq("show_id", showId);
  revalidatePath(`/shows/${showId}`);
  return error ? { error: error.message } : { ok: true };
}

/** Someone on the list who is not in the CRM yet becomes my prospect, then the row points at them. */
export async function addAttendeeToCrm(attendeeId: string, showId: string): Promise<{ id?: string; error?: string }> {
  await requireProfile();
  const supabase = await createClient();
  const { data: a } = await supabase.from("show_attendees").select("*").eq("id", attendeeId).maybeSingle();
  if (!a) return { error: "No encontrado." };
  const r = await addOne(supabase, a, showId);
  revalidatePath(`/shows/${showId}`);
  return r;
}

/**
 * Add everyone on the show's list who is not in the CRM yet, a batch at a time (the page
 * calls again until nothing is left, showing progress). Each becomes my prospect, linked
 * to the show, so the whole list can be filtered, emailed and followed up afterwards.
 */
export async function addAllAttendees(showId: string, skip: string[] = []): Promise<{ added: number; failed: { id: string; why: string }[]; remaining: number; error?: string }> {
  const me = await requireProfile();
  if (!canWrite(me)) return { added: 0, failed: [], remaining: 0, error: "No permitido." };
  const supabase = await createClient();
  let q = supabase.from("show_attendees").select("*", { count: "exact" }).eq("show_id", showId).eq("match_kind", "new").is("contact_id", null).or("first_name.not.is.null,last_name.not.is.null").order("created_at");
  if (skip.length) q = q.not("id", "in", `(${skip.join(",")})`);
  const { data, count } = await q.limit(12);
  let added = 0;
  const failed: { id: string; why: string }[] = [];
  for (const a of data ?? []) {
    const r = await addOne(supabase, a, showId);
    if (r.id) added++; else failed.push({ id: a.id, why: r.error ?? "" });
  }
  revalidatePath(`/shows/${showId}`);
  return { added, failed, remaining: Math.max(0, (count ?? 0) - (data?.length ?? 0)) };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function addOne(supabase: Supa, a: any, showId: string): Promise<{ id?: string; error?: string }> {
  if (!a.first_name && !a.last_name) return { error: "Esta fila no tiene nombre de persona, solo empresa." };
  const f = new FormData();
  f.set("first_name", a.first_name ?? ""); f.set("last_name", a.last_name ?? "");
  if (a.email) f.set("email", a.email);
  if (a.phone) f.set("phone", a.phone);
  if (a.company_name) f.set("company", a.company_name);
  if (a.job_title) f.set("job_title", a.job_title);
  if (a.city) f.set("city", a.city);
  if (a.province) f.set("province", a.province);
  if (a.website) f.set("website", a.website);
  f.set("lead_source", "trade_fair");
  f.set("trade_show_id", showId);
  const r = await quickAddContact(f);
  if (r.error) return { error: r.error === "duplicate_email" ? "Someone with this email is already in the CRM. Re-import the list to refresh the match." : r.error };
  const { data: c } = await supabase.from("contacts").select("company_id").eq("id", r.id!).maybeSingle();
  await supabase.from("show_attendees").update({ contact_id: r.id, company_id: c?.company_id ?? a.company_id, match_kind: "contact", match_reasons: ["added"] }).eq("id", a.id);
  return { id: r.id };
}
