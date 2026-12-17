"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { canWrite, requireProfile } from "@/lib/session";
import { routeStops } from "@/app/actions/deals";
import { censusUrl, parseCensus, type Point } from "@/lib/route";
import { createEvent, getAccessToken, isConnection } from "@/lib/oauth";
import { placeFromTitle, planTitle, visitBody } from "@/lib/plan-day";

/** One stop of a day plan: an account, optionally a person there, and where you actually meet. */
export interface PlanStop {
  key: string; // "company:<id>" or "contact:<id>"
  companyId: string | null;
  contactId: string | null;
  name: string; // what the rep sees: the company, or the person when there is no company
  person: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  lat: number | null;
  lon: number | null;
}

/** Turn picked contacts and companies into stops (a person's stop is their company's address). */
export async function planStops(refs: { kind: "contact" | "company"; id: string }[]): Promise<PlanStop[]> {
  await requireProfile();
  const cIds = refs.filter((r) => r.kind === "contact").map((r) => r.id).slice(0, 60);
  const coIds = refs.filter((r) => r.kind === "company").map((r) => r.id).slice(0, 60);
  const supabase = await createClient();
  const [people, cos, links] = await Promise.all([
    cIds.length ? routeStops(cIds, "contact") : [],
    coIds.length ? routeStops(coIds, "company") : [],
    cIds.length ? supabase.from("contacts").select("id, company_id").in("id", cIds) : { data: [] },
  ]);
  const companyOf = new Map(((links.data ?? []) as { id: string; company_id: string | null }[]).map((r) => [r.id, r.company_id]));
  const out = new Map<string, PlanStop>();
  for (const c of cos) out.set(`company:${c.id}`, { key: `company:${c.id}`, companyId: c.id, contactId: null, name: c.name, person: null, address: c.address, city: c.city, state: c.state, lat: c.lat, lon: c.lon });
  for (const p of people) out.set(`contact:${p.id}`, { key: `contact:${p.id}`, companyId: companyOf.get(p.id) ?? null, contactId: p.id, name: p.company ?? p.name, person: p.name, address: p.address, city: p.city, state: p.state, lat: p.lat, lon: p.lon });
  return refs.map((r) => out.get(`${r.kind}:${r.id}`)).filter((s): s is PlanStop => !!s);
}

/** A meeting place typed by the rep ("Starbucks, 5th Ave, New York"). Street addresses get an exact point; other places return null. */
export async function placePoint(text: string): Promise<Point | null> {
  await requireProfile();
  const q = text.trim().slice(0, 200);
  if (q.length < 6 || !/\d/.test(q)) return null; // the Census geocoder only knows street addresses
  try {
    const res = await fetch(censusUrl(q), { signal: AbortSignal.timeout(6000), cache: "no-store" });
    return res.ok ? parseCensus(await res.json()) : null;
  } catch { return null; }
}

export interface SavePlanInput {
  stops: { companyId: string | null; contactId: string | null; name: string; person: string | null; place: string | null; startIso: string; minutes: number }[];
  toCalendar: boolean;
  lang?: "en" | "it";
}

/**
 * Save the day: one planned visit per stop (on My Day and in the weekly log as pending),
 * and, when the rep's Google/Outlook calendar is connected, one calendar event each with the meeting place.
 */
export async function savePlan(input: SavePlanInput): Promise<{ created: number; pushed: number; calendarError?: string; error?: string }> {
  const me = await requireProfile();
  if (!canWrite(me)) return { created: 0, pushed: 0, error: "Cuenta de solo lectura." };
  const it = input.lang === "it";
  const stops = input.stops.filter((s) => (s.companyId || s.contactId) && Number.isFinite(Date.parse(s.startIso))).slice(0, 12);
  if (!stops.length) return { created: 0, pushed: 0, error: it ? "Elige al menos una parada." : "Pick at least one stop." };
  const supabase = await createClient();
  const rows = stops.map((s) => ({
    title: planTitle(s.name, s.person, s.place, input.lang ?? "en"),
    due_at: new Date(s.startIso).toISOString(), kind: "visit", assignee_id: me.id, contact_id: s.contactId, company_id: s.companyId,
  }));
  const { data: tasks, error } = await supabase.from("tasks").insert(rows).select("id");
  if (error) return { created: 0, pushed: 0, error: error.message };

  let pushed = 0;
  let calendarError: string | undefined;
  if (input.toCalendar) {
    const conn = await getAccessToken(supabase);
    if (!conn) calendarError = it ? "Calendario no conectado: las visitas están en Mi día." : "Calendar not connected: the visits are on My Day.";
    else if (!isConnection(conn)) calendarError = conn.error;
    else {
      const base = process.env.APP_URL?.replace(/\/$/, "") || "https://tudela-crm.fvanoordt3.workers.dev";
      for (let i = 0; i < stops.length; i++) {
        const s = stops[i];
        const link = s.contactId ? `${base}/contacts/${s.contactId}` : `${base}/companies/${s.companyId}`;
        const r = await createEvent(conn, { title: rows[i].title, startIso: rows[i].due_at, minutes: Math.max(10, Math.min(600, s.minutes)), details: `Tudela Draws CRM: ${link}`, location: s.place || undefined, invite: null, video: false, requestId: tasks?.[i]?.id ?? `${Date.now()}-${i}` });
        if (r.ok) {
          pushed++;
          if (tasks?.[i]) await supabase.from("tasks").update({ external_event_id: `${conn.provider}:${r.id}`.slice(0, 300) }).eq("id", tasks[i].id);
        } else calendarError = r.error;
      }
    }
  }
  revalidatePath("/"); revalidatePath("/log");
  return { created: tasks?.length ?? 0, pushed, calendarError };
}

/**
 * "Visited": record the visit on the account, so it shows on the company page and on every person
 * who works there, and tick off the planned visit. A person is attached only when the rep met someone specific.
 */
export async function logVisit(input: { taskId?: string | null; companyId?: string | null; contactId?: string | null; place?: string | null; note?: string | null }): Promise<{ ok?: true; error?: string }> {
  const me = await requireProfile();
  if (!canWrite(me)) return { error: "Cuenta de solo lectura." };
  const supabase = await createClient();
  let { companyId, contactId } = input;
  let place = input.place ?? null;
  if (input.taskId) {
    const { data: t } = await supabase.from("tasks").select("title, contact_id, company_id").eq("id", input.taskId).maybeSingle();
    if (t) {
      companyId = companyId ?? t.company_id; contactId = contactId ?? t.contact_id;
      place = place ?? placeFromTitle(t.title);
    }
  }
  if (!companyId && !contactId) return { error: "No hay dónde registrar la visita." };
  if (!companyId && contactId) {
    const { data: c } = await supabase.from("contacts").select("company_id").eq("id", contactId).maybeSingle();
    companyId = c?.company_id ?? null;
  }
  const { error } = await supabase.from("activities").insert({
    type: "visit", body: visitBody(place, input.note ?? null), contact_id: contactId ?? null, company_id: companyId, owner_id: me.id, occurred_at: new Date().toISOString(),
  });
  if (error) return { error: error.message };
  if (input.taskId) await supabase.from("tasks").update({ status: "done", completed_at: new Date().toISOString() }).eq("id", input.taskId);
  revalidatePath("/", "layout");
  if (companyId) revalidatePath(`/companies/${companyId}`);
  if (contactId) revalidatePath(`/contacts/${contactId}`);
  return { ok: true };
}
