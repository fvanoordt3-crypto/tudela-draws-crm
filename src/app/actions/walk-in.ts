"use server";

import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/session";
import { buildWalkIn, type WalkInBrief } from "@/lib/walk-in";

const UUID = /^[0-9a-f-]{36}$/i;

/**
 * "Before you walk in" for one meeting or visit: last 3 touches, open deals, samples sent,
 * who's who at the account and its latest files. Read-only, loaded only when the meeting is opened,
 * and every read goes out together (one trip to the database, see /speed-pass).
 */
export async function walkInBrief(input: { companyId?: string | null; contactIds?: string[] }): Promise<WalkInBrief | null> {
  await requireProfile();
  const companyId = input.companyId && UUID.test(input.companyId) ? input.companyId : null;
  const guestIds = (input.contactIds ?? []).filter((x) => UUID.test(x)).slice(0, 10);
  if (!companyId && !guestIds.length) return null;
  const supabase = await createClient();

  // Activities on the account or on today's guests (older calls were logged on the person only).
  const scope = [companyId ? `company_id.eq.${companyId}` : null, guestIds.length ? `contact_id.in.(${guestIds.join(",")})` : null].filter(Boolean).join(",");
  const empty = Promise.resolve({ data: [] as unknown[], error: null });
  const dealCols = "id, name, stage, value, next_step";
  const [co, people, acts, deals, files] = await Promise.all([
    companyId ? supabase.from("companies").select("id, name, account_type, profiles!companies_owner_id_fkey(full_name)").eq("id", companyId).maybeSingle() : Promise.resolve({ data: null, error: null }),
    companyId
      ? supabase.from("contacts").select("id, full_name, job_title, buying_role, relationship, last_contacted_at, phone, mobile").eq("company_id", companyId).is("deleted_at", null).order("last_contacted_at", { ascending: false, nullsFirst: false }).limit(40)
      : supabase.from("contacts").select("id, full_name, job_title, buying_role, relationship, last_contacted_at, phone, mobile").in("id", guestIds).is("deleted_at", null),
    supabase.from("activities").select("id, type, outcome, subject, body, note, occurred_at, contacts(full_name), profiles!activities_owner_id_fkey(full_name)").or(scope).order("occurred_at", { ascending: false }).limit(40),
    companyId
      ? supabase.from("deals").select(dealCols).or(`company_id.eq.${companyId},broker_id.eq.${companyId}`).is("deleted_at", null).order("updated_at", { ascending: false }).limit(10)
      : empty,
    companyId
      ? supabase.from("account_files").select("id, name, kind, path, created_at").eq("company_id", companyId).is("deleted_at", null).order("created_at", { ascending: false }).limit(4)
      : empty,
  ]);
  // Before the broker step (SQL 18) the deals table has no broker_id: fall back to direct deals.
  const dealRows = deals.error && companyId
    ? (await supabase.from("deals").select(dealCols).eq("company_id", companyId).is("deleted_at", null).order("updated_at", { ascending: false }).limit(10)).data ?? []
    : deals.data ?? [];

  return buildWalkIn({
    company: co.data,
    people: (people.data ?? []) as unknown[] as never[],
    acts: (acts.data ?? []) as unknown[] as never[],
    deals: dealRows as never[],
    files: files.error ? [] : ((files.data ?? []) as never[]),
    guestIds,
  });
}
