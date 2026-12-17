import type { ReactNode } from "react";
import Link from "@/components/link";
import clsx from "clsx";
import { CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, Circle, Download } from "lucide-react";
import type { createClient } from "@/lib/supabase/server";
import { canWrite, isManager, type Profile } from "@/lib/session";
import { addDays, fmtDate, fmtTime, localDate, localDayStart, weekStart } from "@/lib/dates";
import { ACTIVITY_OUTCOMES, ACTIVITY_TYPES, label } from "@/lib/picklists";
import { loadWeeklyLog, type LogActivity, type LogPlan } from "@/lib/weekly-log";
import { completion, isoWeek, monthTitle, relativeWeek, weekDays } from "@/lib/week-view";
import { buildWeekCalendar, type WcEvent } from "@/lib/week-calendar";
import { CAL_VIEWS, dayTitle, minutesIn, monthName, parseView, stepAnchor, viewHasToday, viewRange, type CalView } from "@/lib/cal-grid";
import { CalBoard, type BoardDay, type BoardItem } from "@/components/cal-board";
import { eventMarker } from "@/lib/calendar-import";
import { loadCalendar, type CalRow } from "@/app/actions/calendar";
import { Badge, Button } from "@/components/ui";
import { TaskCheck } from "@/components/task-check";
import { VisitDone } from "@/components/visit-done";
import { UploadLog } from "@/components/upload-log";
import { WeekJump } from "@/components/week-jump";
import { CalLogButton } from "@/components/cal-log-button";
import { NewEvent } from "@/components/new-event";
import { BookingLinkButton } from "@/components/booking-link-button";
import { EventRow, WeekCalendarView, type StripDay } from "@/components/week-calendar-view";
import { activityHeadline, isScheduledEntry } from "@/lib/invite-log";

type Supa = Awaited<ReturnType<typeof createClient>>;
type Ev = WcEvent & { row: CalRow };
type Act = LogActivity & { day: string };

/**
 * My day's calendar (11 Dec): ONE calendar instead of a calendar plus a weekly log.
 * Monday to Sunday; each day shows the meetings from Google/Outlook, what was actually done (calls, visits,
 * emails, ticked tasks, even with no meeting behind them) and what is still to do. A meeting that was logged
 * shows once, ticked, with its notes. Done / Still to do / Overdue / % sit on top; Excel in and out stay here.
 */
export async function MyCalendar({
  supabase, viewer, person, people, week, view: viewParam, lang, tz, base,
}: {
  supabase: Supa;
  /** who is signed in */
  viewer: Profile;
  /** whose day this is (a manager can open a rep's) */
  person: Profile;
  people: { id: string; full_name: string }[];
  week?: string;
  /** day | week | month | list (Google-style views, 11 Dec); default week */
  view?: string;
  lang: "en" | "it";
  tz: string;
  /** this page's address, for the week arrows: "/", "/?view=mine" or "/?rep=<id>" */
  base: string;
}) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const manager = isManager(viewer);
  const own = viewer.id === person.id;
  const today = localDate(new Date(), tz);
  const now = Date.now();
  const view: CalView = parseView(viewParam);
  const range = viewRange(view, week, today);
  const anchor = range.anchor;
  const monday = weekStart(anchor);
  const isThisWeek = monday === weekStart(today);
  const sep = base.includes("?") ? "&" : "?";
  const hrefBase = `${base}${sep}`;
  const href = (v: CalView, d: string) => `${hrefBase}cv=${v}&week=${d}#week`;

  // Data: the week on show (Day, Week, List) or the whole month grid (Month).
  const dataDates = view === "month" ? range.dates : Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  const dataFrom = dataDates[0];
  // Meetings come from the signed-in person's own calendar, so only on your own My day.
  const weekFrom = Date.parse(localDayStart(dataFrom, tz)), weekTo = Date.parse(localDayStart(addDays(dataFrom, dataDates.length), tz));
  const [log, cal] = await Promise.all([
    loadWeeklyLog(supabase, dataFrom, person.id, dataDates.length),
    own ? loadCalendar(isThisWeek && view !== "month" ? undefined : { from: weekFrom - 86400000, to: weekTo + 86400000 }) : Promise.resolve(null),
  ]);
  const provider = cal && (cal.status.mode === "google" || cal.status.mode === "microsoft") ? cal.status.mode : null;
  const selfEmails = [viewer.email, cal?.status.email].filter((e): e is string => Boolean(e));
  const readOnly = viewer.role === "viewer" || !own;
  const mineToTick = canWrite(viewer) && (own || manager);

  const isOver = (r: CalRow) => (r.ev.allDay ? r.day < today : Date.parse(r.ev.end) < now);
  const events: Ev[] = (cal?.rows ?? []).map((r, i) => ({
    key: `${r.ev.uid}|${r.ev.start}|${i}`, marker: eventMarker(r.ev.uid, r.ev.start), day: r.day, start: r.ev.start, allDay: r.ev.allDay,
    over: isOver(r), logged: r.logged, contactIds: r.contacts.map((c) => c.id), companyIds: r.contacts.map((c) => c.company_id).filter((x): x is string => Boolean(x)), row: r,
  }));
  const acts: Act[] = log.activities.map((a) => ({ ...a, day: localDate(new Date(a.occurred_at), tz) }));
  const dayMeta = dataDates.filter((_, i) => i % 7 === 0).flatMap((ws) => weekDays(ws, today, lang));
  const wk = buildWeekCalendar(dataDates, events, acts, log.week);
  // Counts on top: the week on show, or the month in Month view.
  const inStats = (date: string) => (view === "month" ? date.slice(0, 7) === anchor.slice(0, 7) : true);
  const statDays = wk.days.filter((d) => inStats(d.date));
  const statActs = log.activities.filter((a) => inStats(localDate(new Date(a.occurred_at), tz)));
  const doneN = statDays.reduce((n, d) => n + d.doneCount, 0);
  const stillToDo = statDays.reduce((n, d) => n + d.openCount, 0);
  const overdue = statDays.filter((d) => d.date < today).reduce((n, d) => n + d.openCount, 0);
  const pct = completion(doneN, stillToDo);
  const byType = ACTIVITY_TYPES.filter((a) => a.value !== "note").map((a) => ({ ...a, n: statActs.filter((x) => x.type === a.value).length })).filter((a) => a.n > 0);
  const orders = statActs.filter((a) => a.outcome === "order").length;
  // Last week's meetings that happened but were never logged (only looking at this week).
  const toLog = isThisWeek ? (cal?.rows ?? []).filter((r) => !r.logged && r.contact && isOver(r) && r.day >= addDays(monday, -7) && r.day < monday) : [];

  const time = (iso: string) => fmtTime(iso, lang, tz);
  const who = (a: { contact_id: string | null; contact: string | null; company: string | null; company_id?: string | null }) => (
    <>
      {a.contact ? (a.contact_id ? <Link href={`/contacts/${a.contact_id}`} className="hover:text-brand-700">{a.contact}</Link> : a.contact) : null}
      {a.company ? (a.contact ? ` · ${a.company}` : a.company_id ? <Link href={`/companies/${a.company_id}`} className="hover:text-brand-700">{a.company}</Link> : a.company) : null}
    </>
  );
  const ActLine = ({ a }: { a: Act }) => (
    <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted">
      <b className="font-medium text-stone-700">{activityHeadline(a, label(ACTIVITY_TYPES, a.type, lang), null, lang)}</b>
      {a.outcome && !isScheduledEntry(a) && <Badge tone={a.outcome === "order" ? "green" : "neutral"}>{label(ACTIVITY_OUTCOMES, a.outcome, lang)}</Badge>}
      {a.body && !a.body.startsWith("From my calendar:") && <span className="line-clamp-1">{a.body}</span>}
    </span>
  );

  const panels: Record<string, ReactNode> = {};
  for (const d of view === "list" ? wk.days : []) {
    const meta = dayMeta.find((m) => m.date === d.date)!;
    // On your own My day, today's to-dos and anything late are listed in Today and Overdue below.
    const listedBelow = isThisWeek && d.date <= today;
    type Entry = { at: string; node: ReactNode };
    const entries: Entry[] = [];
    for (const e of d.events) {
      const r = e.ev.row;
      entries.push({
        at: r.ev.allDay ? `${d.date}T00:00` : r.ev.start,
        node: (
          <EventRow key={e.ev.key} r={r} time={r.ev.allDay ? L("all day", "día") : time(r.ev.start)} over={e.ev.over} done={e.done} lang={lang} tz={tz} provider={provider} readOnly={readOnly} selfEmails={selfEmails}
            action={e.ev.over && r.contact && !readOnly ? <CalLogButton contactId={r.contact.id} uid={r.ev.uid} start={r.ev.start} title={r.ev.title} type={r.type} lang={lang} /> : null}>
            {e.acts.slice(0, 1).map((a) => <ActLine key={a.id} a={a} />)}
          </EventRow>
        ),
      });
    }
    for (const a of d.acts) {
      entries.push({
        at: a.occurred_at,
        node: (
          <li key={a.id} className="flex items-start gap-3 py-2 text-sm">
            <span className="tabular w-12 shrink-0 pt-0.5 text-xs text-muted">{time(a.occurred_at)}</span>
            <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-emerald-600" />
            <div className="min-w-0 flex-1">
              <p className="truncate"><b className="font-medium">{activityHeadline(a, label(ACTIVITY_TYPES, a.type, lang), null, lang)}</b>{(a.contact || a.company) && <> · {who(a)}</>}{a.state && <span className="text-muted"> ({a.state})</span>}</p>
              {(a.outcome || a.body) && <p className="flex items-center gap-1.5 text-xs text-muted">{a.outcome && !isScheduledEntry(a) && <Badge tone={a.outcome === "order" ? "green" : "neutral"}>{label(ACTIVITY_OUTCOMES, a.outcome, lang)}</Badge>}{a.body && <span className="line-clamp-1">{a.body}</span>}</p>}
            </div>
          </li>
        ),
      });
    }
    for (const p of d.doneTasks) {
      entries.push({
        at: p.due_at ?? `${p.date}T23:58`,
        node: (
          <li key={p.key} className="flex items-start gap-3 py-2 text-sm">
            <span className="tabular w-12 shrink-0 pt-0.5 text-xs text-muted">{p.due_at ? time(p.due_at) : ""}</span>
            <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-emerald-600" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-stone-600 line-through decoration-stone-300">{p.title}</p>
              {(p.contact || p.company) && <p className="truncate text-xs text-muted">{who(p)}</p>}
            </div>
          </li>
        ),
      });
    }
    const openShown: LogPlan[] = listedBelow ? [] : d.open;
    for (const p of openShown) {
      entries.push({
        at: p.due_at ?? `${p.date}T23:59`,
        node: (
          <li key={p.key} className="flex items-start gap-3 py-2 text-sm">
            <span className="tabular w-12 shrink-0 pt-0.5 text-xs text-muted">{p.due_at ? time(p.due_at) : ""}</span>
            {p.task_id && mineToTick && p.kind !== "visit" ? <TaskCheck id={p.task_id} title={L("Done", "Hecho")} /> : <Circle size={14} className="mt-0.5 shrink-0 text-amber-500" />}
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{p.title}</p>
              <p className="truncate text-xs text-muted">{who(p)}{!p.task_id && <span className="text-stone-400"> · {L("next step", "próximo paso")}</span>}</p>
            </div>
            {d.date < today && <Badge tone="red">{L("Overdue", "Atrasado")}</Badge>}
            {p.task_id && p.kind === "visit" && mineToTick && <VisitDone taskId={p.task_id} lang={lang} />}
          </li>
        ),
      });
    }
    entries.sort((x, y) => x.at.localeCompare(y.at));
    const hiddenOpen = listedBelow ? d.open.length : 0;
    panels[d.date] = (
      <div>
        {entries.length ? <ul className="divide-y divide-line">{entries.map((e) => e.node)}</ul> : !hiddenOpen && (
          <p className="py-2 text-xs text-stone-400">
            {meta.isPast ? L("Nothing logged this day.", "Nada registrado este día.") : meta.isWeekend ? L("Weekend.", "Fin de semana.") : L("Nothing planned yet.", "Nada programado.")}
          </p>
        )}
        {hiddenOpen > 0 && (
          <a href={meta.isToday ? "#today" : "#overdue"} className={clsx("mt-1 block text-xs font-medium", meta.isToday ? "text-amber-800" : "text-red-700")}>
            {meta.isToday ? L(`${hiddenOpen} more to do today: see Today below ↓`, `${hiddenOpen} más por hacer hoy: ver Hoy abajo ↓`) : L(`${hiddenOpen} still open: see Overdue below ↓`, `${hiddenOpen} aún abiertos: ver Atrasados abajo ↓`)}
          </a>
        )}
      </div>
    );
  }

  const strip: StripDay[] = view === "list" ? dayMeta.map((m) => {
    const d = wk.days.find((x) => x.date === m.date)!;
    return { ...m, meetings: d.events.length, done: d.doneCount, open: d.openCount };
  }) : [];
  const initial = isThisWeek ? today : monday;

  // The grid (Day, Week, Month): every meeting, done item and to-do as a block at its time, or on top when it has none.
  const rows: CalRow[] = [];
  const items: BoardItem[] = [];
  const mins = (iso: string) => minutesIn(iso, tz);
  const whoText = (a: { contact: string | null; company: string | null }) => [a.contact, a.company].filter(Boolean).join(" · ") || undefined;
  const linkOf = (a: { contact_id: string | null; company_id?: string | null }) => (a.contact_id ? `/contacts/${a.contact_id}` : a.company_id ? `/companies/${a.company_id}` : undefined);
  if (view !== "list") {
    for (const d of wk.days) {
      for (const e of d.events) {
        const r = e.ev.row;
        rows.push(r);
        const s = r.ev.allDay ? null : mins(r.ev.start);
        let en = r.ev.allDay ? null : mins(r.ev.end);
        if (s !== null && (en === null || en <= s || localDate(new Date(r.ev.end), tz) !== d.date)) en = 24 * 60;
        items.push({
          id: e.ev.key, kind: "meeting", done: e.done, title: r.ev.title || L("(no title)", "(sin título)"),
          who: r.contacts.length ? r.contacts.map((c) => c.name).join(", ") + (r.contacts[0].company ? ` · ${r.contacts[0].company}` : "") : undefined,
          where: r.ev.location || undefined, day: d.date, start: s, end: en, row: rows.length - 1,
          canMove: Boolean(own && !readOnly && provider && r.ev.id && r.ev.canEdit && !r.ev.allDay),
        });
      }
      for (const a of d.acts) {
        const s = mins(a.occurred_at);
        items.push({ id: "a" + a.id, kind: "done", title: `${label(ACTIVITY_TYPES, a.type, lang)}${a.contact || a.company ? `: ${a.contact ?? a.company}` : ""}`, who: whoText(a), day: d.date, start: s, end: Math.min(24 * 60, s + 30), href: linkOf(a) });
      }
      for (const t of d.doneTasks) {
        const s = t.due_at ? mins(t.due_at) : null;
        items.push({ id: "d" + t.key, kind: "done", done: true, title: t.title, who: whoText(t), day: d.date, start: s, end: s === null ? null : Math.min(24 * 60, s + 30), href: linkOf(t) });
      }
      for (const t of d.open) {
        const s = t.due_at ? mins(t.due_at) : null;
        items.push({
          id: "o" + t.key, kind: "todo", late: d.date < today, title: t.title, who: whoText(t), day: d.date, start: s, end: s === null ? null : Math.min(24 * 60, s + 30), href: linkOf(t),
          taskId: t.task_id && t.kind !== "visit" ? t.task_id : undefined,
          companyId: t.company_id ?? undefined, contactId: t.contact_id ?? undefined,
        });
      }
    }
  }
  const boardDays: BoardDay[] = range.dates.map((date) => {
    const m = dayMeta.find((x) => x.date === date) ?? weekDays(date, today, lang).find((x) => x.date === date)!;
    return { date, weekday: m.weekday, dayNum: m.dayNum, month: m.month, isToday: m.isToday, isPast: m.isPast, isWeekend: m.isWeekend, inMonth: view !== "month" || date.slice(0, 7) === anchor.slice(0, 7) };
  });
  const hasToday = viewHasToday(view, anchor, today);
  const nav = { prev: href(view, stepAnchor(view, anchor, -1)), next: href(view, stepAnchor(view, anchor, 1)), today: href(view, today) };
  const title = view === "day" ? dayTitle(anchor, lang) : view === "month" ? monthName(anchor, lang) : monthTitle(monday, lang);
  const VIEW_NAME: Record<CalView, [string, string]> = { day: ["Day", "Giorno"], week: ["Week", "Settimana"], month: ["Month", "Mese"], list: ["List", "Elenco"] };
  const VIEW_KEY: Record<CalView, string> = { day: "D", week: "W", month: "M", list: "A" };
  const rel = relativeWeek(monday, today, lang);
  const nextPlanned = log.plans.length;

  return (
    <section id="week" className="scroll-mt-20 rounded-2xl border border-line bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)] sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted">
            <CalendarDays size={13} className="text-brand-600" /> {own ? L("My calendar", "Mi calendario") : L("Calendar", "Calendario")}
            {cal && cal.linked && (cal.status.working
              ? <Link href="/account#calendar" className="ml-1 flex items-center gap-1 font-medium normal-case tracking-normal text-emerald-700"><span className="h-2 w-2 rounded-full bg-emerald-500" /> {L("Linked", "Conectado")}</Link>
              : <Link href="/account#calendar" className="ml-1 flex items-center gap-1 font-medium normal-case tracking-normal text-red-700"><span className="h-2 w-2 rounded-full bg-red-500" /> {L("Not working: fix", "No funciona: arréglalo")}</Link>)}
          </p>
          <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
          <p className="text-xs text-muted">
            {L("Week", "Semana")} {isoWeek(view === "month" ? range.dates[0] : monday)}
            {view === "month" ? ` – ${isoWeek(range.dates[range.dates.length - 1])}` : ` · ${fmtDate(monday, lang)} – ${fmtDate(addDays(monday, 6), lang)}`}
            {view !== "month" && rel ? ` · ${rel}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Link href={nav.today} title={L("Today (T)", "Hoy (T)")} className={clsx("rounded-lg border px-3 py-1.5 text-sm font-medium", hasToday ? "border-line bg-white text-stone-700 hover:bg-stone-50" : "border-brand-600 bg-brand-600 text-white hover:bg-brand-700")}>{L("Today", "Hoy")}</Link>
          <Link href={nav.prev} title={L("Previous (←)", "Anterior (←)")} className="rounded-lg border border-line bg-white p-2 hover:bg-stone-50" aria-label={L("Previous", "Anterior")}><ChevronLeft size={16} /></Link>
          <Link href={nav.next} title={L("Next (→)", "Siguiente (→)")} className="rounded-lg border border-line bg-white p-2 hover:bg-stone-50" aria-label={L("Next", "Siguiente")}><ChevronRight size={16} /></Link>
          <WeekJump value={anchor} label={L("Go to date", "Ir a fecha")} base={`${hrefBase}cv=${view}`} />
          <span className="inline-flex overflow-hidden rounded-lg border border-line" role="tablist" aria-label={L("View", "Vista")}>
            {CAL_VIEWS.map((v) => (
              <Link key={v} href={href(v, anchor)} role="tab" aria-selected={v === view} title={`${L(...VIEW_NAME[v])} (${VIEW_KEY[v]})`}
                className={clsx("px-2.5 py-1.5 text-xs font-medium sm:text-sm", v === view ? "bg-stone-800 text-white" : "bg-white text-stone-700 hover:bg-stone-50", v !== "day" && "border-l border-line")}>
                {L(...VIEW_NAME[v])}
              </Link>
            ))}
          </span>
          {own && viewer.role !== "viewer" && <BookingLinkButton lang={lang} compact />}
          {own && viewer.role !== "viewer" && <NewEvent lang={lang} provider={provider} />}
        </div>
      </div>

      {cal?.error && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-800">{cal.error} <Link href="/account#calendar" className="font-medium underline">{L("Open settings", "Abrir configuración")}</Link></p>}
      {cal && !cal.linked && (
        <p className="mt-3 rounded-lg bg-stone-50 px-3 py-2 text-xs text-muted">
          {L("Your Google or Outlook meetings aren't showing yet: link your calendar once and they appear on each day, next to what you logged. ", "Las reuniones de Google u Outlook aún no aparecen: conecta el calendario una vez y aparecen en cada día, junto a lo que registraste. ")}
          <Link href="/connect" className="font-medium text-brand-700">{L("Link my calendar →", "Conectar el calendario →")}</Link>
        </p>
      )}
      {cal?.status.mode === "ics" && <p className="mt-3 text-xs text-muted">{L("Using the older iCal link: Google can take a few hours to pass on new events. ", "Enlace iCal: Google puede tardar unas horas con los nuevos eventos. ")}<Link href="/account#calendar" className="text-brand-700 underline">{L("Connect for instant updates", "Conéctate para actualizaciones inmediatas")}</Link></p>}
      {cal && cal.autoLogged > 0 && <p className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800">{L(`${cal.autoLogged} meeting(s) booked from the CRM were logged on their contacts.`, `${cal.autoLogged} reuniones agendadas desde el CRM se registraron en los contactos.`)}</p>}
      {!own && <p className="mt-3 text-xs text-muted">{L(`What ${person.full_name.split(" ")[0]} logged and has to do. Meetings show only in their own calendar.`, `Qué registró y qué debe hacer ${person.full_name.split(" ")[0]}. Las reuniones aparecen solo en su calendario.`)}</p>}

      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
        <div className="rounded-xl bg-emerald-50 px-3 py-2">
          <p className="text-xs text-emerald-800">{L("Done", "Hecho")}</p>
          <p className="tabular text-2xl font-semibold text-emerald-900">{doneN}</p>
        </div>
        <div className="rounded-xl bg-amber-50 px-3 py-2">
          <p className="text-xs text-amber-800">{L("Still to do", "Por hacer")}</p>
          <p className="tabular text-2xl font-semibold text-amber-900">{stillToDo}</p>
        </div>
        <a href={overdue && isThisWeek ? "#overdue" : undefined} className={clsx("rounded-xl px-3 py-2", overdue ? "bg-red-50" : "bg-stone-50")}>
          <p className={clsx("text-xs", overdue ? "text-red-700" : "text-muted")}>{L("Overdue", "Atrasado")}</p>
          <p className={clsx("tabular text-2xl font-semibold", overdue ? "text-red-800" : "text-stone-500")}>{overdue}</p>
        </a>
        <div className="rounded-xl bg-stone-50 px-3 py-2">
          <p className="text-xs text-muted">{view === "month" ? L("Month completed", "Mes completado") : L("Week completed", "Semana completada")}</p>
          <p className="tabular text-2xl font-semibold">{pct === null ? "–" : `${pct}%`}</p>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-stone-200"><div className="h-full rounded-full bg-emerald-500" style={{ width: `${pct ?? 0}%` }} /></div>
        </div>
      </div>
      {(byType.length > 0 || orders > 0) && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {byType.map((b) => <Badge key={b.value} tone="brand">{b[lang]}: {b.n}</Badge>)}
          {orders > 0 && <Badge tone="green">{L("Orders", "Pedidos")}: {orders}</Badge>}
        </div>
      )}

      <div className="mt-4">
        {view === "list" ? (
          <WeekCalendarView key={monday} days={strip} panels={panels} initial={initial} lang={lang} />
        ) : (
          <CalBoard key={`${view}-${range.from}`} view={view} days={view === "day" ? boardDays.filter((d) => d.date === anchor) : boardDays} items={items} rows={rows} lang={lang} tz={tz}
            provider={provider} canCreate={own && viewer.role !== "viewer"} readOnly={readOnly} selfEmails={selfEmails}
            showFree={Boolean(own && cal?.linked && cal.status.working)} canTick={mineToTick} hrefBase={hrefBase} nav={nav} />
        )}
      </div>

      {toLog.length > 0 && (
        <div className="mt-3 rounded-xl bg-amber-50 px-3 py-2">
          <p className="mb-1 text-xs font-medium text-amber-800">{L("Last week: happened, not logged yet", "Semana pasada: ocurrieron, no registradas")}</p>
          <ul className="divide-y divide-amber-100">
            {toLog.map((r) => (
              <li key={r.ev.uid + r.ev.start} className="flex items-center gap-3 py-1.5">
                <span className="min-w-0 flex-1 truncate text-sm">{r.ev.title || L("(no title)", "(sin título)")} <span className="text-xs text-muted">· {r.contact!.name}</span></span>
                <CalLogButton contactId={r.contact!.id} uid={r.ev.uid} start={r.ev.start} title={r.ev.title} type={r.type} lang={lang} />
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
        <Link href={href("week", addDays(monday, 7))} className="text-xs font-medium text-brand-700">
          {nextPlanned ? L(`Next week: ${nextPlanned} planned →`, `Próxima semana: ${nextPlanned} programados →`) : L("Plan next week →", "Planifica la próxima semana →")}
        </Link>
        <span className="flex flex-wrap gap-1.5">
          {canWrite(viewer) && <UploadLog manager={manager} people={people} />}
          <a href={`/api/export/weekly?week=${monday}&rep=${person.id}`}><Button variant="secondary"><Download size={15} /> Excel</Button></a>
        </span>
      </div>
    </section>
  );
}
