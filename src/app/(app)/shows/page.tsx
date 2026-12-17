import Link from "@/components/link";
import { createClient } from "@/lib/supabase/server";
import { canWrite, getT, isManager, requireProfile } from "@/lib/session";
import { localDate, fmtDate } from "@/lib/dates";
import { Badge, Button, Card, Empty } from "@/components/ui";
import { ShowForm } from "./show-form";
import { CopyYear } from "./copy-year";
import { showTotal, usd, type ShowRow } from "@/lib/shows";
import { DownloadReport } from "@/components/download-report";
import type { Report, ReportColumn } from "@/lib/report";
import { editionLabel, editionNumber, groupSeries, ordinalYear } from "@/lib/show-series";
import { loadEditionStats, seriesLines } from "@/lib/show-stats";
import { YearOverYear } from "./year-over-year";

export const dynamic = "force-dynamic";

export default async function ShowsPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const me = await requireProfile();
  const { lang } = await getT();
  const sp = await searchParams;
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const supabase = await createClient();
  const [{ data: shows }, { data: people }] = await Promise.all([
    supabase.from("trade_shows").select("*, contacts(count)").is("deleted_at", null).order("starts_on"),
    supabase.from("profiles").select("id, full_name").eq("active", true).order("full_name"),
  ]);
  const today = localDate();
  const rows = (shows ?? []) as (ShowRow & { contacts: { count: number }[] })[];
  const upcoming = rows.filter((s) => (s.ends_on ?? s.starts_on) >= today);
  const past = rows.filter((s) => (s.ends_on ?? s.starts_on) < today).reverse();
  // This year's totals; late in the year with nothing left, show next year's plan instead.
  const thisYear = today.slice(0, 4);
  const nextYear = String(Number(thisYear) + 1);
  const upcomingThisYear = rows.some((s) => s.starts_on.startsWith(thisYear) && s.starts_on >= today);
  const year = !upcomingThisYear && rows.some((s) => s.starts_on.startsWith(nextYear)) ? nextYear : thisYear;
  const yearRows = rows.filter((s) => s.starts_on.startsWith(year));
  const spent = yearRows.reduce((a, s) => a + showTotal(s), 0);
  const leads = yearRows.reduce((a, s) => a + (s.contacts?.[0]?.count ?? 0), 0);
  const names = new Map((people ?? []).map((p) => [p.id, p.full_name]));
  // Every show by year: each year is one entry; the same show's years are compared 1st, 2nd, 3rd...
  const stats = await loadEditionStats(supabase, rows);
  const series = groupSeries(rows);
  const yoy = series.map((g) => ({ name: g.name, lines: seriesLines(g, rows, stats) }));
  const seriesNames = [...new Set(series.map((g) => g.name))].sort((a, b) => a.localeCompare(b));

  const list = (items: typeof rows) => (
    <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-white">
      {items.map((s) => {
        const n = s.contacts?.[0]?.count ?? 0;
        const live = s.starts_on <= today && (s.ends_on ?? s.starts_on) >= today;
        return (
          <li key={s.id} className="flex items-center gap-3 px-4 py-3">
            <Link href={`/shows/${s.id}`} className="min-w-0 flex-1">
              <p className="truncate font-medium">{editionLabel(s)} <Badge>{ordinalYear(editionNumber(s, rows) ?? 1, lang)}</Badge> {live && <Badge tone="green">{L("On now", "En curso")}</Badge>}</p>
              <p className="truncate text-xs text-muted">
                {fmtDate(s.starts_on, lang)}{s.ends_on && s.ends_on !== s.starts_on ? `–${fmtDate(s.ends_on, lang)}` : ""} · {[s.city, s.state].filter(Boolean).join(", ")}
                {s.attendees.length > 0 && ` · ${s.attendees.map((a) => names.get(a)?.split(" ")[0]).filter(Boolean).join(", ")}`}
              </p>
            </Link>
            <span className="tabular hidden w-20 text-right text-sm sm:block">{usd(showTotal(s))}</span>
            <span className="tabular w-16 text-right text-xs text-muted">{n} {L("leads", "leads")}</span>
            {canWrite(me) && live && (
              <Link href={`/shows/${s.id}/capture`}><Button size="sm">{L("Add leads", "Agregar lead")}</Button></Link>
            )}
          </li>
        );
      })}
    </ul>
  );

  // Download: every show with dates, place, who goes, cost and leads.
  const C = (l: string, kind?: ReportColumn["kind"]): ReportColumn => ({ label: l, kind });
  const showCols = [C(L("Show", "Feria")), C(L("Year", "Año"), "num"), C(L("Year we went", "Año de participación")), C(L("Starts", "Inicio")), C(L("Ends", "Fin")), C(L("City", "Ciudad")), C(L("State", "Estado")), C(L("Who goes", "Quién asiste")), C(L("Cost", "Costo"), "money"), C(L("Leads", "Lead"), "num"), C(L("Cost per lead", "Costo por lead"), "money")];
  const showRow = (s: (typeof rows)[number]) => {
    const n = s.contacts?.[0]?.count ?? 0;
    return [editionLabel(s), Number(s.starts_on.slice(0, 4)), ordinalYear(editionNumber(s, rows) ?? 1, lang), s.starts_on, s.ends_on ?? "", s.city ?? "", s.state ?? "", s.attendees.map((a) => names.get(a) ?? "").filter(Boolean).join(", "), showTotal(s), n, n ? Math.round(showTotal(s) / n) : null];
  };
  const sum = (items: typeof rows) => [L("Total", "Total"), null, "", "", "", "", "", "", items.reduce((a, s) => a + showTotal(s), 0), items.reduce((a, s) => a + (s.contacts?.[0]?.count ?? 0), 0), null];
  const report: Report = {
    title: L("Trade shows", "Ferias"), file: "trade-shows", filters: [],
    sheets: [
      { name: L(`Totals ${year}`, `Totales ${year}`), columns: [C(L("Measure", "Medida")), C(L("Value", "Valor"), "num")], rows: [[L("Budget ($)", "Presupuesto (S/)"), spent], [L("Leads", "Lead"), leads], [L("Cost per lead ($)", "Costo por lead (S/)"), leads ? Math.round(spent / leads) : null]] },
      { name: L("Upcoming", "Programadas"), columns: showCols, rows: upcoming.map(showRow), totals: sum(upcoming),
        charts: [{ type: "bar", values: [8], title: L("Budget per show", "Presupuesto por feria") }] },
      { name: L("Past shows", "Ferias pasadas"), columns: showCols, rows: past.map(showRow), totals: sum(past),
        charts: [{ type: "bar", values: [9], title: L("Leads per show", "Leads por feria") }, { type: "bar", values: [10], title: L("Cost per lead (lower is better)", "Costo por lead (menos es mejor)") }] },
      {
        name: L("Year over year", "Año por año"),
        columns: [C(L("Show", "Feria")), C(L("Year", "Año"), "num"), C(L("Year we went", "Año de participación")), C(L("Cost", "Costo"), "money"), C(L("Leads", "Lead"), "num"), C(L("Cost per lead", "Costo por lead"), "money"), C(L("Interested", "Interesados"), "num"), C(L("Clients", "Clientes"), "num"), C(L("Not interested", "No interesados"), "num"), C(L("Open deals", "Negocios abiertos"), "num"), C(L("Open deals $", "Negocios abiertos S/"), "money"), C(L("Deals won", "Negocios ganados"), "num"), C(L("Won $", "Ganado S/"), "money")],
        charts: [{ type: "bar", label: [0, 1], values: [3], title: L("Cost by show and year", "Costo por feria y año") }, { type: "bar", label: [0, 1], values: [4], title: L("Leads by show and year", "Leads por feria y año") },
          { type: "bar", label: [0, 1], values: [5], title: L("Cost per lead (lower is better)", "Costo por lead (menos es mejor)") }],
        rows: yoy.flatMap((g) => g.lines.map((x) => [g.name, x.year, x.no ? ordinalYear(x.no, lang) : "", x.cost, x.stats.leads, x.stats.leads ? Math.round(x.cost / x.stats.leads) : null, x.stats.interested, x.stats.clients, x.stats.notInterested, x.stats.dealsOpen, x.stats.openValue, x.stats.dealsWon, x.stats.wonValue])),
      },
    ],
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{L("Trade shows", "Ferias")}</h1>
          <p className="text-sm text-muted">{L("Plan shows, track the budget, and turn every business card into a follow-up.", "Planifica ferias y eventos, controla el presupuesto y convierte cada contacto en un seguimiento.")}</p>
        </div>
        <div className="flex items-center gap-4 text-right">
          <DownloadReport lang={lang} report={report} big />
          <div><p className="tabular text-xl font-semibold">{usd(spent)}</p><p className="text-xs text-muted">{L(`Budget ${year}`, `Presupuesto ${year}`)}</p></div>
          <div><p className="tabular text-xl font-semibold">{leads}</p><p className="text-xs text-muted">{L(`Leads ${year}`, `Leads ${year}`)}</p></div>
          <div><p className="tabular text-xl font-semibold">{leads ? usd(spent / leads) : "–"}</p><p className="text-xs text-muted">{L("Cost per lead", "Costo por lead")}</p></div>
        </div>
      </div>
      {sp.error && <p className="text-sm text-red-700">{sp.error === "missing" ? L("A show needs a name and a start date.", "Se necesitan nombre y fecha de inicio.") : sp.error}</p>}
      <section className="space-y-2">
        <h2 className="text-sm font-semibold">{L("Upcoming", "Programadas")}</h2>
        {upcoming.length ? list(upcoming) : <Empty>{L("No shows planned yet. Add the next one below.", "Ninguna feria programada. Agrega la próxima abajo.")}</Empty>}
      </section>
      {isManager(me) && (() => {
        const ty = Number(thisYear);
        const n = rows.filter((s) => s.starts_on.startsWith(thisYear)).length;
        const m = rows.filter((s) => s.starts_on.startsWith(nextYear)).length;
        return n > 0 && m < n ? <CopyYear year={ty} count={n} lang={lang === "it" ? "it" : "en"} /> : null;
      })()}
      {canWrite(me) && (
        <Card title={L("Plan a show", "Planificar una feria")}>
          <ShowForm people={people ?? []} seriesNames={seriesNames} />
        </Card>
      )}
      <YearOverYear people={people ?? []} series={yoy.map((g) => ({ name: g.name, lines: g.lines.map((x) => ({ id: x.show.id, year: x.year, no: x.no, cost: x.cost, ...x.stats, kind: x.show.kind, attendees: x.show.attendees, label: editionLabel(x.show), city: x.show.city, state: x.show.state })) }))} lang={lang === "it" ? "it" : "en"} />
      {past.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">{L("Past shows", "Ferias pasadas")}</h2>
          {list(past)}
        </section>
      )}
    </div>
  );
}
