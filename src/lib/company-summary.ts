// One place that answers "what's going on with this account?" for the company
// page, the New contact form and the Deals board.
import type { createClient } from "@/lib/supabase/server";
import { localDate, addDays } from "@/lib/dates";
import { isOpen, reorderStatus, weighted } from "@/lib/deals";

type Supa = Awaited<ReturnType<typeof createClient>>;

export interface CompanyPerson {
  id: string;
  full_name: string;
  job_title: string | null;
  status: string;
  buying_role: string | null;
  email: string | null;
  phone: string | null;
  last_contacted_at: string | null;
  next_step: string | null;
  next_step_at: string | null;
  owner_name: string | null;
}

export interface CompanyActivity { id: string; type: string; outcome: string | null; subject?: string | null; body: string | null; note?: string | null; private?: boolean; owner_id?: string | null; occurred_at: string; contact_id: string | null; contact_name: string | null; owner_name: string | null }
export interface CompanyDeal {
  id: string; name: string; stage: string; value: number | null; next_step_at: string | null; owner_name: string | null;
  /** Broker deals: on the customer's page, the broker it came through; on the broker's page, the end customer. */
  via?: { role: "broker" | "customer"; id: string; name: string } | null;
}

export interface CompanySummary {
  id: string;
  name: string;
  channel: string | null;
  account_type: string;
  city: string | null;
  province: string | null;
  address: string | null;
  website: string | null;
  owner_name: string | null;
  people: CompanyPerson[];
  byStatus: Record<string, number>;
  hasDecisionMaker: boolean;
  lastContact: string | null;
  lastOrder: string | null;
  orders90: number;
  orders365: number;
  reorder: ReturnType<typeof reorderStatus>;
  openDeals: number;
  openValue: number;
  weightedValue: number;
  wonValue365: number;
  deals: CompanyDeal[];
  recent: CompanyActivity[];
  overdueSteps: number;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const name = (x: any) => (x?.full_name as string | undefined) ?? null;

/**
 * Deals of an account: as the customer, or as the broker it comes through. Each deal is one
 * row, so team totals count it once. Before crm-import/18-deal-brokers.sql, direct deals only.
 */
async function companyDeals(supabase: Supa, id: string) {
  const cols = "id, name, stage, value, next_step_at, closed_at, company_id, broker_id, profiles!deals_owner_id_fkey(full_name)";
  const r = await supabase.from("deals").select(cols).or(`company_id.eq.${id},broker_id.eq.${id}`).is("deleted_at", null).order("updated_at", { ascending: false }).limit(30);
  if (!r.error) return r;
  return supabase.from("deals").select(cols.replace(" broker_id,", "")).eq("company_id", id).is("deleted_at", null).order("updated_at", { ascending: false }).limit(30);
}

export async function companySummary(supabase: Supa, id: string, opts: { activities?: number } = {}): Promise<CompanySummary | null> {
  const today = localDate();
  const [co, people, deals] = await Promise.all([
    supabase.from("companies").select("id, name, channel, account_type, city, province, address, website, profiles!companies_owner_id_fkey(full_name)").eq("id", id).maybeSingle(),
    supabase.from("contacts").select("id, full_name, job_title, status, buying_role, email, phone, mobile, last_contacted_at, next_step, next_step_at, profiles!contacts_owner_id_fkey(full_name)").eq("company_id", id).is("deleted_at", null).order("last_contacted_at", { ascending: false, nullsFirst: false }).limit(100),
    companyDeals(supabase, id),
  ]);
  if (!co.data) return null;
  // Activities on the company itself or on any of its people (older calls logged on a person had no company).
  const ids = (people.data ?? []).map((p) => p.id as string);
  const scope = ids.length ? `company_id.eq.${id},contact_id.in.(${ids.join(",")})` : `company_id.eq.${id}`;
  const [acts, orders] = await Promise.all([
    // Notes stay off this list, except a booked call/meeting/visit ("Meeting scheduled"), which is filtered below.
    supabase.from("activities").select("id, type, outcome, subject, body, note, private, owner_id, occurred_at, contact_id, contacts(full_name), profiles!activities_owner_id_fkey(full_name)").or(scope).order("occurred_at", { ascending: false }).limit((opts.activities ?? 8) * 3),
    supabase.from("activities").select("occurred_at").or(scope).eq("outcome", "order").gte("occurred_at", addDays(today, -365)).order("occurred_at", { ascending: false }).limit(200),
  ]);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const actRows = ((acts.data ?? []) as any[]).filter((a) => a.type !== "note" || String(a.subject ?? "").startsWith("sch:")).slice(0, opts.activities ?? 8);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ppl: CompanyPerson[] = ((people.data ?? []) as any[]).map((p) => ({
    id: p.id, full_name: p.full_name, job_title: p.job_title, status: p.status, buying_role: p.buying_role, email: p.email,
    phone: p.mobile ?? p.phone, last_contacted_at: p.last_contacted_at, next_step: p.next_step, next_step_at: p.next_step_at, owner_name: name(p.profiles),
  }));
  const byStatus: Record<string, number> = {};
  for (const p of ppl) byStatus[p.status] = (byStatus[p.status] ?? 0) + 1;
  const orderDates = (orders.data ?? []).map((o) => o.occurred_at as string);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const dl = ((deals.data ?? []) as any[]).map((d) => ({ ...d, value: d.value == null ? null : Number(d.value) }));
  // Deals through a broker show on the broker's page and the customer's page: name the other side.
  const otherIds = [...new Set(dl.map((d) => (d.company_id === id ? d.broker_id : d.broker_id === id ? d.company_id : null)).filter((x): x is string => !!x))];
  const otherName = new Map<string, string>();
  if (otherIds.length) for (const c of (await supabase.from("companies").select("id, name").in("id", otherIds)).data ?? []) otherName.set(c.id, c.name);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const via = (d: any): CompanyDeal["via"] => {
    if (d.broker_id && d.company_id === id) return { role: "broker", id: d.broker_id, name: otherName.get(d.broker_id) ?? "" };
    if (d.broker_id === id && d.company_id) return { role: "customer", id: d.company_id, name: otherName.get(d.company_id) ?? "" };
    return null;
  };
  const open = dl.filter(isOpen);
  const lastContact = [...ppl.map((p) => p.last_contacted_at), actRows.find((a) => a.type !== "note")?.occurred_at as string | undefined].filter((x): x is string => !!x).sort().pop() ?? null;
  return {
    id: co.data.id,
    name: co.data.name,
    channel: co.data.channel,
    account_type: co.data.account_type,
    city: co.data.city,
    province: co.data.province,
    address: co.data.address,
    website: co.data.website,
    owner_name: name(co.data.profiles),
    people: ppl,
    byStatus,
    hasDecisionMaker: ppl.some((p) => p.buying_role === "decision_maker"),
    lastContact,
    lastOrder: orderDates[0] ?? null,
    orders90: orderDates.filter((d) => d.slice(0, 10) >= addDays(today, -90)).length,
    orders365: orderDates.length,
    reorder: reorderStatus(orderDates, today),
    openDeals: open.length,
    openValue: open.reduce((a, d) => a + (d.value ?? 0), 0),
    weightedValue: open.reduce((a, d) => a + weighted(d), 0),
    wonValue365: dl.filter((d) => d.stage === "won" && d.closed_at && d.closed_at.slice(0, 10) >= addDays(today, -365)).reduce((a, d) => a + (d.value ?? 0), 0),
    deals: dl.map((d) => ({ id: d.id, name: d.name, stage: d.stage, value: d.value, next_step_at: d.next_step_at, owner_name: name(d.profiles), via: via(d) })),
    recent: actRows.map((a) => ({ id: a.id, type: a.type, outcome: a.outcome, subject: a.subject ?? null, body: a.body, note: a.note ?? null, private: !!a.private, owner_id: a.owner_id, occurred_at: a.occurred_at, contact_id: a.contact_id, contact_name: name(a.contacts), owner_name: name(a.profiles) })),
    overdueSteps: ppl.filter((p) => p.next_step_at && p.next_step_at < today).length,
  };
}
