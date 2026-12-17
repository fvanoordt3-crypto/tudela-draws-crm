import { loadTeamTerritory } from "./session";
import "server-only";
import { addDays, localDate } from "./dates";
import { PROVINCES } from "./provinces";
import { parsePeriod } from "./period";
import type { createClient } from "./supabase/server";
import { applyUnassigned, assignedOr } from "./assignment";

export type ContactFilters = Partial<Record<"q" | "show" | "country" | "owner" | "assigned" | "channel" | "status" | "rel" | "region" | "province" | "email" | "next" | "stale" | "tag" | "alerts" | "added" | "who" | "source" | "sort" | "page", string>>;

export const LIST_COLUMNS =
  "id, first_name, last_name, full_name, email, email_status, email_reason, phone, mobile, company_id, company_name, channel, status, relationship, province, city, tags, owner_id, last_contacted_at, next_step, next_step_at, linkedin_url, job_title, lead_source, created_at, custom, audience, profiles!contacts_owner_id_fkey(full_name), companies!contacts_company_id_fkey(province)";

type Supa = Awaited<ReturnType<typeof createClient>>;

/**
 * Apply the list filters to a contacts query. Shared by the list page and the Excel export.
 * Returns the query wrapped in an object: a Supabase query is "thenable", so an
 * async function returning it directly would run it and hand back the result.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function applyContactFilters(supabase: Supa, query: any, f: ContactFilters, meId: string) {
  let q = query.is("deleted_at", null);
  const today = localDate();
  if (f.q) {
    const term = f.q.trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[%,()]/g, " ");
    q = q.ilike("search_text", `%${term}%`);
  }
  // joe 14 Dec: this CRM is for the B2B sales reps only. E-commerce shoppers (audience = consumer)
  // will live in a separate CRM, so they never show here, whatever the link says.
  q = q.eq("audience", "business");
  if (f.show) q = q.eq("trade_show_id", f.show);
  // Outside the US: the country lives in the contact's extra details (only set when not US).
  if (f.country === "abroad") q = q.not("custom->>country", "is", null);
  else if (f.country === "PE") q = q.is("custom->>country", null);
  else if (f.country && /^[A-Z]{2}$/.test(f.country)) q = q.eq("custom->>country", f.country);
  // "Mine" leaves out contacts held for a rep who hasn't joined yet.
  if (f.owner === "me") q = q.eq("owner_id", meId).is("custom->seat_pending", null);
  else if (f.owner?.startsWith("seat:")) q = q.eq("custom->>sales_manager", f.owner.slice(5)).not("custom->seat_pending", "is", null);
  else if (f.owner && f.owner !== "all") q = q.eq("owner_id", f.owner).is("custom->seat_pending", null);
  // Assigned to: the rep whose territory covers the contact's state ("none" = nobody covers it).
  if (f.assigned && f.assigned !== "all") {
    const terr = await loadTeamTerritory();
    if (f.assigned === "none") q = applyUnassigned(q, terr);
    else q = q.or(assignedOr(f.assigned === "me" ? meId : f.assigned, terr));
  }
  if (f.channel) q = q.eq("channel", f.channel);
  if (f.status) q = q.eq("status", f.status);
  if (f.rel) q = q.eq("relationship", f.rel);
  if (f.province) q = q.eq("province", f.province);
  else if (f.region) q = q.in("province", PROVINCES.filter((p) => p.region === f.region).map((p) => p.code));
  if (f.email === "bad") q = q.in("email_status", ["invalid", "bounced"]);
  else if (f.email === "missing") q = q.is("email", null);
  else if (f.email) q = q.eq("email_status", f.email);
  if (f.next === "overdue") q = q.lt("next_step_at", today);
  else if (f.next === "week") q = q.gte("next_step_at", today).lte("next_step_at", addDays(today, 7));
  else if (f.next === "none") q = q.is("next_step_at", null).not("status", "in", "(not_interested,former_client)");
  if (f.stale) {
    const cutoff = new Date(Date.now() - Number(f.stale) * 86400000).toISOString();
    q = q.or(`last_contacted_at.lt.${cutoff},last_contacted_at.is.null`);
  }
  if (f.added) {
    // Added in a period: the last weeks, a year (2026) or a month (2026-11).
    const per = parsePeriod(f.added, "28d", today);
    q = q.gte("created_at", per.fromIso).lt("created_at", per.toIso);
  }
  if (f.tag) q = q.contains("tags", [f.tag]);
  // Where they came from: online store, website form, referral, trade show...
  if (f.source) q = q.eq("lead_source", f.source);
  if (f.alerts === "1") {
    const { data } = await supabase.from("job_change_alerts").select("contact_id").eq("status", "open");
    q = q.in("id", (data ?? []).map((a) => a.contact_id).concat(["00000000-0000-0000-0000-000000000000"]));
  }
  switch (f.sort) {
    case "name":
      q = q.order("last_name").order("first_name");
      break;
    case "last_contact":
      q = q.order("last_contacted_at", { ascending: true, nullsFirst: true });
      break;
    case "next":
      q = q.order("next_step_at", { ascending: true, nullsFirst: false });
      break;
    default:
      q = q.order("updated_at", { ascending: false });
  }
  return { query: q };
}
