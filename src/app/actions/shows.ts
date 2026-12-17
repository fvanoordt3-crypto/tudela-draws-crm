"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { canWrite, isManager, requireProfile, loadTeamTerritory } from "@/lib/session";
import { normalizeProvince } from "@/lib/normalize";

import { seriesKey, type ShowEdition } from "@/lib/show-series";

const str = (v: FormDataEntryValue | null) => {
  const s = v == null ? "" : String(v).trim();
  return s ? s : null;
};
const money = (v: FormDataEntryValue | null) => {
  const n = Number(String(v ?? "").replace(/[$,\s]/g, ""));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
};

function showFields(form: FormData) {
  const kind = String(form.get("kind") ?? "national");
  return {
    name: str(form.get("name")) ?? "",
    kind: ["national", "regional", "distributor"].includes(kind) ? kind : "national",
    city: str(form.get("city")),
    state: normalizeProvince(form.get("state")),
    starts_on: str(form.get("starts_on")),
    ends_on: str(form.get("ends_on")),
    booth_cost: money(form.get("booth_cost")),
    travel_cost: money(form.get("travel_cost")),
    hotel_nights: Math.max(0, Math.round(Number(form.get("hotel_nights") ?? 0)) || 0),
    hotel_cost: money(form.get("hotel_cost")),
    other_cost: money(form.get("other_cost")),
    attendees: form.getAll("attendees").map(String).filter(Boolean),
    notes: str(form.get("notes")),
    series: str(form.get("series"))?.slice(0, 120) ?? null,
  };
}

// Until 17-shows-by-year.sql has run, the table has no "series" column: save without it.
const noSeriesColumn = (e: { message?: string } | null) => !!e && /series/.test(e.message ?? "") && /column|schema cache/i.test(e.message ?? "");
const withoutSeries = <T extends { series?: unknown }>(f: T) => { const { series: _drop, ...rest } = f; void _drop; return rest; };

export async function createShow(form: FormData) {
  const me = await requireProfile();
  if (!canWrite(me)) return;
  const fields = showFields(form);
  if (!fields.name || !fields.starts_on) redirect("/shows?error=missing");
  const supabase = await createClient();
  let { data, error } = await supabase.from("trade_shows").insert({ ...fields, owner_id: me.id }).select("id").single();
  if (noSeriesColumn(error)) ({ data, error } = await supabase.from("trade_shows").insert({ ...withoutSeries(fields), owner_id: me.id }).select("id").single());
  if (error || !data) redirect(`/shows?error=${encodeURIComponent(error?.message ?? "error")}`);
  revalidatePath("/shows");
  redirect(`/shows/${data.id}`);
}

export async function updateShow(id: string, form: FormData) {
  await requireProfile();
  const fields = showFields(form);
  if (!fields.name || !fields.starts_on) return { error: "missing" };
  const supabase = await createClient();
  let { error } = await supabase.from("trade_shows").update(fields).eq("id", id);
  if (noSeriesColumn(error)) ({ error } = await supabase.from("trade_shows").update(withoutSeries(fields)).eq("id", id));
  revalidatePath(`/shows/${id}`);
  revalidatePath("/shows");
  return error ? { error: error.message } : { ok: true };
}

/**
 * In the follow-up meeting after a show, the manager hands each lead to the rep
 * for that territory (the database only lets managers change an owner).
 */
export async function assignLead(contactId: string, ownerId: string, showId: string) {
  const me = await requireProfile();
  if (!isManager(me)) return { error: "not allowed" };
  const supabase = await createClient();
  const { error } = await supabase.from("contacts").update({ owner_id: ownerId }).eq("id", contactId);
  revalidatePath(`/shows/${showId}`);
  return error ? { error: error.message } : { ok: true };
}

/** Copies every show of one year into the next (same week, same weekday), skipping any already there. Managers only. */
export async function copyShowsToNextYear(year: number): Promise<{ added: number } | { error: string }> {
  const me = await requireProfile();
  if (!isManager(me)) return { error: "Solo un administrador puede planificar el año." };
  const supabase = await createClient();
  const { data: rows } = await supabase.from("trade_shows").select("*").is("deleted_at", null).gte("starts_on", `${year}-01-01`).lte("starts_on", `${year}-12-31`);
  const { data: next } = await supabase.from("trade_shows").select("*").is("deleted_at", null).gte("starts_on", `${year + 1}-01-01`).lte("starts_on", `${year + 1}-12-31`);
  // Already planned = same show (same series), whatever the name says.
  const have = new Set((next ?? []).map((r) => seriesKey(r as ShowEdition)));
  // 364 days keeps the weekday, so a Sunday–Tuesday show stays Sunday–Tuesday.
  const shift = (d: string | null) => (d ? new Date(Date.parse(`${d}T12:00:00Z`) + 364 * 86400000).toISOString().slice(0, 10) : null);
  const hasSeries = (rows ?? []).some((r) => "series" in r);
  const inserts = (rows ?? []).filter((r) => !have.has(seriesKey(r as ShowEdition))).map((r) => ({
    kind: r.kind, city: r.city, state: r.state, booth_cost: r.booth_cost, travel_cost: r.travel_cost,
    hotel_nights: r.hotel_nights, hotel_cost: r.hotel_cost, other_cost: r.other_cost, attendees: r.attendees,
    ...(hasSeries ? { series: r.series ?? null } : {}),
    name: /\b(19|20)\d{2}\b/.test(r.name as string) ? (r.name as string).replace(String(year), String(year + 1)) : `${r.name} ${year + 1}`,
    starts_on: shift(r.starts_on as string), ends_on: shift(r.ends_on as string | null),
    notes: `Planned from ${year}. Check the real dates and booth before booking.`, owner_id: me.id,
  }));
  if (!inserts.length) return { added: 0 };
  const { error } = await supabase.from("trade_shows").insert(inserts);
  if (error) return { error: error.message };
  revalidatePath("/shows");
  return { added: inserts.length };
}

/** Take a show off the plan (kept in the database, hidden everywhere; contacts met there keep their history). */
export async function removeShow(id: string) {
  const me = await requireProfile();
  if (!canWrite(me)) return { error: "Solo lectura." };
  const supabase = await createClient();
  const { data, error } = await supabase.from("trade_shows").update({ deleted_at: new Date().toISOString() }).eq("id", id).select("id");
  if (error) return { error: error.message };
  if (!data?.length) return { error: "Solo quien agregó la feria, sus asistentes o un administrador pueden quitarla." };
  revalidatePath("/shows");
  revalidatePath("/");
  redirect("/shows");
}

/** Photos of pages from the paper show book (already uploaded to private storage), waiting to be typed up. */
export async function addShowPages(showId: string, paths: string[]): Promise<{ ok?: boolean; n?: number; error?: string }> {
  const me = await requireProfile();
  if (!canWrite(me)) return { error: "read only" };
  const clean = paths.filter((p) => typeof p === "string" && p.startsWith(`shows/${showId}/`) && !p.includes("..")).slice(0, 30);
  if (!clean.length) return { error: "no photos" };
  const supabase = await createClient();
  const { error } = await supabase.from("show_pages").insert(clean.map((path) => ({ show_id: showId, path, taken_by: me.id })));
  revalidatePath(`/shows/${showId}`);
  return error ? { error: error.message } : { ok: true, n: clean.length };
}

/** A book page is typed up (or reopened). */
export async function setShowPageDone(pageId: string, done: boolean): Promise<{ ok?: boolean; error?: string }> {
  const me = await requireProfile();
  if (!canWrite(me)) return { error: "read only" };
  const supabase = await createClient();
  const { data, error } = await supabase.from("show_pages").update(done ? { done_at: new Date().toISOString(), done_by: me.id } : { done_at: null, done_by: null }).eq("id", pageId).select("show_id").single();
  if (data) revalidatePath(`/shows/${data.show_id}`);
  return error ? { error: error.message } : { ok: true };
}

/** One more lead typed from this page. */
export async function countPageLead(pageId: string): Promise<void> {
  await requireProfile();
  const supabase = await createClient();
  const { data } = await supabase.from("show_pages").select("leads_added").eq("id", pageId).single();
  if (data) await supabase.from("show_pages").update({ leads_added: (data.leads_added ?? 0) + 1 }).eq("id", pageId);
}

export type ShowDecision = "follow_up" | "not_interested" | "handed" | "clear";

/**
 * The after-show review: for each lead the team decides follow up, not interested, or hand it
 * to another rep. Kept on the contact (custom.show_review) so the show page works as a folder.
 * Who may decide: the person who added the lead, or a manager (same rule as editing the contact).
 */
export async function reviewShowLead(contactId: string, showId: string, decision: ShowDecision, opts: { repId?: string; days?: number } = {}): Promise<{ ok?: boolean; error?: string }> {
  const me = await requireProfile();
  if (!canWrite(me)) return { error: "read only" };
  const supabase = await createClient();
  const { data: c, error: e1 } = await supabase.from("contacts").select("id, custom, status, next_step, next_step_at, company_id").eq("id", contactId).single();
  if (e1 || !c) return { error: e1?.message ?? "not found" };
  const custom = { ...((c.custom ?? {}) as Record<string, unknown>) };
  const patch: Record<string, unknown> = {};
  let note = "";
  if (decision === "clear") delete custom.show_review;
  else custom.show_review = { decision, at: new Date().toISOString(), by: me.id, ...(opts.repId ? { to: opts.repId } : {}) };
  if (decision === "follow_up") {
    const days = Math.min(365, Math.max(1, Math.round(opts.days ?? 7)));
    const d = new Date(); d.setDate(d.getDate() + days);
    patch.next_step_at = d.toISOString().slice(0, 10);
    if (!c.next_step) patch.next_step = "Follow up from the show";
    if (c.status === "prospect" || c.status === "not_interested") patch.status = "lead";
  } else if (decision === "not_interested") {
    patch.status = "not_interested";
    patch.next_step_at = null;
    note = "Show review: not interested";
  } else if (decision === "handed") {
    const terr = await loadTeamTerritory();
    if (!opts.repId || !terr.repIds.has(opts.repId)) return { error: "Elige a una persona activa del equipo." };
    custom.assigned_to = opts.repId;
    if (!c.next_step_at) { const d = new Date(); d.setDate(d.getDate() + 7); patch.next_step_at = d.toISOString().slice(0, 10); }
    note = `Show review: handed to ${terr.names.get(opts.repId) ?? "a colleague"} to follow up`;
  }
  const { error } = await supabase.from("contacts").update({ ...patch, custom }).eq("id", contactId);
  if (error) return { error: error.message.includes("row-level") ? "Solo quien agregó este contacto, o un administrador, puede decidir." : error.message };
  if (note) await supabase.from("activities").insert({ type: "note", body: note, contact_id: contactId, company_id: c.company_id, owner_id: me.id });
  revalidatePath(`/shows/${showId}`);
  revalidatePath("/");
  return { ok: true };
}

/** Shows for the optional "Met at a show?" box on + New: the last 12 months and the next two weeks, newest first. */
/** Shows for "Met at a show?": last two years to next year, so the rep can type any of them. Small list (~30 a year). */
export async function recentShows(): Promise<import("@/lib/show-pick").PickShow[]> {
  await requireProfile();
  const supabase = await createClient();
  const y = new Date().getUTCFullYear();
  const { data } = await supabase.from("trade_shows").select("id, name, starts_on, ends_on, city, series").is("deleted_at", null)
    .gte("starts_on", `${y - 2}-01-01`).lte("starts_on", `${y + 1}-12-31`).order("starts_on", { ascending: false }).limit(300);
  return (data ?? []).filter((s) => s.starts_on) as import("@/lib/show-pick").PickShow[];
}
