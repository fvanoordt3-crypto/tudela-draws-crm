import { nf } from "@/lib/intl-cache";
/**
 * The pipeline report behind the Deals page Download (PDF and Excel), laid out
 * the way a weekly forecast meeting reads it: the month's number first
 * (won so far + commit, then best case and stretch), the deals behind each
 * call, then the open pipeline by stage and what was won and lost in the
 * period. Pure: built in the browser from the deals already on screen.
 */
import { FORECAST_GROUPS, forecastGroup, isOpen, monthForecast, type DealRow, type ForecastGroup, type ForecastLine } from "@/lib/deals";
import { DEAL_STAGES, DEAL_TEMPERATURES, DEAL_TYPES, FORECAST_CALLS, LOST_REASONS, label, normalizeStage } from "@/lib/picklists";
import type { Report, ReportColumn, ReportSheet } from "@/lib/report";

export type PipelineDeal = DealRow & {
  company_name: string | null;
  owner_name: string | null;
  lost_reason?: string | null;
};

export interface PipelineReportInput {
  /** Open deals plus won/lost ones in the period (what the board shows). */
  deals: PipelineDeal[];
  /** Deals won this month (may overlap `deals`; ids are de-duplicated). */
  wonThisMonth: PipelineDeal[];
  month: { start: string; end: string; name: string };
  periodLabel: string;
  ownerLabel: string;
  /** Show the Rep column and the by-rep table (managers on the whole team). */
  team: boolean;
  /** Owner id -> name, for the by-rep table. */
  names: Map<string, string>;
  /** Extra filter phrases (deal type, say). */
  filters?: string[];
  file: string;
  lang: "it" | "en";
}

const money = (n: number) => nf("es-PE", { style: "currency", currency: "PEN", maximumFractionDigits: 0 }).format(n);

export function groupLabel(g: ForecastGroup, lang: "it" | "en"): string {
  if (g === "won") return lang === "it" ? "Ganados" : "Won";
  if (g === "uncalled") return lang === "it" ? "Sin pronóstico" : "Not called yet";
  // Column headings are plural in Italian (the picklist names one deal's call).
  if (lang === "it") return g === "commit" ? "Sicure" : g === "best_case" ? "Probabili" : "Possibili";
  return label(FORECAST_CALLS, g, lang);
}

export function buildPipelineReport(i: PipelineReportInput): Report {
  const { lang, team, month } = i;
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const C = (l: string, kind?: ReportColumn["kind"]): ReportColumn => ({ label: l, kind });
  const seen = new Set(i.deals.map((d) => d.id));
  const all = [...i.deals, ...i.wonThisMonth.filter((d) => !seen.has(d.id))];
  const fc = monthForecast(all, month.start, month.end);
  const t = fc.total;
  const open = i.deals.filter(isOpen);
  const openValue = open.reduce((a, d) => a + (d.value ?? 0), 0);
  const n = (k: keyof ForecastLine["counts"]) => L(`${t.counts[k]} deal${t.counts[k] === 1 ? "" : "s"}`, `${t.counts[k]} negocios`);

  const summary = [
    { label: L(`Won in ${month.name}`, `Ganados en ${month.name}`), value: money(t.won), hint: n("won") },
    { label: L("Commit", "Seguros"), value: money(t.commit), hint: n("commit") },
    { label: L("Won + Commit", "Ganados + Seguros"), value: money(t.won + t.commit), hint: L("the number we promise", "el número que prometemos") },
    { label: L("Best case", "Probables"), value: money(t.best_case), hint: n("best_case") },
    { label: L("Stretch", "Posibles"), value: money(t.stretch), hint: n("stretch") },
    { label: L("Open pipeline", "Pipeline abierto"), value: money(openValue), hint: L(`${open.length} open deals, all months`, `${open.length} abiertos, todos los meses`) },
  ];

  const sheets: ReportSheet[] = [];
  const line = (l: ForecastLine) => [l.won, l.commit, l.won + l.commit, l.best_case, l.stretch, l.counts.uncalled];
  if (team && fc.byOwner.length) {
    sheets.push({
      name: L(`Forecast by AE, ${month.name}`, `Pronóstico por vendedor, ${month.name}`),
      note: L("Won so far this month, then each Account Executive's own call on the deals expected to close by month end.", "Ganados hasta ahora en el mes, luego el pronóstico de cada vendedor sobre los negocios que cierran antes de fin de mes."),
      columns: [C(L("AE", "Vend.")), C(L("Won", "Ganados"), "money"), C(L("Commit", "Seguros"), "money"), C(L("Won + Commit", "Ganados + Seguros"), "money"), C(L("Best case", "Probables"), "money"), C(L("Stretch", "Posibles"), "money"), C(L("Not called", "Sin pronóstico"), "num")],
      charts: [{ type: "bar", values: [1, 2, 4, 5], stacked: true, keepOrder: true, title: L("Won, Commit, Best case and Stretch by Account Executive", "Ganados, Seguros, Probables y Posibles por vendedor") }],
      rows: [...fc.byOwner].sort((a, b) => b.won + b.commit - (a.won + a.commit)).map((l) => [i.names.get(l.owner_id) ?? "—", ...line(l)]),
      totals: [L("Total", "Total"), ...line(t)],
    });
  }

  const notes: Record<ForecastGroup, string> = {
    commit: L("Will close this month: the Account Executive stakes their word on it.", "Se cierra este mes: el vendedor pone la cara por él."),
    best_case: L("Very likely this month, a few details left.", "Muy probables este mes, faltan detalles."),
    stretch: L("Could close this month, not sure yet.", "Podrían cerrarse este mes, no es seguro."),
    uncalled: L("Expected to close by month end (or overdue) and no call made yet.", "Por cerrar antes de fin de mes (o atrasados) y sin pronóstico."),
    won: L("Already won this month.", "Ya ganados este mes."),
  };
  for (const g of FORECAST_GROUPS) {
    const xs = all.filter((d) => forecastGroup(d, month.start, month.end) === g).sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
    if (!xs.length) continue;
    const won = g === "won";
    sheets.push({
      name: `${groupLabel(g, lang)} · ${month.name}`,
      note: notes[g],
      columns: [C(L("Deal", "Negocio")), C(L("Company", "Empresa")), ...(team ? [C(L("AE", "Vend."))] : []), C(won ? L("Type", "Tipo") : L("Stage", "Etapa")), C(L("Value", "Valor"), "money"), C(won ? L("Won on", "Ganado el") : L("Expected close", "Cierre esperado")), ...(won ? [] : [C(L("Next step", "Próximo paso"))])],
      rows: xs.map((d) => [d.name, d.company_name ?? "", ...(team ? [d.owner_name ?? ""] : []), won ? (d.deal_type ? label(DEAL_TYPES, d.deal_type, lang) : "") : label(DEAL_STAGES, normalizeStage(d.stage), lang), d.value,
        won ? d.closed_at?.slice(0, 10) ?? "" : d.expected_close ?? "", ...(won ? [] : [[d.next_step_at?.slice(0, 10), d.next_step].filter(Boolean).join(" · ")])]),
      totals: [L("Total", "Total"), "", ...(team ? [""] : []), "", xs.reduce((a, d) => a + (d.value ?? 0), 0)],
    });
  }

  const stages = DEAL_STAGES.filter((s) => s.open).map((s) => {
    const xs = open.filter((d) => normalizeStage(d.stage) === s.value);
    return [s[lang], xs.length, xs.reduce((a, d) => a + (d.value ?? 0), 0)];
  });
  sheets.push({
    name: L("Open pipeline by stage", "Pipeline abierto por etapa"),
    note: L("Every open deal, whatever month it is expected to close.", "Todos los negocios abiertos, cualquier mes de cierre."),
    columns: [C(L("Stage", "Etapa")), C(L("Deals", "Negocios"), "num"), C(L("Value", "Valor"), "money")],
    charts: [{ type: "bar", values: [2], keepOrder: true, title: L("Open value by stage", "Valor abierto por etapa") }],
    rows: stages,
    totals: [L("Total", "Total"), open.length, openValue],
  });
  sheets.push({
    name: L("All open deals", "Todos los negocios abiertos"),
    columns: [C(L("Deal", "Negocio")), C(L("Company", "Empresa")), ...(team ? [C(L("AE", "Vend."))] : []), C(L("Stage", "Etapa")), C(L("Deal temperature", "Temperatura del negocio")), C(L("Value", "Valor"), "money"), C(L("Expected close", "Cierre esperado")), C(L("Forecast", "Pronóstico")), C(L("Next step", "Próximo paso"))],
    rows: [...open].sort((a, b) => (a.expected_close ?? "9999").localeCompare(b.expected_close ?? "9999")).map((d) => [d.name, d.company_name ?? "", ...(team ? [d.owner_name ?? ""] : []), label(DEAL_STAGES, normalizeStage(d.stage), lang), d.temperature ? label(DEAL_TEMPERATURES, d.temperature, lang) : "", d.value, d.expected_close ?? "",
      d.forecast ? label(FORECAST_CALLS, d.forecast, lang) : "", [d.next_step_at?.slice(0, 10), d.next_step].filter(Boolean).join(" · ")]),
    totals: [L("Total", "Total"), "", ...(team ? [""] : []), "", "", openValue],
  });
  const closed = i.deals.filter((d) => d.stage === "won" || d.stage === "lost").sort((a, b) => (b.closed_at ?? "").localeCompare(a.closed_at ?? ""));
  if (closed.length) {
    sheets.push({
      name: L(`Won and lost, ${i.periodLabel}`, `Ganados y perdidos, ${i.periodLabel}`),
      columns: [C(L("Deal", "Negocio")), C(L("Company", "Empresa")), ...(team ? [C(L("AE", "Vend."))] : []), C(L("Result", "Resultado")), C(L("Value", "Valor"), "money"), C(L("Closed", "Cerrado")), C(L("Lost reason", "Motivo de pérdida"))],
      rows: closed.map((d) => [d.name, d.company_name ?? "", ...(team ? [d.owner_name ?? ""] : []), label(DEAL_STAGES, normalizeStage(d.stage), lang), d.value, d.closed_at?.slice(0, 10) ?? "", d.lost_reason ? label(LOST_REASONS, d.lost_reason, lang) : ""]),
    });
  }

  return {
    title: `${L("Pipeline and forecast", "Pipeline y pronóstico")} · ${i.ownerLabel}`,
    file: i.file,
    filters: [`${L("AE", "Vend.")}: ${i.ownerLabel}`, ...(i.filters ?? []), `${L("Forecast month", "Mes del pronóstico")}: ${month.name}`, `${L("Won and lost in", "Ganados y perdidos en")}: ${i.periodLabel}`],
    summary,
    sheets,
  };
}
