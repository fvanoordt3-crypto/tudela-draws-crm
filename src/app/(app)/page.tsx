import { EVENT_ALERT_DAYS, SMALL_TEAM } from "@/lib/business";
import { loadDataHealth, isMine } from "@/lib/data-health.server";
import { countIssues, ISSUE_ORDER, ISSUE_TEXT } from "@/lib/data-health";
import { dtf } from "@/lib/intl-cache";
import { Suspense } from "react";
import { editionLabel } from "@/lib/show-series";
import Link from "@/components/link";
import { AlertTriangle, Building2, CalendarClock, Clock, Handshake, Hourglass, MailX, Navigation, Presentation, RefreshCw, UserRoundSearch, Users } from "lucide-react";
import { reorderStatus } from "@/lib/deals";
import { createClient } from "@/lib/supabase/server";
import { getT, getTz, isManager, requireProfile, type Profile, loadTeamTerritory } from "@/lib/session";
import { addDays, daysAgo, fmtDate, fmtTime, localDate, localDayStart } from "@/lib/dates";
import { Badge, Card, Empty } from "@/components/ui";
import { LogCall } from "@/components/log-call";
import { InstallApp } from "@/components/install-app";
import { TaskCheck } from "@/components/task-check";
import { TaskMenu } from "@/components/task-menu";
import { VisitDone } from "@/components/visit-done";
import { googleRouteUrl } from "@/lib/route";
import { dayRouteStops } from "@/lib/plan-day";
import { SetupChecklist } from "@/components/setup-checklist";
import { PeriodPicker } from "@/components/period-picker";
import { ClearFilters } from "@/components/clear-filters";
import { parsePeriod, pickerYears, shortPeriod } from "@/lib/period";
import { TeamHome } from "./team-home";
import { MyCalendar } from "@/components/my-calendar";
import { assignedOr, sellsTerritory } from "@/lib/assignment";
import { DownloadReport } from "@/components/download-report";
import { TierPicker } from "@/components/tier-picker";
import { MIN_RHYTHM_DAYS, byUrgency, daysLate, isDue, rhythmDays } from "@/lib/keep-in-touch";
import { combineReports, type Report, type ReportChart, type ReportColumn } from "@/lib/report";

export const dynamic = "force-dynamic";

/**
 * Keep-in-touch rhythm (14 Dec): an account shows up once its tier's gap has passed (A 30, B 60, C 90, D 120 days;
 * no tier = 30, the old fixed rule). People follow their company's tier. See src/lib/keep-in-touch.ts.
 */
const QUIET_DAYS = MIN_RHYTHM_DAYS;

/** Activity types counted as calls and as visits in "My activity". */
const VISIT_TYPES: Record<string, string[]> = { call: ["call"], visit: ["visit", "meeting", "ride_along"] };

interface DayItem {
  key: string;
  when: string | null; // ISO time for tasks, null for date-only next steps
  title: string;
  contactId: string | null;
  contactName: string | null;
  company: string | null;
  taskId?: string;
  kind?: string;
  date?: string;
  dealId?: string;
  companyId?: string | null;
}

export default async function MyDay({ searchParams }: { searchParams: Promise<{ range?: string; welcome?: string; view?: string; rep?: string; week?: string; cv?: string }> }) {
  const viewer = await requireProfile();
  const { t, lang } = await getT();
  const tz = await getTz();
  const sp = await searchParams;
  // Admins, managers and leadership supervise: their home is the team view. "My own accounts" opens this page for their own records.
  // From Team today a manager opens one person's My day (?rep=<id>): the same page, scoped to that person.
  // Tudela is two people (SMALL_TEAM): no team panel, everyone works the whole business from Hoy.
  const supervisor = !SMALL_TEAM && (isManager(viewer) || viewer.role === "viewer");
  const supabase = await createClient();
  let me: Profile = viewer;
  if (isManager(viewer) && sp.rep && sp.rep !== viewer.id) {
    const { data: other } = await supabase.from("profiles").select("*").eq("id", sp.rep).maybeSingle();
    if (other) me = other as Profile;
  }
  const otherPerson = me.id !== viewer.id;
  if (supervisor && !otherPerson && (sp.view !== "mine" || viewer.role === "viewer")) return <TeamHome me={viewer} lang={lang === "it" ? "it" : "en"} />;

  const today = localDate(new Date(), tz);
  const todayStart = localDayStart(today, tz);
  const tomorrowStart = localDayStart(addDays(today, 1), tz);
  // "My activity" covers this week by default; ?range= picks a month (2026-11) or a year (2026) instead.
  const per = parsePeriod(sp.range, "week", today);

  const quietCutoff = new Date(Date.now() - QUIET_DAYS * 86400000).toISOString();
  // Reps work their territory: people and accounts in their states (plus ones they added where no rep covers the state).
  // Admins and managers have nothing assigned; their "My own accounts" view shows what they added themselves.
  const terr = await loadTeamTerritory();
  const healthP = loadDataHealth(terr);
  const byTerritory = sellsTerritory(me);
  const territoryOr = assignedOr(me.id, terr);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const scope = (q: any, table?: string): any =>
    SMALL_TEAM ? q : byTerritory ? q.or(territoryOr, table ? { referencedTable: table } : undefined) : q.eq(table ? `${table}.owner_id` : "owner_id", me.id);
  const listScope = SMALL_TEAM ? "assigned=all" : byTerritory ? "assigned=me" : "owner=me";
  const [tasksRes, stepsRes, mineRes, myActsRes, teamActsRes, repsRes, alertsRes, conflictsRes, quietRes, showsRes, dealsRes, ordersRes, myCustomersRes, myTieredRes] = await Promise.all([
    supabase.from("tasks").select("id, title, kind, due_at, contact_id, company_id, contacts(full_name, company_name, city, province), companies(name, address, city, province)").eq("assignee_id", me.id).eq("status", "open").lt("due_at", tomorrowStart).order("due_at"),
    scope(supabase.from("contacts").select("id, full_name, company_name, next_step, next_step_at")).is("deleted_at", null).lte("next_step_at", today).order("next_step_at"),
    scope(supabase.from("contacts").select("id, status, email, email_status, phone, mobile, next_step_at, created_at")).is("deleted_at", null),
    // Counts, not rows: a whole year of team activity is more than one page of results.
    Promise.all(["call", "visit"].map((k) => supabase.from("activities").select("id", { count: "exact", head: true }).eq("owner_id", me.id).in("type", VISIT_TYPES[k]).gte("occurred_at", per.fromIso).lt("occurred_at", per.toIso))),
    // Team average = reps only (managers and admins supervise and don't log their own sales).
    Promise.all(["call", "visit"].map((k) => supabase.from("activities").select("id, profiles!activities_owner_id_fkey!inner(role)", { count: "exact", head: true }).eq("profiles.role", "rep").in("type", VISIT_TYPES[k]).gte("occurred_at", per.fromIso).lt("occurred_at", per.toIso))),
    supabase.from("profiles").select("id").eq("active", true).eq("role", "rep"),
    scope(supabase.from("job_change_alerts").select("id, contact_id, detail, contacts!inner(full_name, owner_id, province)").eq("status", "open"), "contacts"),
    supabase.from("ownership_conflicts").select("id").eq("status", "open").or(`claimed_by.eq.${me.id},current_owner.eq.${me.id}`),
    // Clients and warm leads nobody has talked to in a while, oldest first, unless a follow-up is already planned.
    // Fetched with the shortest rhythm, then each person is checked against their company's tier below.
    scope(supabase.from("contacts").select("id, full_name, company_name, status, last_contacted_at, companies!contacts_company_id_fkey(tier)")).is("deleted_at", null)
      .in("status", ["client", "lead"]).is("next_step_at", null).or(`last_contacted_at.lt.${quietCutoff},last_contacted_at.is.null`)
      .order("last_contacted_at", { ascending: true, nullsFirst: true }).limit(500),
    supabase.from("trade_shows").select("id, name, starts_on, ends_on, city, state").is("deleted_at", null).gte("starts_on", addDays(today, -7)).lte("starts_on", addDays(today, SMALL_TEAM ? EVENT_ALERT_DAYS : 45)).order("starts_on").limit(5),
    supabase.from("deals").select("id, name, next_step, next_step_at, contact_id, contacts(full_name), companies!deals_company_id_fkey(name)").eq("owner_id", me.id).is("deleted_at", null).not("stage", "in", "(won,lost)").lte("next_step_at", today),
    // A year of my clients' orders, to spot who is due to reorder.
    scope(supabase.from("activities").select("occurred_at, contact_id, contacts!inner(full_name, company_name, owner_id, province)").eq("outcome", "order"), "contacts").gte("occurred_at", addDays(today, -365)).limit(2000),
    // My customer accounts, with their last touch (logged on the account or on one of its people) and open follow-ups.
    // Most reps' books are accounts with no named buyer yet, so the people-only list above misses them.
    scope(supabase.from("companies").select("id, name, city, province, tier, custom, contacts(last_contacted_at, deleted_at), activities(occurred_at), tasks(status)"))
      .eq("account_type", "customer").is("deleted_at", null)
      .order("occurred_at", { referencedTable: "activities", ascending: false }).limit(1, { referencedTable: "activities" }).limit(500),
    // Prospects (or any other account) a rep has given a tier: they get the same keep-in-touch rhythm.
    scope(supabase.from("companies").select("id, name, city, province, tier, custom, contacts(last_contacted_at, deleted_at), activities(occurred_at), tasks(status)"))
      .neq("account_type", "customer").not("tier", "is", null).is("deleted_at", null)
      .order("occurred_at", { referencedTable: "activities", ascending: false }).limit(1, { referencedTable: "activities" }).limit(500),
  ]);

  type TaskRow = { id: string; title: string; kind: string; due_at: string | null; contact_id: string | null; company_id: string | null; contacts: { full_name: string; company_name: string | null; city: string | null; province: string | null } | null; companies: { name: string; address: string | null; city: string | null; province: string | null } | null };
  const tasks = (tasksRes.data ?? []) as unknown as TaskRow[];
  const steps = (stepsRes.data ?? []) as { id: string; full_name: string; company_name: string | null; next_step: string | null; next_step_at: string }[];
  const items: DayItem[] = [
    ...tasks.map((x) => ({ key: "t" + x.id, taskId: x.id, kind: x.kind, when: x.due_at, title: x.title, contactId: x.contact_id, contactName: x.contacts?.full_name ?? null, company: x.contacts?.company_name ?? x.companies?.name ?? null, companyId: x.company_id })),
    ...steps.map((c) => ({ key: "c" + c.id, when: null, date: c.next_step_at as string, title: c.next_step || t.nextStep, contactId: c.id, contactName: c.full_name, company: c.company_name })),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ...((dealsRes.data ?? []) as any[]).map((d) => ({ key: "d" + d.id, dealId: d.id, when: null, date: d.next_step_at as string, title: `${d.name}: ${d.next_step || t.nextStep}`, contactId: d.contact_id, contactName: d.contacts?.full_name ?? null, company: d.companies?.name ?? null })),
  ];
  // Reorders due: clients whose usual gap between orders has passed.
  const byContact = new Map<string, { name: string; company: string | null; dates: string[] }>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const o of (ordersRes.data ?? []) as any[]) {
    const e = byContact.get(o.contact_id) ?? { name: o.contacts?.full_name ?? "", company: o.contacts?.company_name ?? null, dates: [] as string[] };
    e.dates.push(o.occurred_at);
    byContact.set(o.contact_id, e);
  }
  const reorders = Array.from(byContact.entries())
    .map(([id, e]) => ({ id, ...e, r: reorderStatus(e.dates, today) }))
    .filter((x) => x.r && x.r.dueIn <= 3)
    .sort((a, b) => a.r!.dueIn - b.r!.dueIn);
  // "Drive this route": today's planned visits, in time order, as one Google Maps link (free, no key; Maps starts from where you are).
  const todaysVisits = tasks.filter((x) => x.kind === "visit" && x.due_at && x.due_at >= todayStart);
  const routeUrl = todaysVisits.length ? googleRouteUrl(dayRouteStops(todaysVisits.map((x) => ({
    title: x.title, due_at: x.due_at,
    name: x.companies?.name ?? x.contacts?.company_name ?? x.contacts?.full_name ?? null,
    address: x.companies?.address ?? null,
    city: x.companies?.city ?? x.contacts?.city ?? null,
    state: x.companies?.province ?? x.contacts?.province ?? null,
  })))) : null;
  const routeStopsN = routeUrl ? (new URL(routeUrl).searchParams.get("waypoints")?.split("|").length ?? 0) + 1 : 0;
  const isOverdue = (i: DayItem) => (i.when ? i.when < todayStart : (i.date ?? today) < today);
  const todayItems = items.filter((i) => !isOverdue(i)).sort((a, b) => (a.when ?? "9").localeCompare(b.when ?? "9"));
  const overdueItems = items.filter(isOverdue).sort((a, b) => (a.when ?? a.date ?? "").localeCompare(b.when ?? b.date ?? ""));

  const mine = (mineRes.data ?? []) as { id: string; status: string; email: string | null; email_status: string; phone: string | null; mobile: string | null; next_step_at: string | null; created_at: string }[];
  // Data health: my people (assigned to me or added by me) and what each needs fixing (16 Dec).
  const dh = await healthP;
  const myHealthRows = dh.rows.filter((r) => isMine(r, me.id));
  const myHealthIds = new Set(myHealthRows.map((r) => r.id));
  const healthCounts = countIssues(dh.found, myHealthIds);
  const toFix = myHealthRows.filter((r) => dh.found.has(r.id)).length;
  const healthy = myHealthRows.length - toFix;
  const health = myHealthRows.length ? Math.round((healthy / myHealthRows.length) * 100) : 0;
  const topIssues = ISSUE_ORDER.filter((k) => healthCounts[k] > 0).slice(0, 5);
  const badEmails = mine.filter((c) => ["invalid", "bounced"].includes(c.email_status)).length;
  const noNext = mine.filter((c) => !c.next_step_at && !["not_interested", "former_client"].includes(c.status)).length;
  const newInPeriod = mine.filter((c) => c.created_at >= per.fromIso && c.created_at < per.toIso).length;

  const [myCalls, myVisits] = myActsRes.map((r) => r.count ?? 0);
  const [teamCalls, teamVisits] = teamActsRes.map((r) => r.count ?? 0);
  const reps = Math.max(1, repsRes.data?.length ?? 1);
  const week = [
    { label: t.calls, mine: myCalls, avg: SMALL_TEAM ? null : teamCalls / reps },
    { label: t.visits, mine: myVisits, avg: SMALL_TEAM ? null : teamVisits / reps },
    { label: t.newContacts, mine: newInPeriod, avg: null as number | null },
  ];

  // Accounts past their tier's rhythm and with no open follow-up: tier A first, then most days late, then biggest 2026 buyers.
  const nowDate = new Date();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const quietAccounts = ([...(myCustomersRes.data ?? []), ...(myTieredRes.data ?? [])] as any[])
    .map((c) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const touches = [...(c.contacts ?? []).filter((p: any) => !p.deleted_at).map((p: any) => p.last_contacted_at), c.activities?.[0]?.occurred_at].filter(Boolean).sort();
      const last = (touches.pop() as string | undefined) ?? null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const planned = (c.tasks ?? []).some((x: any) => x.status === "open");
      return { id: c.id as string, name: c.name as string, place: [c.city, c.province].filter(Boolean).join(", "), last, planned, tier: (c.tier as string | null) ?? null, orders: Number(c.custom?.orders_2026 ?? 0) || 0 };
    })
    .filter((c) => !c.planned && isDue(c.last, c.tier, nowDate))
    .sort((a, b) => byUrgency<{ tier: unknown; last: string | null }>(nowDate)(a, b) || b.orders - a.orders);
  // People (clients, warm leads) past their company's rhythm.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const quietPeople = ((quietRes.data ?? []) as any[])
    .map((c) => ({ id: c.id as string, full_name: c.full_name as string, company_name: c.company_name as string | null, last_contacted_at: c.last_contacted_at as string | null, last: c.last_contacted_at as string | null, tier: (c.companies?.tier as string | null) ?? null }))
    .filter((c) => isDue(c.last, c.tier, nowDate))
    .sort(byUrgency(nowDate));
  const quietCount = quietPeople.length;

  // Who is linked to each upcoming event (organizer, participant...) and who we met there before: shown on the card.
  const showIds = (showsRes.data ?? []).map((x: { id: string }) => x.id);
  const linkRes = showIds.length ? await supabase.from("event_contacts").select("trade_show_id, role, contacts(id, full_name)").in("trade_show_id", showIds) : { data: [] };
  const ROLE_ES: Record<string, string> = { organizer: "organiza", participant: "participa", sponsor: "auspicia", invited: "invitado" };
  const linksBy = new Map<string, { id: string; name: string; role: string }[]>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const l of (linkRes.data ?? []) as any[]) if (l.contacts) linksBy.set(l.trade_show_id, [...(linksBy.get(l.trade_show_id) ?? []), { id: l.contacts.id, name: l.contacts.full_name, role: lang === "it" ? ROLE_ES[l.role] ?? l.role : l.role }]);
  const jobAlerts = alertsRes.data?.length ?? 0;
  const conflicts = conflictsRes.data?.length ?? 0;
  const alerts = [
    { n: badEmails, show: badEmails > 0, text: t.bouncedAlert, href: `/contacts?${listScope}&email=bad`, icon: MailX },
    { n: jobAlerts, show: jobAlerts > 0, text: t.jobChanges, href: `/contacts?${listScope}&alerts=1`, icon: UserRoundSearch },
    { n: conflicts, show: conflicts > 0 && me.role === "admin", text: t.conflicts, href: "/team#conflicts", icon: Users },
    { n: noNext, show: noNext > 0, text: t.noNextStep, href: `/contacts?${listScope}&next=none`, icon: AlertTriangle },
  ].filter((a) => a.show);

  const { data: peopleRows } = await supabase.from("profiles").select("id, full_name").eq("active", true).neq("role", "viewer").order("full_name");
  const peopleList = peopleRows ?? [];
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  // Short strip at the top: the same things the bell counts, one tap to each list.
  const quietN = quietCount + quietAccounts.length;
  const strip = [
    { n: overdueItems.length, text: L("overdue", "atrasado"), href: "#overdue", icon: Clock, tone: "bg-red-50 text-red-800 border-red-200" },
    { n: todayItems.length, text: L("due today", "para hoy"), href: "#today", icon: CalendarClock, tone: "bg-amber-50 text-amber-900 border-amber-200" },
    ...alerts.map((a) => ({ n: a.n, text: a.text, href: a.href, icon: a.icon, tone: "bg-white text-stone-700 border-line" })),
    { n: quietN, text: L("to keep in touch", "por contactar"), href: quietAccounts.length ? "#keep-in-touch" : "#quiet", icon: Hourglass, tone: "bg-white text-stone-700 border-line" },
  ].filter((x) => x.n > 0);
  const hour = Number(dtf("en-US", { timeZone: tz, hour: "numeric", hourCycle: "h23" }).format(new Date()));
  const greeting = lang === "it" ? (hour < 13 ? "Buenos días" : hour < 18 ? "Buenas tardes" : "Buenas noches") : hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const dateLabel = dtf(lang === "it" ? "es-PE" : "en-US", { weekday: "long", day: "numeric", month: "long", timeZone: tz }).format(new Date());

  const Row = ({ i }: { i: DayItem }) => (
    <li className="flex items-center gap-3 py-2.5">
      {i.taskId ? <TaskCheck id={i.taskId} title={t.done} /> : <span className="h-5 w-5 shrink-0 rounded-full border border-dashed border-stone-300" />}
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{i.title}</p>
        <p className="truncate text-xs text-muted">
          {i.contactId ? <Link href={`/contacts/${i.contactId}`} className="hover:text-brand-700">{i.contactName}</Link> : null}
          {i.company ? (i.contactId ? ` · ${i.company}` : i.companyId ? <Link href={`/companies/${i.companyId}`} className="hover:text-brand-700">{i.company}</Link> : i.company) : ""}
        </p>
      </div>
      <span className="tabular shrink-0 text-xs text-muted">{i.when ? (i.when < todayStart ? fmtDate(i.when, lang, tz) : fmtTime(i.when, lang, tz)) : i.date && i.date < today ? fmtDate(i.date, lang) : ""}</span>
      {i.taskId && !otherPerson && <TaskMenu id={i.taskId} lang={lang === "it" ? "it" : "en"} />}
      {i.taskId && i.kind === "visit" ? <VisitDone taskId={i.taskId} lang={lang === "it" ? "it" : "en"} /> : i.dealId ? <Link href="/deals" className="shrink-0 text-brand-600" title={L("Open deals", "Abrir negocios")}><Handshake size={16} /></Link> : i.contactId ? <LogCall contactId={i.contactId} compact /> : i.companyId ? <LogCall companyId={i.companyId} compact /> : null}
    </li>
  );

  // Downloads: each list as Excel or PDF. Only what this person sees on screen (their own scope).
  const who = otherPerson ? me.full_name : L("me", "yo");
  const C = (label: string, kind?: ReportColumn["kind"]): ReportColumn => ({ label, kind });
  const one = (title: string, file: string, columns: ReportColumn[], rows: (string | number | null)[][], filters: string[] = []): Report =>
    ({ title: `${title} · ${otherPerson ? me.full_name : fmtDate(today, lang)}`, file: `my-day-${file}`, filters: [`${L("Person", "Persona")}: ${who}`, ...filters], sheets: [{ name: title, columns, rows }] });
  const itemCols = [C(L("To do", "Por hacer")), C(L("Contact", "Contacto")), C(L("Company", "Empresa")), C(L("When", "Cuándo"))];
  const itemRow = (i: DayItem) => [i.title, i.contactName ?? "", i.company ?? "", i.when ? `${fmtDate(i.when, lang, tz)} ${fmtTime(i.when, lang, tz)}` : i.date ? fmtDate(i.date, lang) : ""];
  const quietList = quietPeople;
  const tierCell = (t: string | null) => (t ? t.toUpperCase() : "");
  const R = {
    today: one(t.today, "today", itemCols, todayItems.map(itemRow)),
    overdue: one(t.overdue, "overdue", itemCols, overdueItems.map(itemRow)),
    accounts: one(L("Keep in touch", "Por contactar"), "keep-in-touch", [C(L("Account", "Cuenta")), C(L("Tier", "Nivel")), C(L("Every (days)", "Cada (días)"), "num"), C(L("Where", "Dónde")), C(L("Orders 2026", "Pedidos 2026"), "num"), C(L("Days since last contact", "Días desde el último contacto"), "num")],
      quietAccounts.map((c) => [c.name, tierCell(c.tier), rhythmDays(c.tier), c.place, c.orders || null, daysAgo(c.last)]), [L("A every 30 days, B every 60, C every 90, D every 120, no tier every 30", "A cada 30 días, B cada 60, C cada 90, D cada 120, sin nivel cada 30")]),
    quiet: one(L("Gone quiet", "Silenciosos"), "gone-quiet", [C(L("Contact", "Contacto")), C(L("Company", "Empresa")), C(L("Tier", "Nivel")), C(L("Days since last contact", "Días desde el último contacto"), "num")],
      quietList.map((c) => [c.full_name, c.company_name ?? "", tierCell(c.tier), daysAgo(c.last_contacted_at)]), [L("Past their company's tier rhythm", "Pasado el ritmo del nivel de la empresa")]),
    reorders: one(L("Reorders due", "Recompras esperadas"), "reorders", [C(L("Company", "Empresa")), C(L("Contact", "Contacto")), C(L("Orders every (days)", "Compra cada (días)"), "num"), C(L("Due in (days, minus = late)", "En (días, menos = atraso)"), "num")],
      reorders.map((x) => [x.company ?? "", x.name, x.r!.every, x.r!.dueIn])),
    shows: one(L("Trade shows", "Ferias"), "shows", [C(L("Show", "Feria")), C(L("Starts", "Inicio")), C(L("Where", "Dónde"))], (showsRes.data ?? []).map((s) => [editionLabel(s), s.starts_on, [s.city, s.state].filter(Boolean).join(", ")])),
    activity: one(per.key === "week" ? t.myWeek : L("My activity", "Mi actividad"), `activity-${per.key}`, [C(L("Activity", "Actividades")), C(L("Mine", "Míos"), "num"), C(t.teamAvg, "num")],
      week.map((w) => [w.label, w.mine, w.avg === null ? null : Math.round(w.avg * 10) / 10]), [`${L("Period", "Periodo")}: ${shortPeriod(per, lang === "it" ? "it" : "en")}`]),
    health: one(t.dataHealth, "data-health", [C(L("Measure", "Medida")), C(L("Value", "Valor"), "num")], [[L("Records in good shape (%)", "Contactos en orden (%)"), myHealthRows.length ? health : null], [L("In good shape", "En orden"), healthy], [L("Contacts", "Contactos"), myHealthRows.length], ...ISSUE_ORDER.map((k) => [L(ISSUE_TEXT[k].en, ISSUE_TEXT[k].it), healthCounts[k]] as [string, number])]),
  };
  const chart = (r: Report, ...charts: ReportChart[] | [false]) => { r.sheets[0].charts = charts[0] === false ? false : (charts as ReportChart[]); };
  chart(R.accounts, { type: "bar", values: [5], title: L("Days since last contact", "Días desde el último contacto") });
  chart(R.quiet, { type: "bar", values: [3], title: L("Days since last contact", "Días desde el último contacto") });
  chart(R.reorders, false);
  chart(R.activity, { type: "bar", values: [1, 2], keepOrder: true, title: L("Mine compared with the team average", "Las mías comparadas con el promedio del equipo") });
  const whole = combineReports(`${otherPerson ? L(`${me.full_name}'s day`, `El día de ${me.full_name}`) : L("My day", "Mi día")} · ${fmtDate(today, lang)}`, "my-day",
    [R.today, R.overdue, R.accounts, R.quiet, R.reorders, R.shows, R.activity, R.health].filter((r) => r.sheets[0].rows.length));
  const dl = (r: Report) => <DownloadReport lang={lang} report={r} />;
  const both = (a: React.ReactNode, b: React.ReactNode) => <span className="flex items-center gap-2">{a}{b}</span>;

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{otherPerson ? L(`${me.full_name}'s day`, `El día de ${me.full_name}`) : `${greeting}, ${me.full_name.split(" ")[0]}`}</h1>
        <p className="text-sm capitalize text-muted">{dateLabel}</p>
        {!SMALL_TEAM && byTerritory && (() => {
          const states = terr.statesByRep.get(me.id) ?? [];
          return (
            <p className="mt-1 text-xs text-muted">
              {states.length
                ? <>{L("Your territory", "Tu zona")}: <Link href="/contacts?assigned=me" className="font-medium text-brand-700">{states.join(", ")}</Link>. {L("Follow-ups below are for people and companies in these states.", "Los seguimientos de abajo son para personas y empresas en estos departamentos.")}</>
                : <>{L("No territory yet, so My day shows only the people you added yourself. You can still open every contact: ", "Aún no tienes zona: Mi día muestra solo a las personas que agregaste tú. Igual puedes abrir cualquier contacto: ")}<Link href="/contacts?assigned=all" className="font-medium text-brand-700">{L("all contacts", "todos los contactos")}</Link>. {L("Ask your manager for your states.", "Pide a tu encargado tus departamentos.")}</>}
            </p>
          );
        })()}
      </div>
        <div className="flex flex-wrap items-center gap-2">
        {/* Phones: the download lives on each card (fewer big buttons at the top of a small screen). */}
        <span className="hidden sm:contents"><DownloadReport lang={lang} report={whole} big label={L("Download my day", "Descargar el día")} /></span>
        {/* Admins and managers: one "Today" page with a Team / My day switch (11 Dec, joe). */}
        {supervisor && !otherPerson && (
          <div className="flex rounded-lg border border-line bg-white p-0.5 text-xs">
            <Link href="/" className="rounded-md px-2.5 py-1.5 text-stone-600 hover:text-ink">{L("Team", "Equipo")}</Link>
            <span className="rounded-md bg-brand-600 px-2.5 py-1.5 font-medium text-white">{L("My day", "Mi día")}</span>
          </div>
        )}
        </div>
      </div>
      {strip.length > 0 && (
        <div className="flex flex-wrap gap-2" aria-label={t.alerts}>
          {strip.map((a) => (
            <Link key={a.text} href={a.href} className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium hover:brightness-95 ${a.tone}`}>
              <a.icon size={13} /> <b className="tabular">{a.n}</b> {a.text}
            </Link>
          ))}
        </div>
      )}
      {!otherPerson && <Suspense fallback={null}><SetupChecklist userId={me.id} lang={lang === "it" ? "it" : "en"} /></Suspense>}
      {sp.welcome === "1" && (
        <div className="rounded-2xl bg-brand-50 px-4 py-3 text-sm">
          <p className="font-medium">{lang === "it" ? "¡Bienvenido a Tudela Draws CRM!" : "Welcome to Tudela Draws CRM!"}</p>
          <p className="text-muted">{lang === "it" ? "Tres cosas para empezar: agrega un contacto con el botón +, importa tu lista de clientes, y conecta el calendario desde Cuenta." : "Three things to start: add a contact with the + button, scan a business card, and link your calendar from Account."}</p>
        </div>
      )}
      <InstallApp variant="banner" />
      {/* Sequences archived 10 Dec: no automatic steps run. Code and data are kept in /sequences. */}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3 [&>*]:min-w-0">
        <div className="space-y-5 lg:col-span-2">
          {/* One calendar (11 Dec): meetings, what was done and what is still to do, day by day. Replaces the calendar card + My week. */}
          <Suspense fallback={<div id="week" className="h-72 animate-pulse rounded-2xl border border-line bg-white" />}><MyCalendar supabase={supabase} viewer={viewer} person={me} people={peopleList} week={sp.week} view={sp.cv} lang={lang === "it" ? "it" : "en"} tz={tz} base={otherPerson ? `/?rep=${me.id}` : supervisor ? "/?view=mine" : "/"} /></Suspense>
          <div id="today" className="scroll-mt-20">
            <Card title={<span className="flex items-center gap-2">{t.today} <Badge tone="brand">{todayItems.length}</Badge></span>} action={both(<a href="#week" className="text-xs text-brand-700">{L("Calendar ↑", "Calendario ↑")}</a>, dl(R.today))}>
              {routeUrl && (
                <a href={routeUrl} target="_blank" rel="noopener noreferrer" className="mb-2 flex items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 py-3 text-sm font-semibold text-white hover:bg-brand-700">
                  <Navigation size={17} /> {L(`Drive today's route (${routeStopsN} ${routeStopsN === 1 ? "stop" : "stops"})`, `Iniciar la ruta de hoy (${routeStopsN} ${routeStopsN === 1 ? "parada" : "paradas"})`)}
                </a>
              )}
              {todayItems.length ? <ul className="divide-y divide-line">{todayItems.map((i) => <Row key={i.key} i={i} />)}</ul> : <Empty>{t.nothingToday}</Empty>}
            </Card>
          </div>
          <div id="overdue" className="scroll-mt-20">
            <Card title={<span className="flex items-center gap-2 text-red-700">{t.overdue} {overdueItems.length > 0 && <Badge tone="red">{overdueItems.length}</Badge>}</span>} action={dl(R.overdue)}>
              {/* The oldest 20 here; the rest are on Alerts (a long list made My day too heavy: Error 1102). */}
              {overdueItems.length ? <ul className="divide-y divide-line">{overdueItems.slice(0, 20).map((i) => <Row key={i.key} i={i} />)}</ul> : <Empty>{t.nothingOverdue}</Empty>}
              {overdueItems.length > 20 && <Link href={otherPerson ? `/alerts?rep=${me.id}` : "/alerts"} className="mt-2 inline-block text-xs text-brand-700">{L(`See all ${overdueItems.length} on Alerts →`, `Ver los ${overdueItems.length} en Avisos →`)}</Link>}
            </Card>
          </div>
          {quietAccounts.length > 0 && (
            <div id="keep-in-touch" className="scroll-mt-20"><Card
              title={<span className="flex items-center gap-2"><Building2 size={15} className="text-amber-600" /> {L("Keep in touch", "Por contactar")} <Badge tone="amber">{quietAccounts.length}</Badge></span>}
              action={both(quietAccounts.length > 8 ? <Link href={`/companies?${listScope}&sort=quiet`} className="text-xs text-brand-700">{L("See all", "Ver todos")}</Link> : null, dl(R.accounts))}
            >
              <p className="-mt-1 mb-2 hidden text-xs text-muted sm:block">{L("Accounts due a call or visit, with no follow-up planned. Tier sets how often: A every 30 days, B every 60, C every 90, D every 120, about 3 times a year (no tier: 30). Tap a letter to set it.", "Cuentas para llamar o visitar, sin seguimiento. El nivel decide cada cuánto: A cada 30 días, B cada 60, C cada 90, D cada 120, unas 3 veces al año (sin nivel: 30). Toca una letra para elegirla.")}</p>
              <ul className="divide-y divide-line">
                {quietAccounts.slice(0, 8).map((c) => {
                  const d = daysAgo(c.last);
                  const late = daysLate(c.last, c.tier, nowDate);
                  return (
                    <li key={c.id} className="flex items-center gap-3 py-2.5">
                      <div className="min-w-0 flex-1">
                        <Link href={`/companies/${c.id}`} className="block truncate text-sm font-medium hover:text-brand-700">{c.name}</Link>
                        <p className="truncate text-xs text-muted">{[c.place, c.orders ? L(`${c.orders} orders in 2026`, `${c.orders} pedidos en 2026`) : null].filter(Boolean).join(" · ")}</p>
                      </div>
                      <TierPicker id={c.id} tier={c.tier} lang={lang} canEdit={viewer.role !== "viewer"} compact />
                      <span className="tabular w-20 shrink-0 text-right text-xs text-amber-700" title={L(`Every ${rhythmDays(c.tier)} days`, `Cada ${rhythmDays(c.tier)} días`)}>{d === null ? L("never", "nunca") : late && late > 0 ? L(`${d}d · ${late} late`, `${d} d · +${late}`) : L(`${d} days`, `${d} días`)}</span>
                      <LogCall companyId={c.id} compact />
                    </li>
                  );
                })}
              </ul>
            </Card></div>
          )}
          <div id="quiet" className="scroll-mt-20"><Card
            title={<span className="flex items-center gap-2"><Hourglass size={15} className="text-amber-600" /> {L("Gone quiet", "Silenciosos")} {quietCount > 0 && <Badge tone="amber">{quietCount}</Badge>}</span>}
            action={both(quietCount > 6 ? <Link href={`/contacts?${listScope}&stale=${QUIET_DAYS}&next=none&sort=last_contact`} className="text-xs text-brand-700">{L("See all", "Ver todos")}</Link> : null, dl(R.quiet))}
          >
            <p className="-mt-1 mb-2 hidden text-xs text-muted sm:block">{L("Clients and leads past their company's rhythm (A 30, B 60, C 90, D 120 days, no tier 30) with no follow-up planned.", "Clientes y leads pasados del ritmo de su empresa (A 30, B 60, C 90, D 120 días, sin nivel 30) y sin seguimiento.")}</p>
            {quietPeople.length ? (
              <ul className="divide-y divide-line">
                {quietPeople.slice(0, 6).map((c) => {
                  const d = daysAgo(c.last_contacted_at);
                  return (
                    <li key={c.id} className="flex items-center gap-3 py-2.5">
                      <div className="min-w-0 flex-1">
                        <Link href={`/contacts/${c.id}`} className="block truncate text-sm font-medium hover:text-brand-700">{c.full_name}</Link>
                        <p className="truncate text-xs text-muted">{c.company_name}</p>
                      </div>
                      <span className="tabular shrink-0 text-xs text-amber-700">{d === null ? L("never", "nunca") : L(`${d} days`, `${d} días`)}</span>
                      <LogCall contactId={c.id} compact />
                    </li>
                  );
                })}
              </ul>
            ) : <Empty>{mine.length ? L("Nobody has gone quiet. Every client has been contacted recently.", "Ningún cliente descuidado.") : L("No people of your own yet. Add the buyers you talk to, from your accounts or with + New.", "Aún no tienes contactos. Agrega a los clientes con los que hablas, importa tu lista o usa + Nuevo.")}</Empty>}
          </Card></div>
        </div>

        <div className="space-y-5">
          {reorders.length > 0 && (
            <Card title={<span className="flex items-center gap-2"><RefreshCw size={15} className="text-amber-600" /> {L("Reorders due", "Recompras esperadas")} <Badge tone="amber">{reorders.length}</Badge></span>} action={dl(R.reorders)}>
              <p className="-mt-1 mb-2 text-xs text-muted">{L("Clients past their usual gap between orders.", "Clientes que pasaron su intervalo habitual entre compras.")}</p>
              <ul className="divide-y divide-line">
                {reorders.slice(0, 6).map((x) => (
                  <li key={x.id} className="flex items-center gap-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <Link href={`/contacts/${x.id}`} className="block truncate text-sm font-medium hover:text-brand-700">{x.company ?? x.name}</Link>
                      <p className="truncate text-xs text-muted">{x.name} · {L(`every ~${x.r!.every} days`, `cada ~${x.r!.every} días`)}</p>
                    </div>
                    <span className="tabular shrink-0 text-xs text-amber-700">{x.r!.dueIn <= 0 ? L(`${-x.r!.dueIn}d late`, `${-x.r!.dueIn} d de atraso`) : L(`in ${x.r!.dueIn}d`, `en ${x.r!.dueIn} d`)}</span>
                    <LogCall contactId={x.id} compact />
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {(showsRes.data ?? []).length > 0 && (
            <Card title={<span className="flex items-center gap-2"><Presentation size={15} className="text-brand-600" /> {L("Upcoming events", "Próximos eventos")}</span>} action={dl(R.shows)}>
              <ul className="space-y-2">
                {(showsRes.data ?? []).map((s) => {
                  const live = s.starts_on <= today && (s.ends_on ?? s.starts_on) >= today;
                  return (
                    <li key={s.id} className="flex items-center gap-2">
                      <Link href={`/shows/${s.id}`} className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{editionLabel(s)}</p>
                        <p className="truncate text-xs text-muted">{fmtDate(s.starts_on, lang)}{(() => { const n = Math.round((Date.parse(s.starts_on) - Date.parse(today)) / 86400000); return n > 0 ? L(` · in ${n} days`, ` · en ${n} días`) : ""; })()} · {[s.city, s.state].filter(Boolean).join(", ")}</p>
                        {(linksBy.get(s.id) ?? []).length > 0 && <p className="truncate text-xs text-stone-600">{(linksBy.get(s.id) ?? []).slice(0, 4).map((c) => `${c.name} (${c.role})`).join(", ")}</p>}
                      </Link>
                      {live && <Link href={`/shows/${s.id}/capture`} className="shrink-0 rounded-lg bg-brand-600 px-2.5 py-1.5 text-xs font-medium text-white">{L("Add leads", "Agregar lead")}</Link>}
                    </li>
                  );
                })}
              </ul>
            </Card>
          )}

          {/* Weekly call/meeting quotas dropped 10 Dec (owners judge results). WeeklyGoalCard kept in code, off the page. */}
          <Card title={per.key === "week" ? t.myWeek : `${L("My activity", "Mi actividad")} · ${shortPeriod(per, lang === "it" ? "it" : "en")}`} action={dl(R.activity)}>
            <div className="mb-3 flex flex-wrap items-start gap-2">
              <PeriodPicker basePath="/" period={per} years={pickerYears(today)} today={today} params={{ view: sp.view }} lang={lang === "it" ? "it" : "en"} quick={["week"]} />
              {per.key !== "week" && <ClearFilters lang={lang} href={sp.view ? `/?view=${sp.view}` : "/"} />}
            </div>
            <dl className="grid grid-cols-3 gap-3">
              {week.map((w) => (
                <div key={w.label}>
                  <dt className="text-xs text-muted">{w.label}</dt>
                  <dd className="tabular text-2xl font-semibold">{w.mine}</dd>
                  {w.avg !== null && <dd className="tabular text-xs text-muted">{t.teamAvg} {w.avg.toFixed(1)}</dd>}
                </div>
              ))}
            </dl>
          </Card>

          <Card title={t.dataHealth} action={dl(R.health)}>
            <div className="flex items-end gap-2">
              <span className="tabular text-3xl font-semibold">{myHealthRows.length ? `${health}%` : "—"}</span>
              <span className="pb-1 text-xs text-muted">{myHealthRows.length ? L(`${healthy} of ${myHealthRows.length} in good shape`, `${healthy} de ${myHealthRows.length} en orden`) : L("No people of yours yet", "Aún no tienes contactos")}</span>
            </div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-stone-100">
              <div className={health >= 80 ? "h-full bg-emerald-500" : health >= 50 ? "h-full bg-amber-500" : "h-full bg-brand-500"} style={{ width: `${health}%` }} />
            </div>
            {topIssues.length > 0 ? (
              <ul className="mt-3 space-y-1">
                {topIssues.map((k) => (
                  <li key={k}>
                    <Link href={`/data-health?who=me&issue=${k}`} className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-stone-50">
                      <span>{L(ISSUE_TEXT[k].en, ISSUE_TEXT[k].it)}</span>
                      <span className="tabular rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800">{healthCounts[k]}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : myHealthRows.length > 0 && <p className="mt-2 text-xs text-emerald-700">{L("Nothing to fix. Nice work.", "Nada por corregir. Buen trabajo.")}</p>}
            <Link href={toFix ? "/data-health?who=me" : "/data-health?who=team"} className="mt-2 inline-block text-sm font-medium text-brand-700 hover:underline">{toFix ? L(`Fix ${toFix} now →`, `Corregir ${toFix} ahora →`) : L("Open Data health →", "Abrir Calidad de datos →")}</Link>
          </Card>
        </div>
      </div>
    </div>
  );
}
