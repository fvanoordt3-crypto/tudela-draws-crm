"use client";

import { useMemo, useState } from "react";
import Link from "@/components/link";
import { ordinalYear } from "@/lib/show-series";
import { usd } from "@/lib/shows";
import { Input, Select } from "@/components/ui";
import { ClearFilters } from "@/components/clear-filters";
import { DownloadReport } from "@/components/download-report";
import type { Report, ReportColumn } from "@/lib/report";
import { filterShowSeries, isShowFiltered, NO_SHOW_FILTER, type ShowFilter } from "@/lib/show-filter";

export interface YoyLine {
  id: string; year: number | null; no: number | null; cost: number; leads: number; interested: number; clients: number; notInterested?: number; dealsOpen: number; openValue: number; dealsWon: number; wonValue: number;
  /** for the filters on the Shows page */
  kind?: string; attendees?: string[]; label?: string; city?: string | null; state?: string | null;
}
export interface YoySeries { name: string; lines: YoyLine[] }

/**
 * Every show by year (joe, 11 Dec 2026): for each show, one line per year we went, oldest first,
 * so the 1st, 2nd, 3rd year can be compared. On a show's own page only that show is listed and
 * the year being viewed is highlighted.
 */
export function YearOverYear({ series: all, lang, currentId, title, people }: { series: YoySeries[]; lang: "en" | "it"; currentId?: string; title?: string; people?: { id: string; full_name: string }[] }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  // Filters only on the Shows page (joe, 14 Dec 2026); a show's own page lists just that show.
  const withFilters = !currentId;
  const [f, setF] = useState<ShowFilter>(NO_SHOW_FILTER);
  const on = withFilters && isShowFiltered(f);
  const series = useMemo(() => (on ? filterShowSeries(all, f) : all), [all, f, on]);
  // Up/down arrows always compare with the year before, even when a filter hides it.
  const before = useMemo(() => {
    const m = new Map<string, YoyLine>();
    for (const g of all) g.lines.forEach((x, i) => { if (i > 0) m.set(x.id, g.lines[i - 1]); });
    return m;
  }, [all]);
  if (!all.length) return null;
  const many = all.some((g) => g.lines.length > 1);
  const years = [...new Set(all.flatMap((g) => g.lines.map((x) => x.year)).filter((y): y is number => !!y))].sort((a, b) => b - a);
  const going = new Set(all.flatMap((g) => g.lines.flatMap((x) => x.attendees ?? [])));
  const reps = (people ?? []).filter((p) => going.has(p.id));
  const kinds: [string, string][] = [["national", L("National", "Nacional")], ["regional", L("Regional", "Regional")], ["distributor", L("Distributor show", "Feria B2B / mayoristas")]];
  const name = (id: string) => people?.find((p) => p.id === id)?.full_name ?? "";
  const put = (k: keyof ShowFilter, v: string) => setF((o) => ({ ...o, [k]: v }));

  // Download follows the filters: what is on screen is what goes in the file.
  const make = (): Report => {
    const C = (l: string, kind?: ReportColumn["kind"]): ReportColumn => ({ label: l, kind });
    const said = [
      f.q.trim() && `${L("Search", "Buscar")}: ${f.q.trim()}`,
      f.year && `${L("Year", "Año")}: ${f.year}`,
      f.kind && `${L("Type", "Tipo")}: ${kinds.find(([k]) => k === f.kind)?.[1] ?? f.kind}`,
      f.rep && `${L("Who is going", "Quién asiste")}: ${name(f.rep)}`,
      f.leads && (f.leads === "yes" ? L("With leads", "Con leads") : L("No leads yet", "Aún sin leads")),
    ].filter(Boolean) as string[];
    const lines = series.flatMap((g) => g.lines.map((x) => ({ g, x })));
    const tot = (k: "cost" | "leads" | "interested" | "clients" | "dealsOpen" | "openValue" | "dealsWon" | "wonValue") => lines.reduce((a, { x }) => a + (x[k] ?? 0), 0);
    return {
      title: L("Every show by year", "Cada feria año por año"), file: "shows-by-year", filters: said,
      summary: [
        { label: L("Shows", "Ferias"), value: String(lines.length) },
        { label: L("Cost", "Costo"), value: usd(tot("cost")) },
        { label: L("Leads", "Lead"), value: String(tot("leads")) },
        { label: L("Cost per lead", "Costo por lead"), value: tot("leads") ? usd(tot("cost") / tot("leads")) : "–" },
      ],
      sheets: [{
        name: L("Every show by year", "Cada feria año por año"),
        columns: [C(L("Show", "Feria")), C(L("Year", "Año"), "num"), C(L("Year we went", "Año de participación")), C(L("Type", "Tipo")), C(L("Place", "Lugar")), C(L("Who is going", "Quién asiste")), C(L("Cost", "Costo"), "money"), C(L("Leads", "Lead"), "num"), C(L("Cost per lead", "Costo por lead"), "money"), C(L("Interested", "Interesados"), "num"), C(L("Clients", "Clientes"), "num"), C(L("Open deals", "Negocios abiertos"), "num"), C(L("Open deals $", "Negocios abiertos S/"), "money"), C(L("Deals won", "Negocios ganados"), "num"), C(L("Won $", "Ganado S/"), "money")],
        rows: lines.map(({ g, x }) => [g.name, x.year, x.no ? ordinalYear(x.no, lang) : "", kinds.find(([k]) => k === x.kind)?.[1] ?? "", [x.city, x.state].filter(Boolean).join(", "), (x.attendees ?? []).map(name).filter(Boolean).join(", "), x.cost, x.leads, x.leads ? Math.round(x.cost / x.leads) : null, x.interested, x.clients, x.dealsOpen, x.openValue, x.dealsWon, x.wonValue]),
        totals: [L("Total", "Total"), null, "", "", "", "", tot("cost"), tot("leads"), tot("leads") ? Math.round(tot("cost") / tot("leads")) : null, tot("interested"), tot("clients"), tot("dealsOpen"), tot("openValue"), tot("dealsWon"), tot("wonValue")],
      }],
    };
  };
  const filterBar = withFilters && (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <Input type="search" value={f.q} onChange={(e) => put("q", e.target.value)} placeholder={L("Search show, city, state", "Buscar feria, ciudad, departamento")} aria-label={L("Search shows", "Buscar ferias")} className="w-full sm:w-56" />
      <Select value={f.year} onChange={(e) => put("year", e.target.value)} aria-label={L("Year", "Año")} className="min-w-0 flex-1 sm:w-auto sm:flex-none">
        <option value="">{L("Any year", "Todos los años")}</option>
        {years.map((y) => <option key={y} value={y}>{y}</option>)}
      </Select>
      <Select value={f.kind} onChange={(e) => put("kind", e.target.value)} aria-label={L("Type", "Tipo")} className="min-w-0 flex-1 sm:w-auto sm:flex-none">
        <option value="">{L("Any type", "Todos los tipos")}</option>
        {kinds.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
      </Select>
      {reps.length > 0 && (
        <Select value={f.rep} onChange={(e) => put("rep", e.target.value)} aria-label={L("Who is going", "Quién asiste")} className="min-w-0 flex-1 sm:w-auto sm:flex-none">
          <option value="">{L("Anyone going", "Cualquier asistente")}</option>
          {reps.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
        </Select>
      )}
      <Select value={f.leads} onChange={(e) => put("leads", e.target.value)} aria-label={L("Leads", "Lead")} className="min-w-0 flex-1 sm:w-auto sm:flex-none">
        <option value="">{L("With or without leads", "Con o sin leads")}</option>
        <option value="yes">{L("With leads", "Con leads")}</option>
        <option value="no">{L("No leads yet", "Aún sin leads")}</option>
      </Select>
      {on && <ClearFilters lang={lang} onClick={() => setF(NO_SHOW_FILTER)} />}
      <span className="ml-auto"><DownloadReport lang={lang} make={make} /></span>
    </div>
  );
  const change = (now: number, before: number | undefined) => {
    if (before === undefined || (!now && !before)) return null;
    const d = now - before;
    return d ? <span className={`ml-1 text-[11px] ${d > 0 ? "text-emerald-700" : "text-red-700"}`}>{d > 0 ? "▲" : "▼"}{Math.abs(d)}</span> : null;
  };
  const table = (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-sm">
        <thead>
          <tr className="border-b border-line text-left text-xs text-muted">
            {!currentId && <th className="py-2 font-medium">{L("Show", "Feria")}</th>}
            <th className="py-2 font-medium">{L("Year", "Año")}</th>
            <th className="py-2 text-right font-medium">{L("Cost", "Costo")}</th>
            <th className="py-2 text-right font-medium">{L("Leads", "Lead")}</th>
            <th className="py-2 text-right font-medium">{L("Cost per lead", "Costo por lead")}</th>
            <th className="py-2 text-right font-medium">{L("Interested", "Interesados")}</th>
            <th className="py-2 text-right font-medium">{L("Clients", "Clientes")}</th>
            <th className="py-2 text-right font-medium">{L("Open deals", "Negocios abiertos")}</th>
            <th className="py-2 text-right font-medium">{L("Won", "Ganados")}</th>
          </tr>
        </thead>
        <tbody>
          {series.map((g) => g.lines.map((x, i) => {
            const prev = before.get(x.id);
            return (
              <tr key={x.id} className={`border-b border-line last:border-0 ${x.id === currentId ? "bg-brand-50" : ""} ${i === 0 && !currentId ? "border-t border-line" : ""}`}>
                {!currentId && <td className="py-2 pr-2 align-top font-medium">{i === 0 ? g.name : ""}</td>}
                <td className="py-2 pr-2 whitespace-nowrap">
                  <Link href={`/shows/${x.id}`} className="font-medium text-brand-700 hover:underline">{x.year ?? "–"}</Link>
                  {x.no && <span className="ml-1.5 text-xs text-muted">{ordinalYear(x.no, lang)}</span>}
                </td>
                <td className="tabular py-2 text-right">{usd(x.cost)}</td>
                <td className="tabular py-2 text-right">{x.leads}{change(x.leads, prev?.leads)}</td>
                <td className="tabular py-2 text-right">{x.leads ? usd(x.cost / x.leads) : "–"}</td>
                <td className="tabular py-2 text-right">{x.interested}</td>
                <td className="tabular py-2 text-right">{x.clients}{change(x.clients, prev?.clients)}</td>
                <td className="tabular py-2 text-right">{x.dealsOpen}{x.openValue ? <span className="text-xs text-muted"> · {usd(x.openValue)}</span> : null}</td>
                <td className="tabular py-2 text-right">{x.dealsWon}{x.wonValue ? <span className="text-xs text-muted"> · {usd(x.wonValue)}</span> : null}</td>
              </tr>
            );
          }))}
        </tbody>
      </table>
    </div>
  );
  const note = <p className="mt-2 text-xs text-muted">{L("Each year of a show is its own entry, with its own dates, budget and leads. 1st year = the first year of that show in the CRM. Leads = contacts met there; deals count when their contact was met at that year's show.", "Cada año de una feria es una entrada propia, con fechas, presupuesto y leads propios. 1er año = el primer año de esa feria en el CRM. Leads = contactos conocidos ahí; los negocios cuentan cuando su contacto se conoció en la feria de ese año.")}</p>;
  return (
    <details id="by-year" open={!!currentId || many} className="rounded-2xl border border-line bg-white p-4">
      <summary className="cursor-pointer text-sm font-semibold">{title ?? L("Every show by year", "Cada feria año por año")}</summary>
      <div className="mt-3">{filterBar}{series.length ? table : <p className="py-4 text-center text-sm text-muted">{L("No show matches these filters.", "Ninguna feria coincide con los filtros.")}</p>}{note}</div>
    </details>
  );
}
