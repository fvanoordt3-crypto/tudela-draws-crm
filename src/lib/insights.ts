/** Numbers for the manager dashboard, computed from plain rows so they can be tested. */
import { addDays, localDate, weekStart } from "@/lib/dates";
import { regionOf } from "@/lib/provinces";

export interface ActRow { owner_id: string; type: string; outcome: string | null; occurred_at: string; contact_id: string | null }
export interface ContactRow { id: string; owner_id: string; status: string; created_at: string; next_step_at: string | null; last_contacted_at: string | null; province: string | null; trade_show_id: string | null }
export interface Person { id: string; full_name: string; role: string }

export const isVisit = (t: string) => t === "visit" || t === "ride_along";
const ACTIVE = new Set(["prospect", "lead", "client"]);

export interface RepScore {
  id: string; name: string;
  calls: number; visits: number; meetings: number; total: number;
  /** deals won in the period, and their value (we track deals, not orders: won accounts go to customer service) */
  won: number; wonValue: number;
  newContacts: number; newLeads: number;
  overdue: number; noNextStep: number; quietClients: number; owned: number;
  lastActivity: string | null; prevTotal: number;
}

export interface WonDeal { owner_id: string; stage: string; value: number | null; closed_at: string | null }

export function repScores(people: Person[], acts: ActRow[], contacts: ContactRow[], from: string, prevFrom: string, today = localDate(), to?: string, prevTo?: string, deals: WonDeal[] = []): RepScore[] {
  const quietCut = new Date(Date.now() - 30 * 86400000).toISOString();
  return people.map((p) => {
    const mine = acts.filter((a) => a.owner_id === p.id);
    const inP = mine.filter((a) => a.occurred_at >= from && (!to || a.occurred_at < to));
    const prev = mine.filter((a) => a.occurred_at >= prevFrom && a.occurred_at < (prevTo ?? from));
    const owned = contacts.filter((c) => c.owner_id === p.id);
    const active = owned.filter((c) => ACTIVE.has(c.status));
    const created = owned.filter((c) => c.created_at >= from && (!to || c.created_at < to));
    return {
      id: p.id, name: p.full_name,
      calls: inP.filter((a) => a.type === "call").length,
      visits: inP.filter((a) => isVisit(a.type)).length,
      meetings: inP.filter((a) => a.type === "meeting" || a.type === "trade_show").length,
      total: inP.length,
      ...(() => {
        const w = deals.filter((d) => d.owner_id === p.id && d.stage === "won" && d.closed_at && d.closed_at >= from && (!to || d.closed_at < to));
        return { won: w.length, wonValue: w.reduce((t, d) => t + (d.value ?? 0), 0) };
      })(),
      newContacts: created.length,
      newLeads: created.filter((c) => c.status === "lead" || c.status === "client").length,
      overdue: active.filter((c) => c.next_step_at && c.next_step_at < today).length,
      noNextStep: active.filter((c) => !c.next_step_at).length,
      quietClients: owned.filter((c) => c.status === "client" && (!c.last_contacted_at || c.last_contacted_at < quietCut) && !c.next_step_at).length,
      owned: owned.length,
      lastActivity: mine.reduce<string | null>((m, a) => (!m || a.occurred_at > m ? a.occurred_at : m), null),
      prevTotal: prev.length,
    };
  });
}

/** Per-week counts for the last `weeks` weeks (Monday start), oldest first. */
export function weekly<T>(rows: T[], dateOf: (r: T) => string, weeks = 12, today = localDate()): { week: string; n: number }[] {
  const first = addDays(weekStart(today), -7 * (weeks - 1));
  const out = Array.from({ length: weeks }, (_, i) => ({ week: addDays(first, 7 * i), n: 0 }));
  for (const r of rows) {
    const d = dateOf(r).slice(0, 10);
    if (d < first) continue;
    const idx = Math.floor((Date.parse(weekStart(d)) - Date.parse(first)) / (7 * 86400000));
    if (idx >= 0 && idx < weeks) out[idx].n++;
  }
  return out;
}

export function byTerritory(contacts: ContactRow[], from: string, to?: string) {
  const regions = new Map<string, { region: string; prospect: number; lead: number; client: number; total: number; added: number }>();
  for (const c of contacts) {
    const region = regionOf(c.province) ?? "No state";
    const r = regions.get(region) ?? { region, prospect: 0, lead: 0, client: 0, total: 0, added: 0 };
    if (c.status === "prospect" || c.status === "lead" || c.status === "client") r[c.status]++;
    r.total++;
    if (c.created_at >= from && (!to || c.created_at < to)) r.added++;
    regions.set(region, r);
  }
  return Array.from(regions.values()).sort((a, b) => b.total - a.total);
}

export const pctChange = (now: number, before: number): number | null => (before === 0 ? (now === 0 ? 0 : null) : Math.round(((now - before) / before) * 100));

/** Totals per calendar year (oldest first), for the year-by-year view. Years are read in US Eastern time. */
export interface YearRow { year: number; calls: number; visits: number; meetings: number; total: number; orders: number; newContacts: number; newClients: number; wonCount: number; wonValue: number; lostCount: number }
export function byYear(
  years: number[],
  acts: Pick<ActRow, "type" | "outcome" | "occurred_at">[],
  contacts: Pick<ContactRow, "status" | "created_at">[],
  deals: { stage: string; value: number | null; closed_at: string | null }[],
): YearRow[] {
  const yr = (iso: string) => Number(new Date(Date.parse(iso) - 5 * 3600000).toISOString().slice(0, 4));
  const rows = new Map<number, YearRow>(years.map((y) => [y, { year: y, calls: 0, visits: 0, meetings: 0, total: 0, orders: 0, newContacts: 0, newClients: 0, wonCount: 0, wonValue: 0, lostCount: 0 }]));
  for (const a of acts) {
    const r = rows.get(yr(a.occurred_at));
    if (!r) continue;
    r.total++;
    if (a.type === "call") r.calls++;
    else if (isVisit(a.type)) r.visits++;
    else if (a.type === "meeting" || a.type === "trade_show") r.meetings++;
    if (a.outcome === "order") r.orders++;
  }
  for (const c of contacts) {
    const r = rows.get(yr(c.created_at));
    if (!r) continue;
    r.newContacts++;
    if (c.status === "client") r.newClients++;
  }
  for (const d of deals) {
    if (!d.closed_at) continue;
    const r = rows.get(yr(d.closed_at));
    if (!r) continue;
    if (d.stage === "won") { r.wonCount++; r.wonValue += d.value ?? 0; }
    else if (d.stage === "lost") r.lostCount++;
  }
  return years.map((y) => rows.get(y)!);
}

/** Per-month counts for one year (12 slots, "YYYY-MM-01" keys), for the month-by-month bars. */
export function monthly<T>(rows: T[], dateOf: (r: T) => string, year: number): { week: string; n: number }[] {
  const out = Array.from({ length: 12 }, (_, i) => ({ week: `${year}-${String(i + 1).padStart(2, "0")}-01`, n: 0 }));
  for (const r of rows) {
    const t = Date.parse(dateOf(r));
    if (Number.isNaN(t)) continue;
    const d = new Date(t - 5 * 3600000).toISOString();
    if (Number(d.slice(0, 4)) === year) out[Number(d.slice(5, 7)) - 1].n++;
  }
  return out;
}
