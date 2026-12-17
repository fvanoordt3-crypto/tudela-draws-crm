import { dtf } from "@/lib/intl-cache";
import Link from "@/components/link";
import { editionLabel } from "@/lib/show-series";
import { redirect } from "next/navigation";
import clsx from "clsx";
import { AlertTriangle, ArrowDownRight, ArrowUpRight, Sparkles, TrendingUp } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { getT, isManager, requireProfile } from "@/lib/session";
import { Card } from "@/components/ui";
import { WeekBars } from "@/components/week-bars";
import { addDays, daysAgo, localDate, localDayStart } from "@/lib/dates";
import { byTerritory, byYear, isVisit, monthly, pctChange, repScores, weekly, type ActRow, type ContactRow } from "@/lib/insights";
import { PeriodPicker } from "@/components/period-picker";
import { ClearFilters } from "@/components/clear-filters";
import { describePeriod, parsePeriod, pickerYears, shortPeriod } from "@/lib/period";
import { showTotal, usd, type ShowRow } from "@/lib/shows";
import { dealWarning, monthBounds, monthForecast, summarize, type DealRow } from "@/lib/deals";
import { DEAL_STAGES, DEAL_TYPES, LOST_REASONS, label } from "@/lib/picklists";
import { DownloadReport } from "@/components/download-report";
import { combineReports, type Report, type ReportChart, type ReportColumn } from "@/lib/report";
import { sellsTerritory } from "@/lib/assignment";

export const dynamic = "force-dynamic";

export default async function InsightsPage({ searchParams }: { searchParams: Promise<{ range?: string; days?: string; rep?: string; type?: string }> }) {
  const me = await requireProfile();
  if (!isManager(me) && me.role !== "viewer") redirect("/");
  const { lang } = await getT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const sp = await searchParams;
  const today = localDate();
  // ?days=7|28|90 is the older link form; ?range= takes 7d, 28d, 90d, a year (2026) or a month (2026-11).
  // Default: this calendar month (joe wants calendar periods, not rolling days).
  const defRange = today.slice(0, 7);
  const p = parsePeriod(sp.range ?? (["7", "28", "90"].includes(sp.days ?? "") ? `${sp.days}d` : undefined), defRange, today);
  const from = p.fromIso, to = p.toIso, prevFrom = p.prevFromIso, prevTo = p.prevToIso;
  const thisYear = Number(today.slice(0, 4));
  const years = pickerYears(today); // since 2026, at most the last four years
  const firstYear = years[0];
  // Activity history back to the start of the year view, or of the compared period if that is older.
  const since = [localDayStart(`${firstYear}-01-01`), prevFrom].sort()[0];
  const dsc = describePeriod(p, lang);
  const pLabel = shortPeriod(p, lang);

  const supabase = await createClient();
  const [{ data: people }, { data: actsRaw }, { data: contactsRaw }, { data: showsRaw }, { data: dealsRaw }] = await Promise.all([
    supabase.from("profiles").select("id, full_name, role, territory").eq("active", true).in("role", ["rep", "manager", "admin"]).order("full_name"),
    supabase.from("activities").select("owner_id, type, outcome, occurred_at, contact_id").neq("type", "note").gte("occurred_at", since).limit(20000),
    supabase.from("contacts").select("id, owner_id, status, created_at, next_step_at, last_contacted_at, province, trade_show_id").is("deleted_at", null).eq("audience", "business").limit(50000),
    supabase.from("trade_shows").select("*").is("deleted_at", null).gte("starts_on", addDays(today, -365)).order("starts_on", { ascending: false }),
    // "*" so forecast and deal_type are read where those columns exist.
    supabase.from("deals").select("*").is("deleted_at", null).limit(5000),
  ]);
  // Filters (Power BI-style, Juandiego 11 Dec): one rep, one deal type. The type only narrows deals.
  const repId = sp.rep && (people ?? []).some((x) => x.id === sp.rep) ? sp.rep : null;
  const type = DEAL_TYPES.some((t) => t.value === sp.type) ? sp.type! : null;
  const mine = <T extends { owner_id: string | null }>(xs: T[]) => (repId ? xs.filter((x) => x.owner_id === repId) : xs);
  const href = (over: Record<string, string | null>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries({ range: sp.range ?? null, rep: repId, type, ...over })) if (v) q.set(k, v);
    const qs = q.toString();
    return qs ? `/insights?${qs}` : "/insights";
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const deals = mine(((dealsRaw ?? []) as any[]).map((d) => ({ ...d, value: d.value == null ? null : Number(d.value) })) as (DealRow & { lost_reason: string | null })[]).filter((d) => !type || d.deal_type === type);
  const fromDay = p.from, toDay = p.to;
  const pipe = summarize(deals, fromDay, toDay);
  const pipeByRep = (people ?? []).map((p) => {
    const mine = deals.filter((d) => d.owner_id === p.id);
    return { id: p.id, name: p.full_name, s: summarize(mine, fromDay, toDay), attention: mine.filter((d) => dealWarning(d, today)).length };
  }).filter((r) => r.s.open || r.s.won || r.s.lost);
  // Forecast and results per rep: this month's calls next to what each rep won in the period. No targets (joe, 8 Dec).
  const mb = monthBounds(today);
  const fcMonth = monthForecast(deals, mb.start, mb.end);
  const fcByRep = (people ?? []).map((x) => {
    const f = fcMonth.byOwner.find((l) => l.owner_id === x.id);
    const pr = pipeByRep.find((r) => r.id === x.id);
    return { id: x.id, name: x.full_name as string, f, s: pr?.s };
  }).filter((r) => r.f || r.s);
  const monthLabel = dtf(lang === "it" ? "es-PE" : "en-US", { month: "long", timeZone: "UTC" }).format(new Date(`${mb.start}T00:00:00Z`));
  const lossReasons = LOST_REASONS.map((r) => ({ ...r, n: deals.filter((d) => d.stage === "lost" && d.closed_at && d.closed_at.slice(0, 10) >= fromDay && d.closed_at.slice(0, 10) <= toDay && d.lost_reason === r.value).length })).filter((r) => r.n > 0).sort((a, b) => b.n - a.n);
  const maxStage = Math.max(1, ...pipe.byStage.map((b) => b.value));

  const acts = mine((actsRaw ?? []) as ActRow[]);
  const contacts = mine((contactsRaw ?? []) as ContactRow[]);
  const shows = (showsRaw ?? []) as ShowRow[];
  // Scorecard: reps only (admins and managers oversee and have nothing assigned).
  const reps = repScores((people ?? []).filter((x) => sellsTerritory(x) && (!repId || x.id === repId)), acts, contacts, from, prevFrom, today, to, prevTo, deals);

  // Team totals for the period vs the one before
  const inP = acts.filter((a) => a.occurred_at >= from && a.occurred_at < to);
  const inPrev = acts.filter((a) => a.occurred_at >= prevFrom && a.occurred_at < prevTo);
  const madeIn = (c: ContactRow, a: string, b: string) => c.created_at >= a && c.created_at < b;
  const count = (rows: ActRow[], f: (a: ActRow) => boolean) => rows.filter(f).length;
  const active = contacts.filter((c) => ["prospect", "lead", "client"].includes(c.status));
  const withNext = active.filter((c) => c.next_step_at).length;
  const tiles = [
    { label: L("Calls", "Llamadas"), now: count(inP, (a) => a.type === "call"), before: count(inPrev, (a) => a.type === "call") },
    { label: L("Visits & ride-alongs", "Visitas"), now: count(inP, (a) => isVisit(a.type)), before: count(inPrev, (a) => isVisit(a.type)) },
    { label: L("Deals won", "Negocios ganados"), now: deals.filter((d) => d.stage === "won" && d.closed_at && d.closed_at >= from && d.closed_at < to).length, before: deals.filter((d) => d.stage === "won" && d.closed_at && d.closed_at >= prevFrom && d.closed_at < prevTo).length },
    { label: L("New contacts", "Contactos nuevos"), now: contacts.filter((c) => madeIn(c, from, to)).length, before: contacts.filter((c) => madeIn(c, prevFrom, prevTo)).length },
    { label: L("New leads", "Leads nuevos"), now: contacts.filter((c) => madeIn(c, from, to) && c.status === "lead").length, before: contacts.filter((c) => madeIn(c, prevFrom, prevTo) && c.status === "lead").length },
  ];
  const overdueTotal = active.filter((c) => c.next_step_at && c.next_step_at < today).length;
  const nextStepPct = active.length ? Math.round((withNext / active.length) * 100) : 0;

  // Highlights: the good news and the one thing to watch, in plain sentences.
  const wonNow = deals.filter((d) => d.stage === "won" && d.closed_at && d.closed_at.slice(0, 10) >= fromDay && d.closed_at.slice(0, 10) <= toDay).sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
  const nameOf = (id: string) => (people ?? []).find((p) => p.id === id)?.full_name ?? "";
  const topRep = [...reps].sort((a, b) => b.total - a.total)[0];
  const topWon = [...reps].sort((a, b) => b.wonValue - a.wonValue || b.won - a.won)[0];
  const biggestOpen = deals.filter((d) => !["won", "lost"].includes(d.stage)).sort((a, b) => (b.value ?? 0) - (a.value ?? 0))[0];
  const newClients = contacts.filter((c) => c.status === "client" && madeIn(c, from, to)).length;
  const highlights: { tone: "good" | "watch"; text: string }[] = [];
  if (wonNow.length) highlights.push({ tone: "good", text: L(`${wonNow.length} deal${wonNow.length > 1 ? "s" : ""} won for ${usd(wonNow.reduce((a, d) => a + (d.value ?? 0), 0))}. Biggest: ${wonNow[0].name} (${usd(wonNow[0].value ?? 0)}, ${nameOf(wonNow[0].owner_id)}).`, `${wonNow.length} negocios ganados por ${usd(wonNow.reduce((a, d) => a + (d.value ?? 0), 0))}. El más grande: ${wonNow[0].name} (${usd(wonNow[0].value ?? 0)}, ${nameOf(wonNow[0].owner_id)}).`) });
  if (topRep && topRep.total) highlights.push({ tone: "good", text: L(`Most active: ${topRep.name} with ${topRep.total} calls, visits and meetings.`, `Más activo: ${topRep.name} con ${topRep.total} actividades.`) });
  if (topWon && topWon.won) highlights.push({ tone: "good", text: L(`Most deals won: ${topWon.name} (${topWon.won}, ${usd(topWon.wonValue)}).`, `Más negocios ganados: ${topWon.name} (${topWon.won}, ${usd(topWon.wonValue)}).`) });
  if (newClients) highlights.push({ tone: "good", text: L(`${newClients} new client${newClients > 1 ? "s" : ""} added.`, `${newClients} clientes nuevos.`) });
  if (biggestOpen) highlights.push({ tone: "watch", text: L(`Biggest open deal: ${biggestOpen.name}, ${usd(biggestOpen.value ?? 0)} in ${label(DEAL_STAGES, biggestOpen.stage, lang)} (${nameOf(biggestOpen.owner_id)}).`, `Negocio abierto más grande: ${biggestOpen.name}, ${usd(biggestOpen.value ?? 0)} en etapa ${label(DEAL_STAGES, biggestOpen.stage, lang)} (${nameOf(biggestOpen.owner_id)}).`) });
  if (overdueTotal) highlights.push({ tone: "watch", text: L(`${overdueTotal} follow-ups are overdue across the team.`, `${overdueTotal} seguimientos vencidos en el equipo.`) });

  // Needs attention
  const attention: { text: string; href: string }[] = [];
  for (const r of reps) {
    const idle = daysAgo(r.lastActivity);
    if (r.owned > 0 && (idle === null || idle >= 7)) attention.push({ text: L(`${r.name}: nothing logged in ${idle === null ? "a while" : `${idle} days`}`, `${r.name}: ninguna actividad hace ${idle === null ? "tiempo" : `${idle} días`}`), href: `/log` });
    if (r.overdue >= 5) attention.push({ text: L(`${r.name}: ${r.overdue} overdue follow-ups`, `${r.name}: ${r.overdue} seguimientos vencidos`), href: `/contacts?assigned=${r.id}&next=overdue` });
    if (r.quietClients > 0) attention.push({ text: L(`${r.name}: ${r.quietClients} client${r.quietClients > 1 ? "s" : ""} not contacted in 30+ days`, `${r.name}: ${r.quietClients} clientes sin contacto hace 30+ días`), href: `/contacts?owner=${r.id}&status=client&stale=30` });
  }

  // Shows: cost per lead, follow-up and conversion
  const touched = new Map<string, string>(); // contact -> latest activity
  for (const a of acts) if (a.contact_id && (!touched.has(a.contact_id) || a.occurred_at > touched.get(a.contact_id)!)) touched.set(a.contact_id, a.occurred_at);
  const showStats = shows.map((s) => {
    const leads = contacts.filter((c) => c.trade_show_id === s.id);
    const after = localDayStart(s.ends_on ?? s.starts_on);
    const followed = leads.filter((c) => (touched.get(c.id) ?? "") > after || (c.last_contacted_at ?? "") > after).length;
    const cost = showTotal(s);
    return { s, leads: leads.length, followed, clients: leads.filter((c) => c.status === "client").length, cost, cpl: leads.length ? cost / leads.length : null };
  });

  const actWeeks = weekly(acts, (a) => a.occurred_at, 12, today);
  const contactWeeks = weekly(contacts, (c) => c.created_at, 12, today);
  const territories = byTerritory(contacts, from, to);
  // Year by year, and the months of the year being looked at.
  const yearRows = byYear(years, acts, contacts, deals);
  const shownYears = yearRows.filter((r) => r.total || r.newContacts || r.wonCount || r.lostCount || r.year === thisYear).reverse();
  const actMonths = monthly(acts, (a) => a.occurred_at, p.year);
  const contactMonths = monthly(contacts, (c) => c.created_at, p.year);
  const wonMonths = monthly(deals.filter((d) => d.stage === "won" && d.closed_at), (d) => d.closed_at as string, p.year);

  // Downloads: every block as Excel or PDF, with the period in the header.
  const F = [`${L("Period", "Periodo")}: ${dsc.label}`, `${L("Compared with", "Comparado con")}: ${dsc.prev}`,
    ...(repId ? [`${L("AE", "Vend.")}: ${nameOf(repId)}`] : []), ...(type ? [`${L("Deal type", "Tipo de negocio")}: ${label(DEAL_TYPES, type, lang)}`] : [])];
  const C = (label: string, kind?: ReportColumn["kind"]): ReportColumn => ({ label, kind });
  const one = (title: string, file: string, columns: ReportColumn[], rows: (string | number | null)[][], totals?: (string | number | null)[]): Report =>
    ({ title, file, filters: F, sheets: [{ name: title, columns, rows, totals }] });
  const ago = (d: string | null) => { const n = daysAgo(d); return n === null ? "" : n; };
  const monthName = (k: string) => dtf(lang === "it" ? "es-PE" : "en-US", { month: "long", timeZone: "UTC" }).format(new Date(`${k}T00:00:00Z`));
  const R = {
    tiles: one(L("Team totals", "Totales del equipo"), "dashboard-totals", [C(L("Measure", "Medida")), C(pLabel, "num"), C(L("Before", "Antes"), "num"), C(L("Change", "Variación"), "pct")],
      [...tiles.map((t) => [t.label, t.now, t.before, pctChange(t.now, t.before)]), [L("Active contacts with a next step", "Contactos activos con próximo paso"), withNext, null, null], [L("Overdue follow-ups", "Seguimientos vencidos"), overdueTotal, null, null]]),
    highlights: one(L("Highlights", "Destacado"), "dashboard-highlights", [C(L("Kind", "Tipo")), C(L("Highlight", "Destacado"))], highlights.map((h) => [h.tone === "good" ? L("Good news", "Buena noticia") : L("Watch", "Para vigilar"), h.text])),
    attention: one(L("Needs your attention", "Requiere atención"), "dashboard-attention", [C(L("What", "Qué"))], attention.map((a) => [a.text])),
    scorecard: one(L("AE scorecard", "Ficha vendedor"), "dashboard-rep-scorecard",
      [C(L("AE", "Vend.")), C(L("Activities", "Actividades"), "num"), C(L("Change", "Variación"), "pct"), C(L("Calls", "Llamadas"), "num"), C(L("Visits", "Visitas"), "num"), C(L("Meetings & shows", "Reuniones y ferias"), "num"),
        C(L("Deals won", "Ganados"), "num"), C(L("Won value", "Valor ganado"), "money"), C(L("New contacts", "Contactos nuevos"), "num"), C(L("New leads", "Leads nuevos"), "num"), C(L("Contacts owned", "Contactos"), "num"),
        C(L("Overdue", "Vencidos"), "num"), C(L("No next step", "Sin paso"), "num"), C(L("Days since last activity", "Días desde la última actividad"), "num")],
      reps.map((r) => [r.name, r.total, pctChange(r.total, r.prevTotal), r.calls, r.visits, r.meetings, r.won, r.wonValue, r.newContacts, r.newLeads, r.owned, r.overdue, r.noNextStep, ago(r.lastActivity)]),
      [L("Total", "Total"), ...(["total"] as const).map((k) => reps.reduce((a, r) => a + r[k], 0)), null, ...(["calls", "visits", "meetings", "won", "wonValue", "newContacts", "newLeads", "owned", "overdue", "noNextStep"] as const).map((k) => reps.reduce((a, r) => a + r[k], 0)), null]),
    pipeline: { title: L("Deals pipeline", "Pipeline de negocios"), file: "dashboard-pipeline", filters: F, sheets: [
      { name: L("Pipeline totals", "Totales del pipeline"), columns: [C(L("Measure", "Medida")), C(L("Value", "Valor"), "num")],
        rows: [[L("Open pipeline ($)", "Pipeline abierto (S/)"), pipe.openValue], [L("Weighted forecast ($)", "Pronóstico ponderado (S/)"), pipe.weightedValue], [`${L("Won ($)", "Ganados (S/)")} · ${pLabel}`, pipe.wonValue], [L("Win rate (%)", "Tasa de cierre (%)"), pipe.winRate]] },
      { name: L("By stage", "Por etapa"), columns: [C(L("Stage", "Etapa")), C(L("Deals", "Negocios"), "num"), C(L("Value", "Valor"), "money")], rows: pipe.byStage.map((b) => [label(DEAL_STAGES, b.stage, lang), b.count, b.value]) },
      { name: L("By AE", "Por vendedor"), columns: [C(L("AE", "Vend.")), C(L("Open", "Abiertos"), "num"), C(L("Open value", "Valor abierto"), "money"), C(L("Weighted", "Ponderado"), "money"), C(L("Won", "Ganados"), "num"), C(L("Won value", "Valor ganado"), "money"), C(L("Win rate", "% cierre"), "pct"), C(L("Need attention", "Por seguir"), "num")],
        rows: pipeByRep.map((r) => [r.name, r.s.open, r.s.openValue, r.s.weightedValue, r.s.won, r.s.wonValue, r.s.winRate, r.attention]) },
      { name: L("Why we lose", "Por qué perdemos"), columns: [C(L("Reason", "Motivo")), C(L("Deals", "Negocios"), "num")], rows: lossReasons.map((r) => [r[lang], r.n]) },
    ] } as Report,
    forecast: one(L(`Forecast and results by Account Executive`, `Pronóstico y resultados por vendedor`), "dashboard-forecast-by-rep",
      [C(L("AE", "Vend.")), C(`${L("Won", "Ganados")} · ${pLabel}`, "money"), C(L("Deals won", "Ganados (n.)"), "num"), C(L("Win rate", "% cierre"), "pct"), C(L(`Won + Commit, ${monthLabel}`, `Ganados + Seguros, ${monthLabel}`), "money"),
        C(L("Commit", "Seguros"), "money"), C(L("Best case", "Probables"), "money"), C(L("Stretch", "Posibles"), "money"), C(L("Not called", "Sin pronóstico"), "num"), C(L("Open pipeline", "Pipeline abierto"), "money")],
      fcByRep.map((r) => [r.name, r.s?.wonValue ?? 0, r.s?.won ?? 0, r.s?.winRate ?? null, (r.f?.won ?? 0) + (r.f?.commit ?? 0), r.f?.commit ?? 0, r.f?.best_case ?? 0, r.f?.stretch ?? 0, r.f?.counts.uncalled ?? 0, r.s?.openValue ?? 0]),
      [L("Total", "Total"), pipe.wonValue, pipe.won, pipe.winRate, fcMonth.total.won + fcMonth.total.commit, fcMonth.total.commit, fcMonth.total.best_case, fcMonth.total.stretch, fcMonth.total.counts.uncalled, pipe.openValue]),
    actWeeks: one(L("Team activity per week", "Actividad del equipo por semana"), "dashboard-activity-per-week", [C(L("Week of", "Semana del")), C(L("Activities", "Actividades"), "num")], actWeeks.map((w) => [w.week, w.n])),
    contactWeeks: one(L("New contacts per week", "Contactos nuevos por semana"), "dashboard-new-contacts-per-week", [C(L("Week of", "Semana del")), C(L("New contacts", "Contactos nuevos"), "num")], contactWeeks.map((w) => [w.week, w.n])),
    months: one(L(`By month, ${p.year}`, `Por mes, ${p.year}`), `dashboard-by-month-${p.year}`, [C(L("Month", "Mes")), C(L("Activities", "Actividades"), "num"), C(L("New contacts", "Contactos nuevos"), "num"), C(L("Deals won", "Ganados"), "num")],
      actMonths.map((m, i) => [monthName(m.week), m.n, contactMonths[i]?.n ?? 0, wonMonths[i]?.n ?? 0])),
    years: one(L("Year by year", "Año por año"), "dashboard-year-by-year", [C(L("Year", "Año")), C(L("Activities", "Actividades"), "num"), C(L("Calls", "Llamadas"), "num"), C(L("Visits", "Visitas"), "num"), C(L("New contacts", "Contactos nuevos"), "num"), C(L("New clients", "Clientes nuevos"), "num"), C(L("Deals won", "Ganados"), "num"), C(L("Won value", "Valor ganado"), "money")],
      shownYears.map((r) => [r.year, r.total, r.calls, r.visits, r.newContacts, r.newClients, r.wonCount, r.wonValue])),
    territories: one(L("Contacts by territory", "Contactos por zona"), "dashboard-contacts-by-territory", [C(L("Territory", "Zona")), C(L("Prospects", "Prospecto"), "num"), C("Lead", "num"), C(L("Clients", "Clientes"), "num"), C(L("Added", "Agregados"), "num")],
      territories.map((t) => [t.region, t.prospect, t.lead, t.client, t.added])),
    shows: one(L("Trade shows: return on spend", "Ferias: retorno de la inversión"), "dashboard-trade-shows", [C(L("Show", "Feria")), C(L("Starts", "Inicio")), C(L("Cost", "Costo"), "money"), C("Lead", "num"), C(L("Cost per lead", "Costo por lead"), "money"), C(L("Followed up", "Recontactados"), "pct"), C(L("Clients", "Clientes"), "num")],
      showStats.map(({ s, leads, followed, clients, cost, cpl }) => [editionLabel(s), s.starts_on, cost, leads, cpl === null ? null : Math.round(cpl), leads ? Math.round((followed / leads) * 100) : null, clients])),
  };
  // Charts in the downloaded files (column numbers count from 0). One unit per chart.
  const chart = (r: Report, ...charts: ReportChart[]) => { r.sheets[0].charts = charts; };
  chart(R.tiles, { type: "bar", values: [1, 2], keepOrder: true, title: L(`${pLabel} compared with before`, `${pLabel} comparado con antes`) });
  chart(R.scorecard, { type: "bar", values: [3, 4, 5], stacked: true, title: L("Calls, visits and meetings by Account Executive", "Llamadas, visitas y reuniones por vendedor") },
    { type: "bar", values: [7], title: L("Won value by AE", "Valor ganado por vendedor") });
  chart(R.forecast, { type: "bar", values: [1, 5, 6, 7], stacked: true, title: L("Won, Commit, Best case and Stretch by Account Executive", "Ganados, Seguros, Probables y Posibles por vendedor") });
  R.pipeline.sheets[1].charts = [{ type: "bar", values: [2], keepOrder: true, title: L("Open value by stage", "Valor abierto por etapa") }];
  R.pipeline.sheets[2].charts = [{ type: "bar", values: [2, 5], title: L("Open value and won value by Account Executive", "Valor abierto y ganado por vendedor") }];
  chart(R.years, { type: "column", label: 0, values: [1], title: L("Activities per year", "Actividad por año") }, { type: "column", label: 0, values: [7], title: L("Won value per year", "Valor ganado por año") });
  chart(R.months, { type: "column", values: [1], keepOrder: true, title: L("Activities per month", "Actividad por mes") }, { type: "column", values: [2], keepOrder: true, title: L("New contacts per month", "Contactos nuevos por mes") });
  chart(R.territories, { type: "bar", values: [3, 2, 1], stacked: true, title: L("Clients, leads and prospects by territory", "Clientes, leads y prospectos por zona") });
  chart(R.shows, { type: "bar", values: [2], title: L("Cost per show", "Costo por feria") }, { type: "bar", values: [4], title: L("Cost per lead (lower is better)", "Costo por lead (menos es mejor)") });
  const whole = combineReports(`${L("Team dashboard", "Dashboard del equipo")} · ${pLabel}`, `dashboard-${p.key}`,
    [R.tiles, R.highlights, R.attention, R.scorecard, R.forecast, R.pipeline, p.kind === "days" ? R.actWeeks : R.months, ...(p.kind === "days" ? [R.contactWeeks] : []), R.years, R.territories, R.shows].filter((r) => r.sheets.some((x) => x.rows.length)));
  const fchip = (on: boolean) => clsx("rounded-full border px-2.5 py-0.5 text-xs", on ? "border-brand-600 bg-brand-50 text-brand-700" : "border-line bg-white text-stone-600 hover:bg-stone-50");
  const dl = (r: Report) => <DownloadReport lang={lang} report={r} />;
  const both = (a: React.ReactNode, b: React.ReactNode) => <span className="flex items-center gap-2">{a}{b}</span>;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{L("Team dashboard", "Dashboard del equipo")}</h1>
          <p className="text-sm text-muted">{L(`Showing ${dsc.label}, compared with ${dsc.prev}${p.kind !== "days" && p.to === today ? " (same days)" : ""}.`, `${dsc.label.charAt(0).toUpperCase()}${dsc.label.slice(1)}, comparado con ${dsc.prev}${p.kind !== "days" && p.to === today ? " (mismos días)" : ""}.`)}</p>
        </div>
        <div className="flex min-w-0 max-w-full flex-wrap items-start gap-2">
          <PeriodPicker basePath="/insights" period={p} years={years} today={today} lang={lang} quick={["week"]} params={{ rep: repId ?? undefined, type: type ?? undefined }} />
          {(p.key !== defRange || repId || type) && <ClearFilters lang={lang} href="/insights" />}
          <DownloadReport lang={lang} report={whole} big label={L("Download dashboard", "Descargar dashboard")} />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <div className="flex flex-wrap items-center gap-1.5" aria-label={L("AE", "Vend.")}>
          <span className="text-xs text-muted">{L("AE", "Vend.")}</span>
          {[{ id: null as string | null, full_name: L("Everyone", "Todos") }, ...(people ?? [])].map((x) => (
            <Link key={x.id ?? "all"} href={href({ rep: x.id })} className={fchip(repId === x.id)}>{x.id ? (x.full_name as string).split(" ")[0] : x.full_name}</Link>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1.5" aria-label={L("Deal type", "Tipo de negocio")}>
          <span className="text-xs text-muted">{L("Deal type", "Tipo")}</span>
          {[{ value: null as string | null, label: L("All", "Todos") }, ...DEAL_TYPES.map((t) => ({ value: t.value as string | null, label: t[lang] }))].map((t) => (
            <Link key={t.value ?? "all"} href={href({ type: t.value })} className={fchip(type === t.value)}>{t.label}</Link>
          ))}
        </div>
      </div>

      <div className="-mb-3 flex justify-end">{dl(R.tiles)}</div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {tiles.map((t) => {
          const ch = pctChange(t.now, t.before);
          return (
            <div key={t.label} className="rounded-2xl border border-line bg-white p-4">
              <p className="text-xs text-muted">{t.label}</p>
              <p className="tabular mt-1 text-2xl font-semibold">{t.now}</p>
              <p className={clsx("mt-0.5 flex items-center gap-0.5 text-xs", ch === null || ch === 0 ? "text-muted" : ch > 0 ? "text-emerald-700" : "text-red-700")}>
                {ch !== null && ch > 0 && <ArrowUpRight size={13} />}{ch !== null && ch < 0 && <ArrowDownRight size={13} />}
                {ch === null ? L(`new (was 0)`, `nuevo (era 0)`) : `${ch > 0 ? "+" : ""}${ch}%`} <span className="text-muted">· {L("before", "antes")} {t.before}</span>
              </p>
            </div>
          );
        })}
        <div className="rounded-2xl border border-line bg-white p-4">
          <p className="text-xs text-muted">{L("Active contacts with a next step", "Contactos activos con próximo paso")}</p>
          <p className="tabular mt-1 text-2xl font-semibold">{nextStepPct}%</p>
          <p className={clsx("mt-0.5 text-xs", overdueTotal ? "text-red-700" : "text-muted")}>{overdueTotal} {L("overdue", "vencidos")}</p>
        </div>
      </div>

      {highlights.length > 0 && (
        <Card title={<span className="flex items-center gap-2"><Sparkles size={15} className="text-brand-600" /> {L("Highlights", "Destacado")} · {pLabel}</span>} action={dl(R.highlights)}>
          <ul className="grid gap-2 text-sm md:grid-cols-2">
            {highlights.map((h, i) => (
              <li key={i} className="flex items-start gap-2">
                <span className={clsx("mt-1.5 h-2 w-2 shrink-0 rounded-full", h.tone === "good" ? "bg-emerald-500" : "bg-amber-500")} />
                {h.text}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {attention.length > 0 && (
        <Card title={<span className="flex items-center gap-2"><AlertTriangle size={15} className="text-amber-600" /> {L("Needs your attention", "Requiere atención")}</span>} action={dl(R.attention)}>
          <ul className="space-y-1.5 text-sm">
            {attention.slice(0, 10).map((a, i) => <li key={i}><Link href={a.href} className="hover:text-brand-700">{a.text}</Link></li>)}
          </ul>
        </Card>
      )}

      <Card title={L("AE scorecard", "Ficha vendedor")} action={dl(R.scorecard)}>
        <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="text-left text-xs text-muted">
              <tr>
                <th className="py-2 font-medium">{L("AE", "Vend.")}</th>
                <th className="py-2 text-right font-medium">{L("Calls", "Llamadas")}</th>
                <th className="py-2 text-right font-medium">{L("Visits", "Visitas")}</th>
                <th className="py-2 text-right font-medium">{L("Meetings & shows", "Reuniones y ferias")}</th>
                <th className="py-2 text-right font-medium">{L("Deals won", "Ganados")}</th>
                <th className="py-2 text-right font-medium">{L("New contacts", "Contactos nuevos")}</th>
                <th className="py-2 text-right font-medium">{L("Overdue", "Vencidos")}</th>
                <th className="py-2 text-right font-medium">{L("No next step", "Sin paso")}</th>
                <th className="py-2 text-right font-medium">{L("Last activity", "Última actividad")}</th>
              </tr>
            </thead>
            <tbody className="tabular divide-y divide-line">
              {reps.map((r) => {
                const idle = daysAgo(r.lastActivity);
                const ch = pctChange(r.total, r.prevTotal);
                return (
                  <tr key={r.id}>
                    <td className="py-2.5">
                      <Link href={`/?rep=${r.id}`} className="font-medium hover:text-brand-700">{r.name}</Link>
                      <p className="text-xs text-muted">{r.total} {L("activities", "actividades")}{ch !== null && ch !== 0 ? ` · ${ch > 0 ? "+" : ""}${ch}%` : ""} · {r.owned} {L("contacts", "contactos")}</p>
                    </td>
                    <td className="py-2.5 text-right">{r.calls}</td>
                    <td className="py-2.5 text-right">{r.visits}</td>
                    <td className="py-2.5 text-right">{r.meetings}</td>
                    <td className="py-2.5 text-right">{r.won}{r.won ? <span className="text-xs text-muted"> ({usd(r.wonValue)})</span> : null}</td>
                    <td className="py-2.5 text-right">{r.newContacts}{r.newLeads ? <span className="text-xs text-muted"> ({r.newLeads} {L("leads", "leads")})</span> : null}</td>
                    <td className={clsx("py-2.5 text-right", r.overdue >= 5 && "font-semibold text-red-700")}><Link href={`/contacts?owner=${r.id}&next=overdue`}>{r.overdue}</Link></td>
                    <td className="py-2.5 text-right"><Link href={`/contacts?owner=${r.id}&next=none`}>{r.noNextStep}</Link></td>
                    <td className={clsx("py-2.5 text-right text-xs", idle !== null && idle >= 7 ? "text-red-700" : "text-muted")}>{idle === null ? "—" : idle === 0 ? L("today", "hoy") : L(`${idle}d ago`, `hace ${idle} d`)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      {fcByRep.length > 0 && (
        <Card title={L(`Forecast and results by Account Executive`, `Pronóstico y resultados por vendedor`)} action={both(<Link href="/deals?owner=all&view=forecast" className="text-xs text-brand-700">{L("Forecast board", "Tablero de pronósticos")}</Link>, dl(R.forecast))}>
          <p className="-mt-1 mb-2 text-xs text-muted">{L(`Won in the period, then each Account Executive's own call for ${monthLabel}. Won + Commit is the number they promise.`, `Ganados en el periodo, luego el pronóstico de cada vendedor para ${monthLabel}. Ganados + Seguros es el número prometido.`)}</p>
          <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="text-left text-xs text-muted">
                <tr>
                  <th className="py-2 font-medium">{L("AE", "Vend.")}</th>
                  <th className="py-2 text-right font-medium">{L("Won", "Ganados")} · {pLabel}</th>
                  <th className="py-2 text-right font-medium">{L("Win rate", "% cierre")}</th>
                  <th className="py-2 text-right font-medium">{L("Won + Commit", "Ganados + Seguros")}</th>
                  <th className="py-2 text-right font-medium">{L("Commit", "Seguros")}</th>
                  <th className="py-2 text-right font-medium">{L("Best case", "Probables")}</th>
                  <th className="py-2 text-right font-medium">{L("Stretch", "Posibles")}</th>
                  <th className="py-2 text-right font-medium">{L("Not called", "Sin pronóstico")}</th>
                  <th className="py-2 text-right font-medium">{L("Open pipeline", "Pipeline abierto")}</th>
                </tr>
              </thead>
              <tbody className="tabular divide-y divide-line">
                {fcByRep.map((r) => (
                  <tr key={r.id}>
                    <td className="py-2.5"><Link href={`/deals?owner=${r.id}&view=forecast`} className="font-medium hover:text-brand-700">{r.name}</Link></td>
                    <td className="py-2.5 text-right">{usd(r.s?.wonValue ?? 0)} <span className="text-xs text-muted">({r.s?.won ?? 0})</span></td>
                    <td className="py-2.5 text-right">{r.s?.winRate == null ? "—" : `${r.s.winRate}%`}</td>
                    <td className="py-2.5 text-right font-semibold">{usd((r.f?.won ?? 0) + (r.f?.commit ?? 0))}</td>
                    <td className="py-2.5 text-right">{r.f?.counts.commit ? usd(r.f.commit) : "—"}</td>
                    <td className="py-2.5 text-right">{r.f?.counts.best_case ? usd(r.f.best_case) : "—"}</td>
                    <td className="py-2.5 text-right">{r.f?.counts.stretch ? usd(r.f.stretch) : "—"}</td>
                    <td className={clsx("py-2.5 text-right", r.f?.counts.uncalled ? "text-amber-800" : "")}>{r.f?.counts.uncalled || "—"}</td>
                    <td className="py-2.5 text-right">{usd(r.s?.openValue ?? 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Card title={L("Deals pipeline", "Pipeline de negocios")} action={both(<Link href="/deals?owner=all" className="text-xs text-brand-700">{L("Open board", "Abrir tablero")}</Link>, dl(R.pipeline))}>
        {deals.length === 0 ? (
          <p className="text-sm text-muted">{L("No deals yet. Account Executives add them from a contact or the Deals board.", "Ningún negocio. Los vendedores los agregan desde un contacto o desde el tablero.")}</p>
        ) : (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
            <div className="lg:col-span-2">
              <dl className="mb-4 grid grid-cols-2 gap-3 text-sm">
                <div><dt className="text-xs text-muted">{L("Open pipeline", "Pipeline abierto")}</dt><dd className="tabular text-xl font-semibold">{usd(pipe.openValue)}</dd></div>
                <div><dt className="text-xs text-muted">{L("Likely value", "Valor probable")}</dt><dd className="tabular text-xl font-semibold">{usd(pipe.weightedValue)}</dd></div>
                <div><dt className="text-xs text-muted">{L("Won", "Ganados")} · {pLabel}</dt><dd className="tabular text-xl font-semibold">{usd(pipe.wonValue)}</dd></div>
                <div><dt className="text-xs text-muted">{L("Win rate", "Tasa de cierre")}</dt><dd className="tabular text-xl font-semibold">{pipe.winRate == null ? "—" : `${pipe.winRate}%`}</dd></div>
              </dl>
              <ul className="space-y-1.5">
                {pipe.byStage.map((b) => (
                  <li key={b.stage} className="text-xs">
                    <div className="flex justify-between"><span>{label(DEAL_STAGES, b.stage, lang)} <span className="text-muted">({b.count})</span></span><span className="tabular text-muted">{usd(b.value)}</span></div>
                    <div className="mt-0.5 h-2 overflow-hidden rounded-full bg-stone-100"><div className="h-full rounded-full bg-brand-500" style={{ width: `${(b.value / maxStage) * 100}%` }} /></div>
                  </li>
                ))}
              </ul>
              {lossReasons.length > 0 && (
                <p className="mt-4 text-xs text-muted">{L("Why we lose", "Por qué perdemos")}: {lossReasons.map((r) => `${r[lang]} ${r.n}`).join(" · ")}</p>
              )}
            </div>
            <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0 lg:col-span-3">
              <table className="w-full min-w-[480px] text-sm">
                <thead className="text-left text-xs text-muted">
                  <tr>
                    <th className="py-2 font-medium">{L("AE", "Vend.")}</th>
                    <th className="py-2 text-right font-medium">{L("Open", "Abiertos")}</th>
                    <th className="py-2 text-right font-medium">{L("Weighted", "Ponderado")}</th>
                    <th className="py-2 text-right font-medium">{L("Won", "Ganados")}</th>
                    <th className="py-2 text-right font-medium">{L("Win rate", "% cierre")}</th>
                    <th className="py-2 text-right font-medium">{L("Need attention", "Por seguir")}</th>
                  </tr>
                </thead>
                <tbody className="tabular divide-y divide-line">
                  {pipeByRep.map((r) => (
                    <tr key={r.id}>
                      <td className="py-2.5"><Link href={`/deals?owner=${r.id}`} className="font-medium hover:text-brand-700">{r.name}</Link></td>
                      <td className="py-2.5 text-right">{r.s.open} <span className="text-xs text-muted">{usd(r.s.openValue)}</span></td>
                      <td className="py-2.5 text-right">{usd(r.s.weightedValue)}</td>
                      <td className="py-2.5 text-right">{r.s.won} <span className="text-xs text-muted">{usd(r.s.wonValue)}</span></td>
                      <td className="py-2.5 text-right">{r.s.winRate == null ? "—" : `${r.s.winRate}%`}</td>
                      <td className={clsx("py-2.5 text-right", r.attention > 0 && "font-semibold text-amber-700")}>{r.attention}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Card>

      {p.kind === "days" ? (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <Card title={<span className="flex items-center gap-2"><TrendingUp size={15} className="text-brand-600" /> {L("Team activity per week", "Actividad del equipo por semana")}</span>} action={both(<span className="text-xs text-muted">{L("calls, visits, meetings", "llamadas, visitas, reuniones")}</span>, dl(R.actWeeks))}>
            <WeekBars data={actWeeks} label={L("Activities per week", "Actividad por semana")} lang={lang} />
          </Card>
          <Card title={L("New contacts per week", "Contactos nuevos por semana")} action={both(<span className="tabular text-xs text-muted">{contacts.length} {L("in total", "en total")}</span>, dl(R.contactWeeks))}>
            <WeekBars data={contactWeeks} label={L("New contacts per week", "Contactos nuevos por semana")} lang={lang} />
          </Card>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <Card title={<span className="flex items-center gap-2"><TrendingUp size={15} className="text-brand-600" /> {L(`Activity by month, ${p.year}`, `Actividad por mes, ${p.year}`)}</span>} action={both(<span className="text-xs text-muted">{L("calls, visits, meetings", "llamadas, visitas, reuniones")}</span>, dl(R.months))}>
            <WeekBars data={actMonths} label={L("Activities per month", "Actividad por mes")} lang={lang} monthly />
          </Card>
          <Card title={L(`New contacts by month, ${p.year}`, `Contactos nuevos por mes, ${p.year}`)}>
            <WeekBars data={contactMonths} label={L("New contacts per month", "Contactos nuevos por mes")} lang={lang} monthly />
          </Card>
          <Card title={L(`Deals won by month, ${p.year}`, `Negocios ganados por mes, ${p.year}`)}>
            <WeekBars data={wonMonths} label={L("Deals won per month", "Negocios ganados por mes")} lang={lang} monthly />
          </Card>
        </div>
      )}

      <Card title={L("Year by year", "Año por año")} action={both(<span className="hidden text-xs text-muted sm:inline">{L("Pick a year above to see its months", "Elige un año arriba para ver los meses")}</span>, dl(R.years))}>
        <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="text-left text-xs text-muted">
              <tr>
                <th className="py-2 font-medium">{L("Year", "Año")}</th>
                <th className="py-2 text-right font-medium">{L("Activities", "Actividades")}</th>
                <th className="py-2 text-right font-medium">{L("Calls", "Llamadas")}</th>
                <th className="py-2 text-right font-medium">{L("Visits", "Visitas")}</th>
                <th className="py-2 text-right font-medium">{L("New contacts", "Contactos nuevos")}</th>
                <th className="py-2 text-right font-medium">{L("Deals won", "Ganados")}</th>
                <th className="py-2 text-right font-medium">{L("Won value", "Valor ganado")}</th>
              </tr>
            </thead>
            <tbody className="tabular divide-y divide-line">
              {shownYears.map((r) => {
                const before = yearRows.find((x) => x.year === r.year - 1);
                const ch = before && r.year !== thisYear ? pctChange(r.total, before.total) : null; // a year in progress is not set against a whole one
                return (
                  <tr key={r.year} className={clsx(p.kind !== "days" && p.year === r.year && "bg-stone-50")}>
                    <td className="py-2.5 font-medium"><Link href={`/insights?range=${r.year}`} className="hover:text-brand-700">{r.year}</Link>{r.year === thisYear && <span className="ml-1.5 text-xs text-muted">{L("so far", "hasta ahora")}</span>}</td>
                    <td className="py-2.5 text-right">{r.total}{ch !== null && ch !== 0 && <span className={clsx("ml-1 text-xs", ch > 0 ? "text-emerald-700" : "text-red-700")}>{ch > 0 ? "+" : ""}{ch}%</span>}</td>
                    <td className="py-2.5 text-right">{r.calls}</td>
                    <td className="py-2.5 text-right">{r.visits}</td>
                    <td className="py-2.5 text-right">{r.newContacts}{r.newClients ? <span className="text-xs text-muted"> ({r.newClients} {L("clients", "clientes")})</span> : null}</td>
                    <td className="py-2.5 text-right">{r.wonCount}</td>
                    <td className="py-2.5 text-right">{usd(r.wonValue)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card title={L("Contacts by territory", "Contactos por zona")} action={dl(R.territories)}>
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted"><tr><th className="py-1.5 font-medium">{L("Territory", "Zona")}</th><th className="py-1.5 text-right font-medium">{L("Prospects", "Prospecto")}</th><th className="py-1.5 text-right font-medium">Lead</th><th className="py-1.5 text-right font-medium">{L("Clients", "Clientes")}</th><th className="py-1.5 text-right font-medium">{L("Added", "Agregados")}</th></tr></thead>
            <tbody className="tabular divide-y divide-line">
              {territories.map((t) => (
                <tr key={t.region}><td className="py-2">{t.region}</td><td className="py-2 text-right">{t.prospect}</td><td className="py-2 text-right">{t.lead}</td><td className="py-2 text-right font-medium">{t.client}</td><td className="py-2 text-right text-muted">+{t.added}</td></tr>
              ))}
            </tbody>
          </table>
        </Card>
        <Card title={L("Trade shows: return on spend", "Ferias: retorno de la inversión")} action={both(<Link href="/shows" className="text-xs text-brand-700">{L("All shows", "Todas las ferias")}</Link>, dl(R.shows))}>
          {showStats.length === 0 ? <p className="text-sm text-muted">{L("No shows in the last 12 months.", "Ninguna feria en los últimos 12 meses.")}</p> : (
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted"><tr><th className="py-1.5 font-medium">{L("Show", "Feria")}</th><th className="py-1.5 text-right font-medium">{L("Cost", "Costo")}</th><th className="py-1.5 text-right font-medium">Lead</th><th className="py-1.5 text-right font-medium">{L("Per lead", "Por lead")}</th><th className="py-1.5 text-right font-medium">{L("Followed up", "Recontactados")}</th><th className="py-1.5 text-right font-medium">{L("Clients", "Clientes")}</th></tr></thead>
              <tbody className="tabular divide-y divide-line">
                {showStats.map(({ s, leads, followed, clients, cost, cpl }) => (
                  <tr key={s.id}>
                    <td className="py-2"><Link href={`/shows/${s.id}`} className="hover:text-brand-700">{editionLabel(s)}</Link></td>
                    <td className="py-2 text-right">{usd(cost)}</td>
                    <td className="py-2 text-right">{leads}</td>
                    <td className="py-2 text-right">{cpl === null ? "—" : usd(cpl)}</td>
                    <td className={clsx("py-2 text-right", leads > 0 && followed / leads < 0.5 && s.starts_on < today ? "text-red-700" : "")}>{leads ? `${Math.round((followed / leads) * 100)}%` : "—"}</td>
                    <td className="py-2 text-right">{clients}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>
      <p className="text-xs text-muted">{L("Weekly detail per Account Executive, with Excel export: ", "Detalle semanal por vendedor, con exportación a Excel: ")}<Link href="/log" className="text-brand-700">{L("Weekly log", "Reporte semanal")}</Link></p>
    </div>
  );
}
