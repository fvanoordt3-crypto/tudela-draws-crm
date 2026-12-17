/**
 * What a client buys, in total (joe, 15 Dec 2026): cases, pounds and dollars per item, per month/year,
 * from the full invoice history. The adding up happens in the database (account_sales / sales_ranking,
 * migration 20261226000000_sales_summary.sql); this file only picks the dates, tidies the numbers and
 * builds the downloadable reports. No browser-only code, so pages and tests can use it.
 */
import { parsePeriod, monthName } from "@/lib/period";
import { addDays, localDate } from "@/lib/dates";
import { nf } from "@/lib/intl-cache";
import type { Report, ReportSheet } from "@/lib/report";

type Lang = "it" | "en";
const T = (lang: Lang, en: string, it: string) => (lang === "it" ? it : en);

/** First year with invoices in the CRM (the sales file starts January 2024). */
export const SALES_FIRST_YEAR = 2024;

export interface SalesRange {
  key: string;
  kind: "week" | "month" | "year" | "all";
  from: string; to: string;
  prevFrom: string | null; prevTo: string | null;
  /** time line step */
  bucket: "day" | "week" | "month";
  year: number; month: number | null;
}

/**
 * "week" (this calendar week), "2026-11" (a month), "2026" (a year) or "all". A month or year still running is
 * compared with the same days the year before for a year, the month before for a month (same rule as the dashboard).
 */
export function salesRange(raw: string | undefined | null, today = localDate()): SalesRange {
  const thisYear = Number(today.slice(0, 4));
  if (raw === "all") return { key: "all", kind: "all", from: `${SALES_FIRST_YEAR - 10}-01-01`, to: today, prevFrom: null, prevTo: null, bucket: "month", year: thisYear, month: null };
  const key = raw === "week" || /^\d{4}(-\d{2})?$/.test(raw ?? "") ? (raw as string) : String(thisYear);
  const p = parsePeriod(key, String(thisYear), today);
  const kind = p.kind === "days" ? "year" : p.kind;
  return {
    key: p.key, kind, from: p.from, to: p.to, prevFrom: p.prevFrom, prevTo: p.prevTo,
    bucket: kind === "week" ? "day" : kind === "month" ? "week" : "month",
    year: p.year, month: p.month,
  };
}

export function rangeLabel(r: SalesRange, lang: Lang): { label: string; prev: string | null } {
  if (r.kind === "all") return { label: T(lang, "All years", "Todos los años"), prev: null };
  if (r.kind === "week") return { label: T(lang, "This week", "Esta semana"), prev: T(lang, "last week", "semana pasada") };
  if (r.kind === "month") {
    const m = r.month as number;
    const py = m === 1 ? r.year - 1 : r.year, pm = m === 1 ? 12 : m - 1;
    return { label: `${monthName(m, lang)} ${r.year}`, prev: `${monthName(pm, lang)} ${py}` };
  }
  const running = r.to < `${r.year}-12-31`;
  return { label: running ? T(lang, `${r.year} so far`, `${r.year} hasta ahora`) : String(r.year), prev: running ? T(lang, `same days of ${r.year - 1}`, `mismos días de ${r.year - 1}`) : String(r.year - 1) };
}

export interface Totals { invoices: number; credits?: number; amount: number | null; cases: number; lbs: number; first_date?: string | null; last_date?: string | null }
export interface SalesItem { sku: string | null; description: string; product_id: string | null; cases: number; lbs: number; amount: number | null; invoices: number; last_date: string | null; prev_cases: number; prev_lbs: number; prev_amount: number | null }
export interface SalesPoint { d: string; invoices: number; amount: number | null; cases: number; lbs: number }
export interface SalesYear { year: number; invoices: number; amount: number | null; cases: number; lbs: number; items: number }
export interface AccountSales {
  money: boolean;
  totals: Totals; prev: Totals; all: Totals;
  items: SalesItem[]; line: SalesPoint[]; years: SalesYear[];
  last: { date: string; reference: string | null; total: number | null } | null;
}

const num = (v: unknown) => (v == null || v === "" ? 0 : Number(v) || 0);
const numOrNull = (v: unknown) => (v == null ? null : Number(v) || 0);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const totals = (t: any): Totals => ({ invoices: num(t?.invoices), credits: num(t?.credits), amount: numOrNull(t?.amount), cases: num(t?.cases), lbs: num(t?.lbs), first_date: t?.first_date ?? null, last_date: t?.last_date ?? null });

/** The database answer, with every number a number (Postgres sends numerics as text in places). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function readAccountSales(raw: any): AccountSales {
  return {
    money: raw?.money !== false,
    totals: totals(raw?.totals), prev: totals(raw?.prev), all: totals(raw?.all),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    items: ((raw?.items ?? []) as any[]).map((i) => ({
      sku: i.sku ?? null, description: String(i.description ?? i.sku ?? "—"), product_id: i.product_id ?? null,
      cases: num(i.cases), lbs: num(i.lbs), amount: numOrNull(i.amount), invoices: num(i.invoices), last_date: i.last_date ?? null,
      prev_cases: num(i.prev_cases), prev_lbs: num(i.prev_lbs), prev_amount: numOrNull(i.prev_amount),
    })),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    line: ((raw?.line ?? []) as any[]).map((p) => ({ d: String(p.d), invoices: num(p.invoices), amount: numOrNull(p.amount), cases: num(p.cases), lbs: num(p.lbs) })),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    years: ((raw?.years ?? []) as any[]).map((y) => ({ year: num(y.year), invoices: num(y.invoices), amount: numOrNull(y.amount), cases: num(y.cases), lbs: num(y.lbs), items: num(y.items) })),
    last: raw?.last?.date ? { date: raw.last.date, reference: raw.last.reference ?? null, total: numOrNull(raw.last.total) } : null,
  };
}

export interface RankedClient { company_id: string; name: string; province: string | null; channel: string | null; assigned_to: string | null; owner_id: string | null; invoices: number; amount: number; cases: number; lbs: number; items: number; last_date: string | null; prev_amount: number }
export interface RankedItem { sku: string | null; description: string; amount: number; cases: number; lbs: number; clients: number; prev_amount: number }
export interface SalesRanking {
  totals: { amount: number; cases: number; lbs: number; invoices: number; clients: number };
  prev: { amount: number; cases: number; lbs: number; clients: number };
  clients: RankedClient[]; lost: { company_id: string; name: string; prev_amount: number }[]; items: RankedItem[]; months: SalesPoint[];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function readRanking(raw: any): SalesRanking {
  const t = raw?.totals ?? {}, p = raw?.prev ?? {};
  return {
    totals: { amount: num(t.amount), cases: num(t.cases), lbs: num(t.lbs), invoices: num(t.invoices), clients: num(t.clients) },
    prev: { amount: num(p.amount), cases: num(p.cases), lbs: num(p.lbs), clients: num(p.clients) },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    clients: ((raw?.clients ?? []) as any[]).map((c) => ({
      company_id: c.company_id, name: String(c.name ?? "—"), province: c.province ?? null, channel: c.channel ?? null, assigned_to: c.assigned_to ?? null, owner_id: c.owner_id ?? null,
      invoices: num(c.invoices), amount: num(c.amount), cases: num(c.cases), lbs: num(c.lbs), items: num(c.items), last_date: c.last_date ?? null, prev_amount: num(c.prev_amount),
    })),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    lost: ((raw?.lost ?? []) as any[]).map((c) => ({ company_id: c.company_id, name: String(c.name ?? "—"), prev_amount: num(c.prev_amount) })),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    items: ((raw?.items ?? []) as any[]).map((i) => ({ sku: i.sku ?? null, description: String(i.description ?? i.sku ?? "—"), amount: num(i.amount), cases: num(i.cases), lbs: num(i.lbs), clients: num(i.clients), prev_amount: num(i.prev_amount) })),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    months: ((raw?.months ?? []) as any[]).map((m) => ({ d: String(m.d), invoices: num(m.invoices), amount: numOrNull(m.amount), cases: num(m.cases), lbs: num(m.lbs) })),
  };
}

/* ---------- formatting ---------- */

export const usd0 = (n: number | null | undefined) => (n == null ? "—" : nf("es-PE", { style: "currency", currency: "PEN", maximumFractionDigits: 0 }).format(n));
export const int0 = (n: number | null | undefined) => (n == null ? "—" : nf("en-US", { maximumFractionDigits: 0 }).format(n));
/** "$9.9M", "$412K", "$950": for tiles and chart labels. */
export function usdShort(n: number | null | undefined): string {
  if (n == null) return "—";
  const a = Math.abs(n), s = n < 0 ? "-" : "";
  if (a >= 1e6) return `${s}S/${(a / 1e6).toFixed(a >= 1e7 ? 1 : 2).replace(/\.?0+$/, "")}M`;
  if (a >= 1e4) return `${s}S/${Math.round(a / 1e3)}K`;
  return usd0(n);
}

/** Change against the period before, as a whole percent. null when there is nothing to compare with. */
export function change(cur: number | null | undefined, prev: number | null | undefined): number | null {
  if (cur == null || prev == null || prev <= 0) return null;
  return Math.round(((cur - prev) / prev) * 100);
}

/** Label for one point on the time line. */
export function pointLabel(d: string, bucket: SalesRange["bucket"], lang: Lang): string {
  const m = Number(d.slice(5, 7)), day = Number(d.slice(8, 10));
  if (bucket === "month") return `${monthName(m, lang, true)} ${d.slice(2, 4)}`;
  return lang === "it" ? `${day} ${monthName(m, lang, true)}` : `${monthName(m, lang, true)} ${day}`;
}

/** Every step of the period, with zeros where nothing was invoiced, so the chart shows quiet months. */
export function fillLine(line: SalesPoint[], r: SalesRange): SalesPoint[] {
  if (!line.length) return [];
  const by = new Map(line.map((p) => [p.d.slice(0, 10), p]));
  const start = r.kind === "all" ? line[0].d.slice(0, 10) : r.from;
  const out: SalesPoint[] = [];
  const zero = (d: string): SalesPoint => ({ d, invoices: 0, amount: line[0].amount == null ? null : 0, cases: 0, lbs: 0 });
  if (r.bucket === "month") {
    let y = Number(start.slice(0, 4)), m = Number(start.slice(5, 7));
    const endKey = r.to.slice(0, 7);
    for (let i = 0; i < 240; i++) {
      const d = `${y}-${String(m).padStart(2, "0")}-01`;
      if (d.slice(0, 7) > endKey) break;
      out.push(by.get(d) ?? zero(d));
      m++; if (m > 12) { m = 1; y++; }
    }
    return out;
  }
  // day or week (weeks start Monday, like Postgres date_trunc('week'))
  let d = start;
  if (r.bucket === "week") { const wd = (new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7; d = addDays(d, -wd); }
  const step = r.bucket === "week" ? 7 : 1;
  for (let i = 0; i < 400 && d <= r.to; i++, d = addDays(d, step)) out.push(by.get(d) ?? zero(d));
  return out;
}

/* ---------- downloadable reports (same designed PDF/Excel as the dashboard) ---------- */

export function accountSalesReport(account: string, s: AccountSales, r: SalesRange, lang: Lang): Report {
  const { label, prev } = rangeLabel(r, lang);
  const money = s.money;
  const pctCell = (c: number | null) => (c == null ? "" : c / 100);
  const summary: Report["summary"] = [
    ...(money ? [{ label: T(lang, "Sales", "Ventas"), value: usd0(s.totals.amount), hint: prev ? `${T(lang, "vs", "vs")} ${prev}: ${usd0(s.prev.amount)}` : undefined }] : []),
    { label: T(lang, "Cases", "Unidades"), value: int0(s.totals.cases), hint: prev ? `${prev}: ${int0(s.prev.cases)}` : undefined },
    { label: T(lang, "Pounds", "Kilos"), value: `${int0(s.totals.lbs)} lb`, hint: prev ? `${prev}: ${int0(s.prev.lbs)} lb` : undefined },
    { label: T(lang, "Invoices", "Facturas"), value: int0(s.totals.invoices), hint: s.totals.last_date ? `${T(lang, "last", "última")} ${s.totals.last_date}` : undefined },
  ];
  const itemCols: ReportSheet["columns"] = [
    { label: T(lang, "Item code", "Código"), width: 10 },
    { label: T(lang, "Item", "Artículo"), width: 40 },
    { label: T(lang, "Cases", "Unidades"), kind: "num" },
    { label: "lb", kind: "num" },
    ...(money ? [{ label: T(lang, "Sales $", "Ventas S/"), kind: "money" as const }] : []),
    ...(prev ? [{ label: T(lang, `Cases ${prev}`, `Unidades ${prev}`), kind: "num" as const }, { label: T(lang, "Change", "Variación"), kind: "pct" as const }] : []),
    { label: T(lang, "Invoices", "Facturas"), kind: "num" },
    { label: T(lang, "Last invoiced", "Última factura") },
  ];
  const itemRows = s.items.map((i) => [
    i.sku ?? "", i.description, Math.round(i.cases), Math.round(i.lbs),
    ...(money ? [i.amount == null ? null : Math.round(i.amount)] : []),
    ...(prev ? [Math.round(i.prev_cases), pctCell(change(i.cases || i.lbs, i.cases ? i.prev_cases : i.prev_lbs))] : []),
    i.invoices, i.last_date ?? "",
  ]);
  const vCol = money ? 4 : 2;
  const line = fillLine(s.line, r);
  const lineCols: ReportSheet["columns"] = [
    { label: r.bucket === "month" ? T(lang, "Month", "Mes") : r.bucket === "week" ? T(lang, "Week of", "Semana del") : T(lang, "Day", "Día") },
    { label: T(lang, "Invoices", "Facturas"), kind: "num" }, { label: T(lang, "Cases", "Unidades"), kind: "num" }, { label: "lb", kind: "num" },
    ...(money ? [{ label: T(lang, "Sales $", "Ventas S/"), kind: "money" as const }] : []),
  ];
  const yearCols: ReportSheet["columns"] = [
    { label: T(lang, "Year", "Año") }, { label: T(lang, "Invoices", "Facturas"), kind: "num" }, { label: T(lang, "Items", "Artículos"), kind: "num" },
    { label: T(lang, "Cases", "Unidades"), kind: "num" }, { label: "lb", kind: "num" },
    ...(money ? [{ label: T(lang, "Sales $", "Ventas S/"), kind: "money" as const }] : []),
  ];
  return {
    title: `${account}: ${T(lang, "what they buy", "qué compra")}`,
    file: `sales-${account.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "account"}`,
    filters: [label, ...(prev ? [`${T(lang, "compared with", "comparado con")} ${prev}`] : []), T(lang, "From invoices (credits subtracted)", "De facturas (notas de crédito restadas)")],
    summary,
    sheets: [
      { name: T(lang, "Items", "Artículos"), columns: itemCols, rows: itemRows,
        totals: [T(lang, "Total", "Total"), "", Math.round(s.totals.cases), Math.round(s.totals.lbs), ...(money ? [Math.round(s.totals.amount ?? 0)] : []), ...(prev ? [Math.round(s.prev.cases), pctCell(change(s.totals.cases, s.prev.cases))] : []), s.totals.invoices, s.totals.last_date ?? ""],
        note: T(lang, `Every item invoiced in ${label}, biggest first.`, `Cada artículo facturado en ${label}, del más grande.`),
        charts: [{ type: "bar", label: 1, values: [vCol], title: money ? T(lang, "Sales $ by item", "Ventas S/ por artículo") : T(lang, "Cases by item", "Unidades por artículo"), top: 10 }] },
      { name: T(lang, "Over time", "Tendencia"), columns: lineCols,
        rows: line.map((p) => [pointLabel(p.d, r.bucket, lang), p.invoices, Math.round(p.cases), Math.round(p.lbs), ...(money ? [p.amount == null ? null : Math.round(p.amount)] : [])]),
        charts: [{ type: "column", values: [money ? 4 : 2], keepOrder: true, title: money ? T(lang, "Sales $", "Ventas S/") : T(lang, "Cases", "Unidades") }, { type: "line", values: [3], keepOrder: true, title: T(lang, "Pounds", "Kilos") }] },
      { name: T(lang, "By year", "Por año"), columns: yearCols,
        rows: s.years.map((y) => [String(y.year), y.invoices, y.items, Math.round(y.cases), Math.round(y.lbs), ...(money ? [y.amount == null ? null : Math.round(y.amount)] : [])]),
        totals: [T(lang, "All years", "Todos los años"), s.all.invoices, "", Math.round(s.all.cases), Math.round(s.all.lbs), ...(money ? [Math.round(s.all.amount ?? 0)] : [])],
        note: T(lang, "Full invoice history in the CRM (from January 2024). The current year is to date.", "Historial completo de facturas en el CRM. El año en curso es hasta hoy."),
        charts: [{ type: "column", values: [money ? 5 : 3], keepOrder: true, title: money ? T(lang, "Sales $ per year", "Ventas S/ por año") : T(lang, "Cases per year", "Unidades por año") }] },
    ],
  };
}

export function rankingReport(s: SalesRanking, r: SalesRange, lang: Lang, repName: (c: RankedClient) => string, filters: string[] = []): Report {
  const { label, prev } = rangeLabel(r, lang);
  const pct = (a: number, b: number) => { const c = change(a, b); return c == null ? "" : c / 100; };
  return {
    title: T(lang, "Client sales", "Ventas por cliente"),
    file: "client-sales",
    filters: [label, ...(prev ? [`${T(lang, "compared with", "comparado con")} ${prev}`] : []), ...filters],
    summary: [
      { label: T(lang, "Sales", "Ventas"), value: usd0(s.totals.amount), hint: prev ? `${prev}: ${usd0(s.prev.amount)}` : undefined },
      { label: T(lang, "Clients buying", "Clientes que compran"), value: int0(s.totals.clients), hint: prev ? `${prev}: ${int0(s.prev.clients)}` : undefined },
      { label: T(lang, "Cases", "Unidades"), value: int0(s.totals.cases) },
      { label: T(lang, "Pounds", "Kilos"), value: `${int0(s.totals.lbs)} lb` },
    ],
    sheets: [
      { name: T(lang, "Clients", "Clientes"),
        columns: [{ label: "#", kind: "num" }, { label: T(lang, "Client", "Cliente"), width: 32 }, { label: T(lang, "State", "Departamento") }, { label: T(lang, "AE", "Vend.") },
          { label: T(lang, "Sales $", "Ventas S/"), kind: "money" }, { label: T(lang, "Share", "Participación"), kind: "pct" }, ...(prev ? [{ label: `$ ${prev}`, kind: "money" as const }, { label: T(lang, "Change", "Variación"), kind: "pct" as const }] : []),
          { label: T(lang, "Cases", "Unidades"), kind: "num" }, { label: "lb", kind: "num" }, { label: T(lang, "Items", "Artículos"), kind: "num" }, { label: T(lang, "Invoices", "Facturas"), kind: "num" }, { label: T(lang, "Last invoiced", "Última factura") }],
        rows: s.clients.map((c, i) => [i + 1, c.name, c.province ?? "", repName(c), Math.round(c.amount), s.totals.amount ? c.amount / s.totals.amount : "",
          ...(prev ? [Math.round(c.prev_amount), pct(c.amount, c.prev_amount)] : []), Math.round(c.cases), Math.round(c.lbs), c.items, c.invoices, c.last_date ?? ""]),
        totals: [ "", T(lang, "Total", "Total"), "", "", Math.round(s.totals.amount), 1, ...(prev ? [Math.round(s.prev.amount), pct(s.totals.amount, s.prev.amount)] : []), Math.round(s.totals.cases), Math.round(s.totals.lbs), "", s.totals.invoices, ""],
        charts: [{ type: "bar", label: 1, values: [4], title: T(lang, "Top clients by sales $", "Clientes principales por ventas S/"), top: 12 }] },
      { name: T(lang, "Items", "Artículos"),
        columns: [{ label: T(lang, "Item code", "Código") }, { label: T(lang, "Item", "Artículo"), width: 40 }, { label: T(lang, "Sales $", "Ventas S/"), kind: "money" }, ...(prev ? [{ label: `$ ${prev}`, kind: "money" as const }, { label: T(lang, "Change", "Variación"), kind: "pct" as const }] : []),
          { label: T(lang, "Cases", "Unidades"), kind: "num" }, { label: "lb", kind: "num" }, { label: T(lang, "Clients", "Clientes"), kind: "num" }],
        rows: s.items.map((i) => [i.sku ?? "", i.description, Math.round(i.amount), ...(prev ? [Math.round(i.prev_amount), pct(i.amount, i.prev_amount)] : []), Math.round(i.cases), Math.round(i.lbs), i.clients]),
        charts: [{ type: "bar", label: 1, values: [2], title: T(lang, "Top items by sales $", "Artículos principales por ventas S/"), top: 12 }] },
      { name: T(lang, "By month", "Por mes"),
        columns: [{ label: T(lang, "Month", "Mes") }, { label: T(lang, "Invoices", "Facturas"), kind: "num" }, { label: T(lang, "Cases", "Unidades"), kind: "num" }, { label: "lb", kind: "num" }, { label: T(lang, "Sales $", "Ventas S/"), kind: "money" }],
        rows: s.months.map((m) => [pointLabel(m.d, "month", lang), m.invoices, Math.round(m.cases), Math.round(m.lbs), Math.round(m.amount ?? 0)]),
        charts: [{ type: "column", values: [4], keepOrder: true, title: T(lang, "Sales $ by month", "Ventas S/ por mes") }] },
      ...(s.lost.length ? [{ name: T(lang, "Stopped buying", "Dejaron de comprar"),
        columns: [{ label: T(lang, "Client", "Cliente"), width: 32 }, { label: `$ ${prev ?? ""}`.trim(), kind: "money" as const }],
        rows: s.lost.map((c) => [c.name, Math.round(c.prev_amount)]),
        note: T(lang, `Bought in ${prev}, nothing invoiced in ${label}.`, `Compraron en ${prev}, nada facturado en ${label}.`), charts: false as const }] : []),
    ],
  };
}
