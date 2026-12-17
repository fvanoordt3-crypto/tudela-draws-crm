// What each year of a show brought in: leads met there, how far they got, deals won.
import type { createClient } from "./supabase/server";
import { showTotal, type ShowRow } from "./shows";
import { editionNumber, editionYear, groupSeries, type Series } from "./show-series";

export interface EditionStats {
  leads: number;
  /** status "lead": interested, talking to us */
  interested: number;
  clients: number;
  notInterested: number;
  dealsOpen: number;
  openValue: number;
  dealsWon: number;
  wonValue: number;
}

export const emptyStats = (): EditionStats => ({ leads: 0, interested: 0, clients: 0, notInterested: 0, dealsOpen: 0, openValue: 0, dealsWon: 0, wonValue: 0 });

export interface ContactLite { id: string; status: string; trade_show_id: string | null; company_id: string | null }
export interface DealLite { id: string; stage: string; value: number | null; contact_id: string | null; company_id: string | null; created_at: string }

/**
 * Counts per edition. A deal counts for the year its contact was met there; a deal on the
 * company of someone met there counts too when it was opened on or after that show's first day
 * (so an account that was already a client doesn't credit the show). Each deal counts once:
 * the earliest show it can be credited to.
 */
export function editionStats(shows: Pick<ShowRow, "id" | "starts_on">[], contacts: ContactLite[], deals: DealLite[]): Map<string, EditionStats> {
  const out = new Map<string, EditionStats>(shows.map((s) => [s.id, emptyStats()]));
  const start = new Map(shows.map((s) => [s.id, s.starts_on]));
  const showOfContact = new Map<string, string>();
  const showsOfCompany = new Map<string, string[]>();
  for (const c of contacts) {
    const st = c.trade_show_id ? out.get(c.trade_show_id) : undefined;
    if (!st || !c.trade_show_id) continue;
    st.leads++;
    if (c.status === "lead") st.interested++;
    else if (c.status === "client") st.clients++;
    else if (c.status === "not_interested") st.notInterested++;
    showOfContact.set(c.id, c.trade_show_id);
    if (c.company_id) showsOfCompany.set(c.company_id, [...(showsOfCompany.get(c.company_id) ?? []), c.trade_show_id]);
  }
  for (const d of deals) {
    let sid = d.contact_id ? showOfContact.get(d.contact_id) : undefined;
    if (!sid && d.company_id) {
      const day = d.created_at.slice(0, 10);
      sid = (showsOfCompany.get(d.company_id) ?? []).filter((x) => (start.get(x) ?? "9999") <= day).sort((a, b) => (start.get(a) ?? "").localeCompare(start.get(b) ?? ""))[0];
    }
    const st = sid ? out.get(sid) : undefined;
    if (!st) continue;
    const v = Number(d.value ?? 0) || 0;
    if (d.stage === "won") { st.dealsWon++; st.wonValue += v; }
    else if (d.stage !== "lost") { st.dealsOpen++; st.openValue += v; }
  }
  return out;
}

/** Loads the contacts and deals behind a set of show ids and counts them. */
export async function loadEditionStats(supabase: Awaited<ReturnType<typeof createClient>>, shows: Pick<ShowRow, "id" | "starts_on">[]): Promise<Map<string, EditionStats>> {
  const ids = shows.map((s) => s.id);
  if (!ids.length) return new Map();
  const contacts: ContactLite[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const { data } = await supabase.from("contacts").select("id, status, trade_show_id, company_id").in("trade_show_id", ids.slice(i, i + 100)).is("deleted_at", null).limit(10000);
    contacts.push(...((data ?? []) as ContactLite[]));
  }
  const cids = contacts.map((c) => c.id);
  const coids = [...new Set(contacts.map((c) => c.company_id).filter((x): x is string => !!x))];
  const deals = new Map<string, DealLite>();
  const cols = "id, stage, value, contact_id, company_id, created_at";
  for (let i = 0; i < cids.length; i += 200) {
    const { data } = await supabase.from("deals").select(cols).in("contact_id", cids.slice(i, i + 200)).is("deleted_at", null);
    for (const d of (data ?? []) as DealLite[]) deals.set(d.id, d);
  }
  for (let i = 0; i < coids.length; i += 200) {
    const { data } = await supabase.from("deals").select(cols).in("company_id", coids.slice(i, i + 200)).is("deleted_at", null);
    for (const d of (data ?? []) as DealLite[]) deals.set(d.id, d);
  }
  return editionStats(shows, contacts, [...deals.values()]);
}

export interface EditionLine { show: ShowRow; year: number | null; no: number | null; cost: number; stats: EditionStats }

/** One line per year of a series, oldest first, with its year number (1st, 2nd...). */
export function seriesLines(series: Series<ShowRow>, all: ShowRow[], stats: Map<string, EditionStats>): EditionLine[] {
  return series.editions.map((s) => ({ show: s, year: editionYear(s), no: editionNumber(s, all), cost: showTotal(s), stats: stats.get(s.id) ?? emptyStats() }));
}

export { groupSeries };
