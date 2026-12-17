import { nf } from "@/lib/intl-cache";
import { loadTeamTerritory } from "@/lib/session";
import Link from "@/components/link";
import { editionLabel } from "@/lib/show-series";
import { ArrowRight, BarChart3, Building2, ClipboardList, Handshake, Inbox, Presentation, UserRoundSearch, Users, ShieldCheck } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import type { Profile } from "@/lib/session";
import { addDays, daysAgo, fmtDate, localDate, localDayStart, weekStart } from "@/lib/dates";
import { DEAL_STAGES, LEAD_SOURCES, label, normalizeStage } from "@/lib/picklists";
import { isVisit } from "@/lib/insights";
import { Badge, Card, Empty } from "@/components/ui";
import { applyUnassigned, assignedTo, sellsTerritory } from "@/lib/assignment";
import { DownloadReport } from "@/components/download-report";
import { combineReports, type Report, type ReportChart, type ReportColumn } from "@/lib/report";

/** A customer account with no logged call, visit or order in this many days counts as "not visited". */
const STALE_DAYS = 60;
/** A rep with nothing logged for this many days is flagged: either quiet, or not logging. */
const SILENT_DAYS = 5;

const usd = (n: number) => nf("es-PE", { style: "currency", currency: "PEN", maximumFractionDigits: 0 }).format(n);

/**
 * Home for admins, managers and leadership: supervise the team, not run a sales day.
 * Who logged what this week, who has overdue follow-ups, the pipeline, customers
 * nobody has visited, shows coming up and job changes. Reps keep My Day.
 */
export async function TeamHome({ me, lang }: { me: Profile; lang: "it" | "en" }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const supabase = await createClient();
  const today = localDate();
  const monday = weekStart(today);
  const from = localDayStart(monday);
  const todayStart = localDayStart(today);
  const staleCutoff = localDayStart(addDays(today, -STALE_DAYS));

  const monthStart = localDayStart(`${today.slice(0, 7)}-01`);
  // Follow-ups and customers count against the rep whose territory they're in, not whoever added them.
  const terr = await loadTeamTerritory();
  const [peopleRes, actsRes, stepsRes, tasksRes, dealsRes, customersRes, recentRes, showsRes, jobsRes, mineRes, newLeadsRes, unPeople, unAccounts] = await Promise.all([
    supabase.from("profiles").select("id, full_name, role, territory").eq("active", true).in("role", ["rep", "manager", "admin"]).order("full_name"),
    supabase.from("activities").select("owner_id, type, outcome").neq("type", "note").gte("occurred_at", from).limit(10000),
    supabase.from("contacts").select("owner_id, province, audience, companies!contacts_company_id_fkey(province)").is("deleted_at", null).lt("next_step_at", today).limit(10000),
    supabase.from("tasks").select("assignee_id").eq("status", "open").lt("due_at", todayStart).limit(10000),
    supabase.from("deals").select("stage, value, owner_id, closed_at").is("deleted_at", null).or(`stage.not.in.(won,lost),closed_at.gte.${from}`).limit(5000),
    supabase.from("companies").select("id, name, owner_id, province").eq("account_type", "customer").is("deleted_at", null).limit(5000),
    supabase.from("activities").select("company_id, owner_id, occurred_at, contacts(company_id)").neq("type", "note").gte("occurred_at", staleCutoff).limit(20000),
    supabase.from("trade_shows").select("id, name, starts_on, city, state").is("deleted_at", null).gte("starts_on", today).lte("starts_on", addDays(today, 60)).order("starts_on").limit(4),
    supabase.from("job_change_alerts").select("id", { count: "exact", head: true }).eq("status", "open"),
    supabase.from("contacts").select("id", { count: "exact", head: true }).eq("owner_id", me.id).is("deleted_at", null),
    // New business contacts this month and where they came from (website, shows, referrals...). Sales CRM only.
    supabase.from("contacts").select("lead_source, audience").is("deleted_at", null).gte("created_at", monthStart).limit(20000),
    // Records no rep covers yet (counts only).
    applyUnassigned(supabase.from("contacts").select("id", { count: "exact", head: true }).is("deleted_at", null), terr),
    applyUnassigned(supabase.from("companies").select("id", { count: "exact", head: true }).is("deleted_at", null), terr),
  ]);
  const unassigned = { people: unPeople.count ?? 0, accounts: unAccounts.count ?? 0 };
  const sources = new Map<string, number>();
  for (const c of newLeadsRes.data ?? []) {
    const k = c.lead_source ?? "";
    sources.set(k, (sources.get(k) ?? 0) + 1);
  }
  const sourceRows = [...sources.entries()].map(([k, n]) => ({ k, n })).sort((a, b) => b.n - a.n);

  // Reps only: managers and admins oversee and have nothing assigned.
  const people = (peopleRes.data ?? []).filter((p) => sellsTerritory(p));
  const acts = actsRes.data ?? [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const recent = (recentRes.data ?? []) as any[];
  const lastLog = new Map<string, string>();
  for (const a of recent) if ((lastLog.get(a.owner_id) ?? "") < a.occurred_at) lastLog.set(a.owner_id, a.occurred_at);
  const countBy = <T,>(rows: T[], key: (r: T) => string) => rows.reduce((m, r) => m.set(key(r), (m.get(key(r)) ?? 0) + 1), new Map<string, number>());
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const stepRep = ((stepsRes.data ?? []) as any[]).map((x) => assignedTo({ ...x, companyProvince: x.companies?.province }, terr) ?? "none");
  const overdue = countBy([...stepRep, ...(tasksRes.data ?? []).map((x) => x.assignee_id)], (x) => x);

  const allDeals = (dealsRes.data ?? []).map((d) => ({ ...d, value: Number(d.value ?? 0) }));
  const wonWeek = allDeals.filter((d) => d.stage === "won" && (d.closed_at ?? "") >= from);
  const rows = people.map((p) => {
    const mine = acts.filter((a) => a.owner_id === p.id);
    const last = lastLog.get(p.id) ?? null;
    return {
      ...p,
      calls: mine.filter((a) => a.type === "call").length,
      visits: mine.filter((a) => isVisit(a.type) || a.type === "meeting").length,
      // Deals, not orders: once a deal is won, orders go straight to customer service.
      won: wonWeek.filter((d) => d.owner_id === p.id).length,
      total: mine.length,
      overdue: overdue.get(p.id) ?? 0,
      silent: last ? (daysAgo(last) ?? 0) : null,
    };
  });
  const team = { calls: rows.reduce((s, r) => s + r.calls, 0), visits: rows.reduce((s, r) => s + r.visits, 0), won: wonWeek.length, wonValue: wonWeek.reduce((t, d) => t + d.value, 0), overdue: rows.reduce((s, r) => s + r.overdue, 0) + (overdue.get("none") ?? 0) };

  // Pipeline: open deals by stage.
  const deals = allDeals.filter((d) => d.stage !== "won" && d.stage !== "lost");
  const stages = DEAL_STAGES.filter((s) => s.open).map((s) => ({ ...s, n: deals.filter((d) => normalizeStage(d.stage) === s.value).length, v: deals.filter((d) => normalizeStage(d.stage) === s.value).reduce((t, d) => t + d.value, 0) }));
  const pipeTotal = stages.reduce((t, s) => t + s.v, 0);
  const maxV = Math.max(1, ...stages.map((s) => s.v));

  // Customers nobody has called or visited in STALE_DAYS days.
  const touched = new Set<string>();
  for (const a of recent) { if (a.company_id) touched.add(a.company_id); if (a.contacts?.company_id) touched.add(a.contacts.company_id); }
  const stale = (customersRes.data ?? []).filter((c) => !touched.has(c.id));
  const staleByOwner = countBy(stale, (c) => assignedTo(c, terr) ?? "none");
  const nameOf = (id: string) => (id === "none" ? L("Unassigned", "Sin asignar") : (peopleRes.data ?? []).find((p) => p.id === id)?.full_name ?? "—");
  const jobs = jobsRes.count ?? 0;
  const ownsRecords = (mineRes.count ?? 0) > 0;

  const tiles = [
    { label: L("Calls this week", "Llamadas esta semana"), n: team.calls },
    { label: L("Visits & meetings", "Visitas y reuniones"), n: team.visits },
    { label: L("Deals won this week", "Negocios ganados"), n: team.won, sub: team.won ? usd(team.wonValue) : undefined },
    { label: L("Overdue follow-ups", "Seguimientos vencidos"), n: team.overdue, warn: team.overdue > 0, sub: undefined as string | undefined },
  ];

  // Downloads: each block as Excel or PDF.
  const F = [`${L("Week of", "Semana del")} ${fmtDate(monday, lang)}`];
  const C = (label: string, kind?: ReportColumn["kind"]): ReportColumn => ({ label, kind });
  const one = (title: string, file: string, columns: ReportColumn[], rows: (string | number | null)[][], totals?: (string | number | null)[]): Report =>
    ({ title, file, filters: F, sheets: [{ name: title, columns, rows, totals }] });
  const R = {
    tiles: one(L("Team this week", "El equipo esta semana"), "team-today-totals", [C(L("Measure", "Medida")), C(L("Value", "Valor"), "num")],
      [...tiles.map((t) => [t.label, t.n]), [L("Won value ($)", "Valor ganado (S/)"), team.wonValue]]),
    reps: one(L("Each AE this week", "Cada vendedor esta semana"), "team-today-reps",
      [C(L("AE", "Vend.")), C(L("Calls", "Llamadas"), "num"), C(L("Visits & meetings", "Visitas y reuniones"), "num"), C(L("Deals won", "Ganados"), "num"), C(L("Overdue", "Vencidos"), "num"), C(L("Days since last log", "Días desde el último"), "num")],
      rows.map((r) => [r.full_name, r.calls, r.visits, r.won, r.overdue, r.silent]),
      [L("Total", "Total"), team.calls, team.visits, team.won, rows.reduce((a, r) => a + r.overdue, 0), null]),
    pipeline: one(L("Open pipeline", "Pipeline abierto"), "team-today-pipeline", [C(L("Stage", "Etapa")), C(L("Deals", "Negocios"), "num"), C(L("Value", "Valor"), "money")],
      stages.map((s) => [s[lang], s.n, s.v]), [L("Total", "Total"), deals.length, pipeTotal]),
    stale: { title: L("Customers not visited", "Clientes sin seguimiento"), file: "team-today-customers-not-visited", filters: [...F, L(`No call or visit in ${STALE_DAYS} days`, `Ninguna llamada o visita hace ${STALE_DAYS} días`)], sheets: [
      { name: L("By AE", "Por vendedor"), columns: [C(L("AE", "Vend.")), C(L("Customers", "Clientes"), "num")], rows: [...staleByOwner.entries()].sort((a, b) => b[1] - a[1]).map(([id, n]) => [nameOf(id), n]) },
      { name: L("Customers", "Clientes"), columns: [C(L("Customer", "Cliente")), C(L("State", "Estado")), C(L("AE", "Vend."))],
        rows: stale.map((c) => [c.name, c.province ?? "", nameOf(assignedTo(c, terr) ?? "none")]).sort((a, b) => String(a[2]).localeCompare(String(b[2])) || String(a[0]).localeCompare(String(b[0]))) },
    ] } as Report,
    unassigned: one(L("Unassigned", "Sin asignar"), "team-today-unassigned", [C(L("What", "Qué")), C(L("Count", "Número"), "num")],
      [[L("Companies with no AE", "Empresas sin vendedor"), unassigned.accounts], [L("Contacts with no AE", "Contactos sin vendedor"), unassigned.people], [L("with an overdue follow-up", "con seguimiento vencido"), overdue.get("none") ?? 0]]),
    sources: { ...one(L("New people this month", "Contactos nuevos este mes"), "team-today-new-people", [C(L("Source", "Fuente")), C(L("New contacts", "Contactos nuevos"), "num")],
      sourceRows.map((r) => [label(LEAD_SOURCES, r.k, lang) || L("Not recorded", "No indicada"), r.n]),
      [L("Total", "Total"), sourceRows.reduce((a, r) => a + r.n, 0)]), filters: [`${L("Month", "Mes")}: ${today.slice(0, 7)}`] },
    shows: one(L("Shows in the next 60 days", "Ferias en los próximos 60 días"), "team-today-shows", [C(L("Show", "Feria")), C(L("Starts", "Inicio")), C(L("Where", "Dónde"))],
      (showsRes.data ?? []).map((s) => [editionLabel(s), s.starts_on, [s.city, s.state].filter(Boolean).join(", ")])),
  };
  const chart = (r: Report, ...charts: ReportChart[]) => { r.sheets[0].charts = charts; };
  chart(R.reps, { type: "bar", values: [1, 2], stacked: true, title: L("Calls, visits and meetings this week", "Llamadas, visitas y reuniones esta semana") });
  chart(R.pipeline, { type: "bar", values: [2], keepOrder: true, title: L("Open value by stage", "Valor abierto por etapa") });
  const whole = combineReports(`${L("Team today", "El equipo hoy")} · ${fmtDate(today, lang)}`, "team-today", [R.tiles, R.reps, R.pipeline, R.stale, R.unassigned, R.sources, R.shows]);
  const dl = (r: Report) => <DownloadReport lang={lang} report={r} />;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{L("Team today", "El equipo hoy")}</h1>
          <p className="text-sm text-muted">{L(`Week of ${fmtDate(monday, lang)}. What the team did, what is late, and where to look.`, `Semana del ${fmtDate(monday, lang)}. Qué hizo el equipo, qué está atrasado y dónde mirar.`)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
        <DownloadReport lang={lang} report={whole} big label={L("Download all", "Descargar todo")} />
        {me.role !== "viewer" && (
          <div className="flex rounded-lg border border-line bg-white p-0.5 text-xs">
            <span className="rounded-md bg-brand-600 px-2.5 py-1.5 font-medium text-white">{L("Team", "Equipo")}</span>
            <Link href="/?view=mine" className="rounded-md px-2.5 py-1.5 text-stone-600 hover:text-ink" title={ownsRecords ? undefined : L("You own no contacts yet", "Aún no tienes contactos propios")}>{L("My day", "Mi día")}</Link>
          </div>
        )}
        </div>
      </div>

      <div className="-mb-3 flex justify-end">{dl(R.tiles)}</div>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {tiles.map((t) => (
          <div key={t.label} className="rounded-2xl border border-line bg-white px-4 py-3">
            <dt className="text-xs text-muted">{t.label}</dt>
            <dd className={`tabular text-2xl font-semibold ${t.warn ? "text-red-700" : ""}`}>{t.n}</dd>
            {t.sub && <dd className="tabular text-xs text-muted">{t.sub}</dd>}
          </div>
        ))}
      </dl>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3 [&>*]:min-w-0">
        <div className="space-y-5 lg:col-span-2">
          <Card title={<span className="flex items-center gap-2"><Users size={15} className="text-brand-600" /> {L("Each AE this week", "Cada vendedor esta semana")}</span>} action={<span className="flex items-center gap-2"><Link href="/log?rep=all" className="text-xs text-brand-700">{L("Team week", "Semana del equipo")} →</Link>{dl(R.reps)}</span>}>
            {rows.length ? (
              <div className="-mx-1 overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-left text-xs text-muted">
                    <tr><th className="px-1 py-1 font-normal">{L("AE", "Vend.")}</th><th className="px-1 py-1 text-right font-normal">{L("Calls", "Llam.")}</th><th className="px-1 py-1 text-right font-normal">{L("Visits", "Visitas")}</th><th className="px-1 py-1 text-right font-normal">{L("Deals won", "Ganados")}</th><th className="px-1 py-1 text-right font-normal">{L("Overdue", "Vencidos")}</th><th className="px-1 py-1 text-right font-normal">{L("Last log", "Último")}</th></tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {rows.map((r) => (
                      <tr key={r.id}>
                        <td className="px-1 py-2"><Link href={`/?rep=${r.id}`} className="font-medium hover:text-brand-700">{r.full_name}</Link></td>
                        <td className="tabular px-1 py-2 text-right">{r.calls}</td>
                        <td className="tabular px-1 py-2 text-right">{r.visits}</td>
                        <td className="tabular px-1 py-2 text-right">{r.won}</td>
                        <td className="tabular px-1 py-2 text-right">{r.overdue ? <Link href={`/contacts?assigned=${r.id}&next=overdue`}><Badge tone="red">{r.overdue}</Badge></Link> : 0}</td>
                        <td className="tabular px-1 py-2 text-right text-xs">{r.silent === null ? <Badge tone="amber">{L("never", "nunca")}</Badge> : r.silent >= SILENT_DAYS ? <Badge tone="amber">{L(`${r.silent}d ago`, `hace ${r.silent} d`)}</Badge> : <span className="text-muted">{r.silent === 0 ? L("today", "hoy") : L(`${r.silent}d ago`, `hace ${r.silent} d`)}</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="mt-2 px-1 text-xs text-muted">{L(`Amber = nothing logged for ${SILENT_DAYS}+ days. Account Executives who prefer their Friday spreadsheet can upload it on the Weekly log page.`, `Ámbar = nada registrado hace ${SILENT_DAYS}+ días. Quien prefiera el Excel del viernes puede subirlo en la página Reportes.`)}</p>
              </div>
            ) : <Empty>{L("No Account Executives yet. Add them on the Team page.", "Aún no hay vendedores. Agrégalos en la página Equipo.")}</Empty>}
          </Card>

          <Card title={<span className="flex items-center gap-2"><Handshake size={15} className="text-brand-600" /> {L("Open pipeline", "Pipeline abierto")} <span className="tabular text-sm font-normal text-muted">{usd(pipeTotal)}</span></span>} action={<span className="flex items-center gap-2"><Link href="/deals" className="text-xs text-brand-700">{L("Deals", "Negocios")} →</Link>{dl(R.pipeline)}</span>}>
            {deals.length ? (
              <ul className="space-y-2">
                {stages.map((s) => (
                  <li key={s.value} className="grid grid-cols-[8rem_1fr_auto] items-center gap-3 text-sm">
                    <span className="truncate">{s[lang]} <span className="text-xs text-muted">({s.n})</span></span>
                    <span className="h-2 overflow-hidden rounded-full bg-stone-100"><span className="block h-full bg-brand-500" style={{ width: `${(s.v / maxV) * 100}%` }} /></span>
                    <span className="tabular text-xs text-muted">{usd(s.v)}</span>
                  </li>
                ))}
              </ul>
            ) : <Empty>{L("No open deals yet.", "Ningún negocio abierto.")}</Empty>}
          </Card>

          <Card title={<span className="flex items-center gap-2"><Building2 size={15} className="text-amber-600" /> {L("Customers not visited", "Clientes sin seguimiento")} {stale.length > 0 && <Badge tone="amber">{stale.length}</Badge>}</span>} action={dl(R.stale)}>
            <p className="-mt-1 mb-2 text-xs text-muted">{L(`Customer accounts with no call or visit logged in ${STALE_DAYS} days, by the Account Executive whose territory they're in.`, `Clientes sin llamadas ni visitas registradas hace ${STALE_DAYS} días, por vendedor de la zona.`)}</p>
            {stale.length ? (
              <div className="flex flex-wrap gap-2">
                {Array.from(staleByOwner.entries()).sort((a, b) => b[1] - a[1]).map(([id, n]) => (
                  <Link key={id} href={`/companies?assigned=${id}&type=customer&sort=quiet`} className="rounded-full border border-line bg-white px-3 py-1 text-xs hover:border-brand-500/40">{nameOf(id).split(" ")[0]} <b className="tabular">{n}</b></Link>
                ))}
              </div>
            ) : <Empty>{L("Every customer has been contacted recently.", "Todos los clientes fueron contactados recientemente.")}</Empty>}
          </Card>
        </div>

        <div className="space-y-5">
          <Card title={L("Look closer", "Profundizar")}>
            <ul className="space-y-1 text-sm">
              {[
                { href: "/insights", icon: BarChart3, text: L("Full dashboard: trends, win rate, territories", "Dashboard completo: tendencia, cierres, zonas") },
                { href: "/log?rep=all", icon: ClipboardList, text: L("Team week: what each Account Executive did and plans", "Semana del equipo por vendedor") },
                { href: "/data-health?who=team", icon: ShieldCheck, text: L("Data health: records to fix, per Account Executive", "Calidad de datos: contactos por corregir, por vendedor") },
                ...(jobs ? [{ href: "/contacts?alerts=1", icon: UserRoundSearch, text: L(`${jobs} job changes to confirm`, `${jobs} cambios de trabajo por confirmar`) }] : []),
              ].map((x) => (
                <li key={x.href}>
                  <Link href={x.href} className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-stone-50">
                    <x.icon size={16} className="text-brand-600" /><span className="flex-1">{x.text}</span><ArrowRight size={14} className="text-stone-300" />
                  </Link>
                </li>
              ))}
            </ul>
          </Card>

          <Card title={<span className="flex items-center gap-2"><Users size={15} className="text-amber-600" /> {L("Unassigned", "Sin asignar")} {(unassigned.people + unassigned.accounts) > 0 && <Badge tone="amber">{unassigned.people + unassigned.accounts}</Badge>}</span>} action={dl(R.unassigned)}>
            <p className="-mt-1 mb-2 text-xs text-muted">{L("Nobody follows these up yet: they have no state, or a state no Account Executive covers. Add the state, or pick an Account Executive in the list.", "Nadie los sigue aún: no tienen departamento, o el departamento no tiene vendedor. Agrega el departamento o elige un vendedor en la lista.")}</p>
            <ul className="space-y-1 text-sm">
              <li><Link href="/companies?assigned=none" className="flex items-center gap-2 hover:text-brand-700"><span className="flex-1">{L("Companies with no AE", "Empresas sin vendedor")}</span><b className="tabular">{unassigned.accounts}</b></Link></li>
              <li><Link href="/contacts?assigned=none" className="flex items-center gap-2 hover:text-brand-700"><span className="flex-1">{L("Contacts with no AE", "Contactos sin vendedor")}</span><b className="tabular">{unassigned.people}</b></Link></li>
              {(overdue.get("none") ?? 0) > 0 && <li><Link href="/contacts?assigned=none&next=overdue" className="flex items-center gap-2 text-red-700"><span className="flex-1">{L("with an overdue follow-up", "con seguimiento vencido")}</span><b className="tabular">{overdue.get("none")}</b></Link></li>}
              <li><Link href="/territories" className="text-xs text-brand-700">{L("Give states to AEs", "Asignar departamentos")} →</Link></li>
            </ul>
          </Card>

          <Card title={<span className="flex items-center gap-2"><Inbox size={15} className="text-brand-600" /> {L("New people this month", "Contactos nuevos este mes")}</span>} action={dl(R.sources)}>
            {sourceRows.length ? (
              <ul className="space-y-1.5 text-sm">
                {sourceRows.map((r) => (
                  <li key={r.k || "none"}>
                    <Link href={`/contacts?${r.k ? `source=${r.k}&` : ""}added=${today.slice(0, 7)}`} className="flex items-center gap-2 hover:text-brand-700">
                      <span className="min-w-0 flex-1 truncate">{label(LEAD_SOURCES, r.k, lang) || L("Not recorded", "No indicada")}</span>
                                            <b className="tabular w-8 text-right">{r.n}</b>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-muted">{L("No new people yet this month.", "Aún ningún contacto nuevo este mes.")}</p>}
          </Card>

          <Card title={<span className="flex items-center gap-2"><Presentation size={15} className="text-brand-600" /> {L("Shows in the next 60 days", "Ferias en los próximos 60 días")}</span>} action={dl(R.shows)}>
            {(showsRes.data ?? []).length ? (
              <ul className="space-y-2">
                {(showsRes.data ?? []).map((s) => (
                  <li key={s.id}>
                    <Link href={`/shows/${s.id}`} className="block hover:text-brand-700">
                      <p className="truncate text-sm font-medium">{editionLabel(s)}</p>
                      <p className="truncate text-xs text-muted">{fmtDate(s.starts_on, lang)} · {[s.city, s.state].filter(Boolean).join(", ")}</p>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-muted">{L("No shows coming up.", "Ninguna feria próxima.")}</p>}
          </Card>

          <p className="px-1 text-xs text-muted">{L("Which numbers matter is the sales manager's call: tell the CRM admin which ones to add or drop here.", "Qué números cuentan lo decide la dirección comercial: indica al administrador del CRM qué agregar o quitar aquí.")}</p>
        </div>
      </div>
    </div>
  );
}
