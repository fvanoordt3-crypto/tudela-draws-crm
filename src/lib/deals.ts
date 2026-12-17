// Pipeline maths shared by the Deals board, contact pages and the dashboard.
import { DEAL_STAGES, normalizeStage } from "@/lib/picklists";

export interface DealRow {
  id: string;
  name: string;
  kind: string;
  stage: string;
  value: number | null;
  expected_close: string | null;
  next_step: string | null;
  next_step_at: string | null;
  stage_changed_at: string;
  closed_at: string | null;
  created_at: string;
  owner_id: string;
  company_id: string | null;
  contact_id: string | null;
  /** Rep's forecast call for this month: commit, best_case or stretch (null = not called). */
  forecast?: string | null;
  /** maestri_brand, private_label or mixed (null = not set yet). */
  deal_type?: string | null;
  /** Broker company the deal comes through (null = direct). The end customer stays in company_id. */
  broker_id?: string | null;
  /** Deal temperature: hot, mild or cold (null = not set). Not the contact's relationship. */
  temperature?: string | null;
}

export const stageInfo = (stage: string) => DEAL_STAGES.find((s) => s.value === normalizeStage(stage)) ?? DEAL_STAGES[0];
export const isOpen = (d: Pick<DealRow, "stage">) => stageInfo(d.stage).open;
export const weighted = (d: Pick<DealRow, "stage" | "value">) => ((d.value ?? 0) * stageInfo(d.stage).probability) / 100;

const DAY = 86_400_000;
export const daysBetween = (a: string, b: string) => Math.floor((Date.parse(b) - Date.parse(a)) / DAY);

/** Why an open deal needs attention, or null. A deal is stuck after 21 days in one stage. */
export function dealWarning(d: DealRow, today: string): "no_next_step" | "overdue" | "stuck" | null {
  if (!isOpen(d)) return null;
  if (!d.next_step_at) return "no_next_step";
  if (d.next_step_at < today) return "overdue";
  if (daysBetween(d.stage_changed_at.slice(0, 10), today) > 21) return "stuck";
  return null;
}

export interface PipelineSummary {
  open: number;
  openValue: number;
  weightedValue: number;
  won: number;
  wonValue: number;
  lost: number;
  winRate: number | null; // won / (won + lost), in %
  avgWon: number | null;
  avgCycleDays: number | null; // created -> won
  byStage: { stage: string; count: number; value: number }[];
}

/** Summary over deals; won/lost counts only those closed on or after `since` (yyyy-mm-dd) when given. */
export function summarize(deals: DealRow[], since?: string, until?: string): PipelineSummary {
  const open = deals.filter(isOpen);
  const closedIn = (d: DealRow) => !!d.closed_at && (!since || d.closed_at.slice(0, 10) >= since) && (!until || d.closed_at.slice(0, 10) <= until);
  const won = deals.filter((d) => d.stage === "won" && closedIn(d));
  const lost = deals.filter((d) => d.stage === "lost" && closedIn(d));
  const sum = (xs: DealRow[]) => xs.reduce((a, d) => a + (d.value ?? 0), 0);
  const cycles = won.map((d) => daysBetween(d.created_at, d.closed_at!)).filter((n) => n >= 0);
  return {
    open: open.length,
    openValue: sum(open),
    weightedValue: open.reduce((a, d) => a + weighted(d), 0),
    won: won.length,
    wonValue: sum(won),
    lost: lost.length,
    winRate: won.length + lost.length ? Math.round((won.length / (won.length + lost.length)) * 100) : null,
    avgWon: won.length ? sum(won) / won.length : null,
    avgCycleDays: cycles.length ? Math.round(cycles.reduce((a, n) => a + n, 0) / cycles.length) : null,
    byStage: DEAL_STAGES.filter((s) => s.open).map((s) => {
      const xs = open.filter((d) => normalizeStage(d.stage) === s.value);
      return { stage: s.value, count: xs.length, value: sum(xs) };
    }),
  };
}

/**
 * Reorder rhythm for one client from the dates of their logged orders.
 * Needs two or more orders. "Due" once the usual gap has passed, with a few
 * days' grace so a rep is not nagged a day early.
 */
export function reorderStatus(orderDates: string[], today: string): { every: number; last: string; dueIn: number } | null {
  const days = Array.from(new Set(orderDates.map((d) => d.slice(0, 10)))).sort();
  if (days.length < 2) return null;
  const gaps = days.slice(1).map((d, i) => daysBetween(days[i], d)).filter((g) => g > 0);
  if (!gaps.length) return null;
  const sorted = [...gaps].sort((a, b) => a - b);
  const every = sorted[Math.floor(sorted.length / 2)]; // median gap ignores one odd order
  const last = days[days.length - 1];
  return { every, last, dueIn: every - daysBetween(last, today) };
}

export interface ForecastLine {
  owner_id: string;
  won: number; // value already won this month
  commit: number;
  best_case: number;
  stretch: number;
  uncalled: number; // open deals expected to close this month with no call yet
  counts: { won: number; commit: number; best_case: number; stretch: number; uncalled: number };
}

const emptyLine = (owner_id: string): ForecastLine => ({ owner_id, won: 0, commit: 0, best_case: 0, stretch: 0, uncalled: 0, counts: { won: 0, commit: 0, best_case: 0, stretch: 0, uncalled: 0 } });

/**
 * The month's forecast, as it is reviewed in a weekly forecast meeting:
 * won so far, then each open deal by the rep's own call (commit / best case /
 * stretch). A deal counts when it closed this month (won) or is open and
 * expected to close by the end of the month, overdue close dates included,
 * because a slipped deal still has to be called. (Saving a call without a
 * close date sets it to the end of the month, see saveDeal.) Returns one line per owner
 * and a team total.
 */
export function monthForecast(deals: DealRow[], monthStart: string, monthEnd: string): { total: ForecastLine; byOwner: ForecastLine[] } {
  const lines = new Map<string, ForecastLine>();
  const total = emptyLine("all");
  const add = (owner: string, key: keyof ForecastLine["counts"], value: number) => {
    const l = lines.get(owner) ?? emptyLine(owner);
    lines.set(owner, l);
    for (const x of [l, total]) { x[key] += value; x.counts[key]++; }
  };
  for (const d of deals) {
    const g = forecastGroup(d, monthStart, monthEnd);
    if (g) add(d.owner_id, g, d.value ?? 0);
  }
  return { total, byOwner: [...lines.values()] };
}

export type ForecastGroup = "won" | "commit" | "best_case" | "stretch" | "uncalled";
/** Board columns of the forecast view, in meeting order. */
export const FORECAST_GROUPS: ForecastGroup[] = ["commit", "best_case", "stretch", "uncalled", "won"];

/**
 * Where a deal sits in this month's forecast: won this month, the rep's call
 * (commit / best case / stretch), "uncalled" when it is open and expected to
 * close by the end of the month without a call, or null when it belongs to a
 * later month (or was lost, or won in another month).
 */
export function forecastGroup(d: Pick<DealRow, "stage" | "closed_at" | "forecast" | "expected_close">, monthStart: string, monthEnd: string): ForecastGroup | null {
  if (d.stage === "won") {
    const c = d.closed_at?.slice(0, 10);
    return c && c >= monthStart && c <= monthEnd ? "won" : null;
  }
  if (!isOpen(d)) return null;
  // Deals expected later belong to a later month's forecast.
  if (!d.expected_close || d.expected_close > monthEnd) return null;
  return d.forecast === "commit" || d.forecast === "best_case" || d.forecast === "stretch" ? d.forecast : "uncalled";
}

/** First and last day (yyyy-mm-dd) of the month that `today` falls in. */
export function monthBounds(today: string): { start: string; end: string } {
  const [y, m] = today.split("-").map(Number);
  return { start: `${today.slice(0, 7)}-01`, end: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
}
