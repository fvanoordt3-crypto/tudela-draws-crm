"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/session";
import { DEAL_KINDS, DEAL_STAGES, DEAL_TEMPERATURES, DEAL_TYPES, FORECAST_CALLS, LOST_REASONS } from "@/lib/picklists";
import { addDays, localDate } from "@/lib/dates";
import { ensureCompany } from "@/app/actions/contacts";
import { censusUrl, parseCensus, stopQuery } from "@/lib/route";

const str = (v: FormDataEntryValue | null) => {
  const s = typeof v === "string" ? v.trim() : "";
  return s ? s : null;
};
const oneOf = (v: string | null, list: { value: string }[], fallback: string | null) => (v && list.some((o) => o.value === v) ? v : fallback);
const money = (v: string | null) => {
  if (!v) return null;
  const n = Number(v.replace(/[$,\s]/g, ""));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
};

function refresh(contactId?: string | null, companyId?: string | null, brokerId?: string | null) {
  revalidatePath("/deals");
  if (brokerId) revalidatePath(`/companies/${brokerId}`);
  revalidatePath("/");
  revalidatePath("/insights");
  if (contactId) revalidatePath(`/contacts/${contactId}`);
  if (companyId) revalidatePath(`/companies/${companyId}`);
}

export async function saveDeal(id: string | null, form: FormData): Promise<{ error?: string; id?: string }> {
  const me = await requireProfile();
  if (me.role === "viewer") return { error: "Cuenta de solo lectura." };
  const supabase = await createClient();
  const name = str(form.get("name"));
  if (!name) return { error: "Ponle un nombre al negocio, ej. “La Ola Surf Shop: reposición de toallas”." };
  const stage = oneOf(str(form.get("stage")), DEAL_STAGES, "new")!;
  const next = str(form.get("next_step"));
  const contactId = str(form.get("contact_id"));
  let companyId = str(form.get("company_id"));
  // Typed a company that isn't in the list yet: add it.
  const companyText = str(form.get("company"));
  if (!companyId && companyText) {
    try { companyId = await ensureCompany(supabase, companyText, me.id); } catch (e) { return { error: (e as Error).message }; }
  }
  // A deal for a person belongs to that person's company too.
  if (contactId && !companyId) {
    const { data } = await supabase.from("contacts").select("company_id").eq("id", contactId).single();
    companyId = data?.company_id ?? null;
  }
  const row = {
    name,
    kind: oneOf(str(form.get("kind")), DEAL_KINDS, "new_account"),
    stage,
    value: money(str(form.get("value"))),
    expected_close: str(form.get("expected_close")),
    contact_id: contactId,
    company_id: companyId,
    next_step: next,
    // Every open deal keeps a dated next step, so nothing slips.
    next_step_at: str(form.get("next_step_at")) ?? (next && stage !== "won" && stage !== "lost" ? addDays(localDate(), 7) : null),
    lost_reason: stage === "lost" ? oneOf(str(form.get("lost_reason")), LOST_REASONS, "other") : null,
    notes: str(form.get("notes")),
  };
  // Forecast call: only for open deals. Calling a deal without a close date
  // means "this month", so the close date becomes the end of the month.
  const open = stage !== "won" && stage !== "lost";
  const forecast = open ? oneOf(str(form.get("forecast")), FORECAST_CALLS, null) : null;
  if (forecast && !row.expected_close) {
    const [y, m] = localDate().split("-").map(Number);
    row.expected_close = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  }
  // Private label, Tudela Draws brand or mixed (column added by crm-import/8-rep-edit-and-deal-type.sql).
  const dealType = oneOf(str(form.get("deal_type")), DEAL_TYPES, null);
  // Broker the deal comes through (column added by crm-import/18-deal-brokers.sql). Never the customer itself.
  const brokerRaw = str(form.get("broker_id"));
  const brokerId = brokerRaw && brokerRaw !== companyId ? brokerRaw : null;
  // Deal temperature: hot / mild / cold (column added by crm-import/33-deal-stages-temperature.sql).
  const temperature = oneOf(str(form.get("temperature")), DEAL_TEMPERATURES, null);
  const full = { ...row, forecast, ...(form.has("deal_type") ? { deal_type: dealType } : {}), ...(form.has("broker_id") ? { broker_id: brokerId } : {}), ...(form.has("temperature") ? { temperature } : {}) };
  // Until the forecast / deal type / broker / temperature columns are added in Supabase, save everything else.
  const noForecastCol = (e: { message: string } | null) => !!e && /forecast|deal_type|broker_id|temperature/.test(e.message);
  if (id) {
    let { error } = await supabase.from("deals").update(full).eq("id", id);
    if (noForecastCol(error)) ({ error } = await supabase.from("deals").update(row).eq("id", id));
    if (error) return { error: error.message };
  } else {
    let { data, error } = await supabase.from("deals").insert({ ...full, owner_id: me.id }).select("id").single();
    if (noForecastCol(error)) ({ data, error } = await supabase.from("deals").insert({ ...row, owner_id: me.id }).select("id").single());
    if (error || !data) return { error: error?.message ?? "Not saved" };
    id = data.id;
  }
  refresh(contactId, companyId, brokerId);
  return { id: id ?? undefined };
}

export interface BrokerHit { id: string; name: string }

/** Companies marked as Broker, for the "Through a broker" box on a deal. */
export async function listBrokers(): Promise<BrokerHit[]> {
  await requireProfile();
  const supabase = await createClient();
  const { data } = await supabase.from("companies").select("id, name").eq("channel", "broker").is("deleted_at", null).order("name").limit(300);
  return (data ?? []) as BrokerHit[];
}

/** Move a deal on the board. Won deals also mark the contact as a client. */
export async function moveDeal(id: string, stage: string, lostReason?: string): Promise<{ error?: string }> {
  const me = await requireProfile();
  if (me.role === "viewer") return { error: "Cuenta de solo lectura." };
  if (!DEAL_STAGES.some((s) => s.value === stage)) return { error: "Etapa desconocida." };
  const supabase = await createClient();
  const patch: Record<string, unknown> = { stage };
  if (stage === "lost") patch.lost_reason = oneOf(lostReason ?? null, LOST_REASONS, "other");
  if (stage === "won" || stage === "lost") { patch.next_step = null; patch.next_step_at = null; }
  const { data, error } = await supabase.from("deals").update(patch).eq("id", id).select("contact_id, company_id").single();
  if (error) return { error: error.message };
  if (stage === "won" && data?.contact_id) {
    await supabase.from("contacts").update({ status: "client" }).eq("id", data.contact_id).in("status", ["prospect", "lead"]);
  }
  if (stage === "won" && data?.company_id) {
    await supabase.from("companies").update({ account_type: "customer" }).eq("id", data.company_id).eq("account_type", "prospect");
  }
  refresh(data?.contact_id, data?.company_id);
  return {};
}

export async function archiveDeal(id: string): Promise<{ error?: string }> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("deals").update({ deleted_at: new Date().toISOString() }).eq("id", id).select("contact_id, company_id").single();
  if (error) return { error: error.message };
  refresh(data?.contact_id, data?.company_id);
  return {};
}

export interface ContactHit { id: string; full_name: string; company_name: string | null; company_id: string | null }

/** People for a deal's main contact. With a company and nothing typed, that company's people come first. */
export async function searchContacts(q: string, companyId?: string | null): Promise<ContactHit[]> {
  await requireProfile();
  const supabase = await createClient();
  let query = supabase.from("contacts").select("id, full_name, company_name, company_id").is("deleted_at", null).limit(8);
  const term = q.trim().replace(/[%,()]/g, " ");
  if (!term && companyId) query = query.eq("company_id", companyId).order("full_name");
  else query = term ? query.ilike("search_text", `%${term.toLowerCase()}%`) : query.order("updated_at", { ascending: false });
  const { data } = await query;
  return (data ?? []) as ContactHit[];
}

export interface RouteStop { id: string; name: string; company: string | null; address: string | null; city: string | null; state: string | null; lat: number | null; lon: number | null }

type GeoCompany = { id: string; address: string | null; city: string | null; province: string | null; custom: Record<string, unknown> | null };

/** Street addresses not yet placed on the map get a point from the free US Census geocoder, saved on the account for next time. */
async function placeCompanies(supabase: Awaited<ReturnType<typeof createClient>>, companies: GeoCompany[]): Promise<Map<string, { lat: number; lon: number }>> {
  const out = new Map<string, { lat: number; lon: number }>();
  const todo: { c: GeoCompany; q: string }[] = [];
  for (const c of companies) {
    const g = (c.custom ?? {}).geo as { lat?: number; lon?: number; q?: string } | undefined;
    const q = c.address?.trim() ? stopQuery({ label: "", address: c.address, company: null, city: c.city, state: c.province }) : null;
    if (g && typeof g.lat === "number" && typeof g.lon === "number" && (!q || g.q === q)) out.set(c.id, { lat: g.lat, lon: g.lon });
    else if (q && !(g && g.q === q)) todo.push({ c, q }); // a failed lookup is remembered (g.q set, no lat) and not retried until the address changes
  }
  for (let i = 0; i < Math.min(todo.length, 20); i += 5) {
    await Promise.all(todo.slice(i, i + 5).map(async ({ c, q }) => {
      let pt: { lat: number; lon: number } | null = null;
      try {
        const r = await fetch(censusUrl(q), { signal: AbortSignal.timeout(6000) });
        if (!r.ok) return; // service down: try again next time
        pt = parseCensus(await r.json());
      } catch { return; }
      if (pt) out.set(c.id, pt);
      // Saved for everyone; RLS lets only the owner or a manager write, which is fine: others just look it up again.
      await supabase.from("companies").update({ custom: { ...(c.custom ?? {}), geo: { ...(pt ?? {}), q, src: "census", at: new Date().toISOString().slice(0, 10) } } }).eq("id", c.id);
    }));
  }
  return out;
}

/** Stops for the day planner: contacts (their company's address) or accounts. Exact points where the address is known. */
export async function routeStops(ids: string[], kind: "contact" | "company" = "contact"): Promise<RouteStop[]> {
  await requireProfile();
  if (!ids.length) return [];
  const supabase = await createClient();
  if (kind === "company") {
    const { data } = await supabase.from("companies").select("id, name, address, city, province, custom").in("id", ids.slice(0, 60));
    const rows = (data ?? []) as (GeoCompany & { name: string })[];
    const geo = await placeCompanies(supabase, rows);
    const byId = new Map(rows.map((c) => [c.id, c]));
    return ids.map((id) => byId.get(id)).filter((c): c is GeoCompany & { name: string } => !!c).map((c) => ({
      id: c.id, name: c.name, company: c.name, address: c.address, city: c.city, state: c.province, lat: geo.get(c.id)?.lat ?? null, lon: geo.get(c.id)?.lon ?? null,
    }));
  }
  const { data } = await supabase.from("contacts").select("id, full_name, company_name, city, province, company_id, companies(id, address, city, province, custom)").in("id", ids.slice(0, 60));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows = (data ?? []) as any[];
  const geo = await placeCompanies(supabase, rows.map((c) => c.companies).filter(Boolean));
  const byId = new Map(rows.map((c) => [c.id, c]));
  return ids.map((id) => byId.get(id)).filter(Boolean).map((c) => ({
    id: c.id,
    name: c.full_name,
    company: c.company_name,
    address: c.companies?.address ?? null,
    city: c.companies?.city ?? c.city,
    state: c.companies?.province ?? c.province,
    lat: c.company_id ? geo.get(c.company_id)?.lat ?? null : null,
    lon: c.company_id ? geo.get(c.company_id)?.lon ?? null : null,
  }));
}

/** One-tap forecast call from the board: commit, best_case, stretch or "" to clear. */
export async function setForecast(id: string, call: string): Promise<{ error?: string }> {
  const me = await requireProfile();
  if (me.role === "viewer") return { error: "Cuenta de solo lectura." };
  const forecast = oneOf(call || null, FORECAST_CALLS, null);
  const supabase = await createClient();
  const { data: d, error: readErr } = await supabase.from("deals").select("expected_close, contact_id, company_id").eq("id", id).single();
  if (readErr || !d) return { error: readErr?.message ?? "not found" };
  const patch: Record<string, unknown> = { forecast };
  if (forecast && !d.expected_close) {
    const [y, m] = localDate().split("-").map(Number);
    patch.expected_close = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  }
  const { error } = await supabase.from("deals").update(patch).eq("id", id);
  if (error) return { error: /forecast/.test(error.message) ? "Forecast is not switched on yet: run the database change in Supabase first." : error.message };
  refresh(d.contact_id, d.company_id);
  return {};
}

/** One tap on a deal card: Hot, Mild or Cold ("" clears it). */
export async function setDealTemperature(id: string, value: string): Promise<{ error?: string }> {
  const me = await requireProfile();
  if (me.role === "viewer") return { error: "Cuenta de solo lectura." };
  const temperature = oneOf(value || null, DEAL_TEMPERATURES, null);
  const supabase = await createClient();
  const { data, error } = await supabase.from("deals").update({ temperature }).eq("id", id).select("contact_id, company_id").single();
  if (error) return { error: /temperature/.test(error.message) ? "Deal temperature is not switched on yet: run the database change in Supabase first." : error.message };
  refresh(data?.contact_id, data?.company_id);
  return {};
}
