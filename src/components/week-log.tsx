import Link from "@/components/link";
import { ClearFilters } from "@/components/clear-filters";
import { CheckCircle2, ChevronLeft, ChevronRight, Circle, Download } from "lucide-react";
import clsx from "clsx";
import type { createClient } from "@/lib/supabase/server";
import { canWrite, isManager, type Profile } from "@/lib/session";
import { addDays, fmtDate, fmtTime, localDate, weekStart } from "@/lib/dates";
import { ACTIVITY_OUTCOMES, ACTIVITY_TYPES, label } from "@/lib/picklists";
import { loadWeeklyLog, type LogActivity, type LogPlan } from "@/lib/weekly-log";
import { completion, isoWeek, monthTitle, relativeWeek, weekDays } from "@/lib/week-view";
import { Badge, Button, Card, Empty } from "@/components/ui";
import { TaskCheck } from "@/components/task-check";
import { VisitDone } from "@/components/visit-done";
import { UploadLog } from "@/components/upload-log";
import { WeekJump } from "@/components/week-jump";
import { activityHeadline } from "@/lib/invite-log";

type Supa = Awaited<ReturnType<typeof createClient>>;

/**
 * The week, Monday to Sunday: what got done (calls, visits, emails, meetings logged from the calendar,
 * ticked-off tasks) and what is still to do or overdue. Used inside My day (one person, `embedded`)
 * and on /log for the whole team (managers).
 *
 * Embedded in My day, today's open to-dos and earlier open items are already listed above
 * (Today and Overdue), so the day list shows only their count: nothing appears twice.
 */
export async function WeekLog({
  supabase, me, people, repId, week, lang, tz, base, repParam, embedded = false,
}: {
  supabase: Supa;
  me: Profile;
  people: { id: string; full_name: string }[];
  /** whose week; null = the whole team */
  repId: string | null;
  /** any day in the week to show */
  week?: string;
  lang: "en" | "it";
  tz: string;
  /** page the week arrows go to: "/log" or "/" (My day) */
  base: string;
  /** value of ?rep= kept on the arrows */
  repParam?: string;
  embedded?: boolean;
}) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const manager = isManager(me);
  const today = localDate(new Date(), tz);
  const monday = weekStart(/^\d{4}-\d{2}-\d{2}$/.test(week ?? "") ? week! : today);
  const { activities, week: weekItems, plans, nextFrom, nextTo } = await loadWeeklyLog(supabase, monday, repId);
  const names = new Map(people.map((p) => [p.id, p.full_name]));
  const sep = base.includes("?") ? "&" : "?";
  const anchor = embedded ? "#week" : "";
  const qs = (w: string, r = repParam) => `${base}${sep}week=${w}${r ? `&rep=${r}` : ""}${anchor}`;
  const days = weekDays(monday, today, lang);
  const isThisWeek = monday === weekStart(today);
  const rel = relativeWeek(monday, today, lang);

  // Done = calls, visits, emails… logged this week, plus tasks ticked off that didn't log anything.
  const actDay = (a: LogActivity) => localDate(new Date(a.occurred_at), tz);
  const loggedKey = new Set(activities.map((a) => `${actDay(a)}|${a.contact_id ?? ""}`));
  const doneTasks = weekItems.filter((p) => p.done && !(p.contact_id && loggedKey.has(`${p.date}|${p.contact_id}`)));
  const pending = weekItems.filter((p) => !p.done);
  const overdue = pending.filter((p) => p.date < today);
  const doneCount = activities.length + doneTasks.length;
  const pct = completion(doneCount, pending.length);
  const byType = ACTIVITY_TYPES.filter((a) => a.value !== "note").map((a) => ({ ...a, n: activities.filter((x) => x.type === a.value).length })).filter((a) => a.n > 0);
  const orders = activities.filter((a) => a.outcome === "order").length;
  const reps = repId ? [repId] : Array.from(new Set([...activities.map((a) => a.owner_id), ...weekItems.map((p) => p.owner_id), ...plans.map((p) => p.owner_id)]));
  const who = (id: string) => (reps.length > 1 ? <span className="hidden w-20 shrink-0 truncate text-right text-xs text-muted sm:block">{names.get(id)?.split(" ")[0]}</span> : null);
  // Only the person themselves ticks off their own to-dos.
  const mineToTick = canWrite(me) && (!repId || repId === me.id || manager);

  const PendingRow = ({ p }: { p: LogPlan }) => (
    <li className="flex items-center gap-3 py-2 text-sm">
      {p.task_id && mineToTick ? (p.kind === "visit" ? null : <TaskCheck id={p.task_id} title={L("Done", "Hecho")} />) : <Circle size={18} className="shrink-0 text-stone-300" />}
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{p.title}</p>
        <p className="truncate text-xs text-muted">
          {p.contact_id ? <Link href={`/contacts/${p.contact_id}`} className="hover:text-brand-700">{p.contact}</Link> : p.company_id ? <Link href={`/companies/${p.company_id}`} className="hover:text-brand-700">{p.company}</Link> : p.contact}
          {p.contact_id && p.company ? ` · ${p.company}` : ""}
          {!p.task_id && <span className="text-stone-400"> · {L("next step", "próximo paso")}</span>}
        </p>
      </div>
      {p.date < today && <Badge tone="red">{L("Overdue", "Atrasado")}</Badge>}
      {p.task_id && p.kind === "visit" && mineToTick && <VisitDone taskId={p.task_id} lang={lang} />}
      {who(p.owner_id)}
    </li>
  );
  const DoneActRow = ({ a }: { a: LogActivity }) => (
    <li className="flex items-center gap-3 py-2 text-sm">
      <CheckCircle2 size={18} className="shrink-0 text-emerald-600" />
      <div className="min-w-0 flex-1">
        <p className="truncate">
          <b className="font-medium">{activityHeadline(a, label(ACTIVITY_TYPES, a.type, lang), null, lang)}</b>
          {a.contact && <> · {a.contact_id ? <Link href={`/contacts/${a.contact_id}`} className="hover:text-brand-700">{a.contact}</Link> : a.contact}</>}
          {a.company && <span className="text-muted"> · {a.company}</span>}
          {a.state && <span className="text-muted"> ({a.state})</span>}
        </p>
        {a.body && <p className="line-clamp-1 text-xs text-muted">{a.body}</p>}
      </div>
      {a.outcome && <Badge tone={a.outcome === "order" ? "green" : "neutral"}>{label(ACTIVITY_OUTCOMES, a.outcome, lang)}</Badge>}
      <span className="tabular w-12 shrink-0 text-right text-xs text-muted">{fmtTime(a.occurred_at, lang, tz)}</span>
      {who(a.owner_id)}
    </li>
  );
  const DoneTaskRow = ({ p }: { p: LogPlan }) => (
    <li className="flex items-center gap-3 py-2 text-sm">
      <CheckCircle2 size={18} className="shrink-0 text-emerald-600" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-stone-600 line-through decoration-stone-300">{p.title}</p>
        {(p.contact || p.company) && <p className="truncate text-xs text-muted">{p.contact ?? p.company}{p.contact && p.company ? ` · ${p.company}` : ""}</p>}
      </div>
      {who(p.owner_id)}
    </li>
  );

  const exportBtn = <a href={`/api/export/weekly?week=${monday}${repId ? `&rep=${repId}` : ""}`}><Button variant="secondary"><Download size={15} /> Excel</Button></a>;
  const upload = canWrite(me) && <UploadLog manager={manager} people={people} />;

  const strip = (
    <section id="week" className="scroll-mt-20 rounded-2xl border border-line bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)] sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          {embedded && <p className="text-xs font-semibold uppercase tracking-wide text-muted">{L("My week", "Mi semana")}</p>}
          <h2 className="text-xl font-semibold tracking-tight">{monthTitle(monday, lang)}</h2>
          <p className="text-xs text-muted">{L("Week", "Semana")} {isoWeek(monday)} · {fmtDate(monday, lang)} – {fmtDate(addDays(monday, 6), lang)}{rel ? ` · ${rel}` : ""}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Link href={qs(addDays(monday, -7))} className="rounded-lg border border-line bg-white p-2 hover:bg-stone-50" aria-label={L("Previous week", "Semana anterior")}><ChevronLeft size={16} /></Link>
          <Link href={qs(today)} className={clsx("rounded-lg border px-3 py-1.5 text-sm font-medium", isThisWeek ? "border-line bg-stone-50 text-muted" : "border-brand-600 bg-brand-600 text-white hover:bg-brand-700")}>{L("This week", "Esta semana")}</Link>
          <Link href={qs(addDays(monday, 7))} className="rounded-lg border border-line bg-white p-2 hover:bg-stone-50" aria-label={L("Next week", "Semana siguiente")}><ChevronRight size={16} /></Link>
          <WeekJump value={monday} rep={repParam} label={L("Go to date", "Ir a fecha")} base={base} />
          {embedded && <>{upload}{exportBtn}</>}
        </div>
      </div>

      <div className="mt-4 grid grid-cols-7 gap-1.5 sm:gap-2">
        {days.map((d) => {
          const done = activities.filter((a) => actDay(a) === d.date).length + doneTasks.filter((p) => p.date === d.date).length;
          const open = pending.filter((p) => p.date === d.date).length;
          return (
            <a key={d.date} href={`#day-${d.date}`} className={clsx(
              "flex flex-col items-center rounded-xl border px-1 py-2 text-center transition hover:border-brand-500/50",
              d.isToday ? "border-brand-600 bg-brand-50" : d.isWeekend ? "border-line bg-stone-50" : "border-line bg-white",
            )}>
              <span className={clsx("text-[11px] font-semibold uppercase tracking-wide", d.isToday ? "text-brand-700" : "text-muted")}>{d.weekday}</span>
              <span className={clsx("tabular text-xl font-semibold leading-tight sm:text-2xl", d.isToday ? "text-brand-700" : d.isPast ? "text-stone-500" : "text-ink")}>{d.dayNum}</span>
              <span className="text-[10px] uppercase text-muted">{d.month}</span>
              <span className="mt-1 flex h-4 items-center gap-1 text-[10px] font-medium">
                {done > 0 && <span className="rounded-full bg-emerald-100 px-1.5 text-emerald-800" title={L("Done", "Hecho")}>{done}</span>}
                {open > 0 && <span className={clsx("rounded-full px-1.5", d.isPast ? "bg-red-100 text-red-700" : "bg-amber-100 text-amber-800")} title={L("Still to do", "Por hacer")}>{open}</span>}
              </span>
            </a>
          );
        })}
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl bg-emerald-50 px-3 py-2">
          <p className="text-xs text-emerald-800">{L("Done", "Hecho")}</p>
          <p className="tabular text-2xl font-semibold text-emerald-900">{doneCount}</p>
        </div>
        <div className="rounded-xl bg-amber-50 px-3 py-2">
          <p className="text-xs text-amber-800">{L("Still to do", "Por hacer")}</p>
          <p className="tabular text-2xl font-semibold text-amber-900">{pending.length}</p>
        </div>
        <div className={clsx("rounded-xl px-3 py-2", overdue.length ? "bg-red-50" : "bg-stone-50")}>
          <p className={clsx("text-xs", overdue.length ? "text-red-700" : "text-muted")}>{L("Overdue", "Atrasado")}</p>
          <p className={clsx("tabular text-2xl font-semibold", overdue.length ? "text-red-800" : "text-stone-500")}>{overdue.length}</p>
        </div>
        <div className="rounded-xl bg-stone-50 px-3 py-2">
          <p className="text-xs text-muted">{L("Week completed", "Semana completada")}</p>
          <p className="tabular text-2xl font-semibold">{pct === null ? "–" : `${pct}%`}</p>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-stone-200"><div className="h-full rounded-full bg-emerald-500" style={{ width: `${pct ?? 0}%` }} /></div>
        </div>
      </div>

      {(byType.length > 0 || orders > 0) && (
        <div className="mt-3 flex flex-wrap gap-2">
          {byType.map((b) => <Badge key={b.value} tone="brand">{b[lang]}: {b.n}</Badge>)}
          {orders > 0 && <Badge tone="green">{L("Orders", "Pedidos")}: {orders}</Badge>}
        </div>
      )}

      {manager && !embedded && (
        <div className="mt-3 flex flex-wrap gap-1.5 border-t border-line pt-3">
          <Link href={qs(monday, "all")} className={`rounded-full border px-2.5 py-1 text-xs ${!repId ? "border-brand-600 bg-brand-600 text-white" : "border-line bg-white"}`}>{L("Whole team", "Todo el equipo")}</Link>
          {people.map((p) => (
            <Link key={p.id} href={`/?rep=${p.id}&week=${monday}#week`} className="rounded-full border border-line bg-white px-2.5 py-1 text-xs">{p.full_name.split(" ")[0]}</Link>
          ))}
          {!isThisWeek && <ClearFilters lang={lang} href={`${base}${sep}rep=all`} />}
        </div>
      )}
    </section>
  );

  const dayList = (
    <div className="space-y-3">
      {days.map((d) => {
        const acts = activities.filter((a) => actDay(a) === d.date);
        const tasksDone = doneTasks.filter((p) => p.date === d.date);
        const allOpen = pending.filter((p) => p.date === d.date);
        // In My day, today's to-dos and anything already late are listed at the top of the page.
        const shownAbove = embedded && isThisWeek && d.date <= today;
        const open = shownAbove ? [] : allOpen;
        const empty = !acts.length && !tasksDone.length && !allOpen.length;
        return (
          <section key={d.date} id={`day-${d.date}`} className={clsx("scroll-mt-20 rounded-2xl border bg-white px-4 py-3", d.isToday ? "border-brand-500/60 ring-1 ring-brand-500/20" : "border-line")}>
            <header className="flex items-baseline justify-between gap-2">
              <h3 className="text-sm font-semibold">
                {d.weekdayLong} <span className="font-normal text-muted">{d.dayNum} {d.month}</span>
                {d.isToday && <span className="ml-2 align-middle"><Badge tone="brand">{L("Today", "Hoy")}</Badge></span>}
              </h3>
              {!empty && <span className="text-xs text-muted">{acts.length + tasksDone.length} {L("done", "hechos")}{allOpen.length ? ` · ${allOpen.length} ${L("to do", "por hacer")}` : ""}</span>}
            </header>
            {empty ? (
              <p className="py-1 text-xs text-stone-400">{d.isPast ? L("Nothing logged.", "Nada registrado.") : d.isWeekend ? L("Weekend.", "Fin de semana.") : L("Nothing planned yet.", "Nada programado.")}</p>
            ) : (
              <>
                {(open.length > 0 || acts.length > 0 || tasksDone.length > 0) && (
                  <ul className="mt-1 divide-y divide-line">
                    {open.map((p) => <PendingRow key={p.key} p={p} />)}
                    {acts.map((a) => <DoneActRow key={a.id} a={a} />)}
                    {tasksDone.map((p) => <DoneTaskRow key={p.key} p={p} />)}
                  </ul>
                )}
                {shownAbove && allOpen.length > 0 && (
                  <a href={d.isToday ? "#today" : "#overdue"} className={clsx("mt-1 block text-xs font-medium", d.isToday ? "text-amber-800" : "text-red-700")}>
                    {d.isToday ? L(`${allOpen.length} to do today: see Today above ↑`, `${allOpen.length} por hacer hoy: ver Hoy arriba ↑`) : L(`${allOpen.length} still open: see Overdue above ↑`, `${allOpen.length} aún abiertos: ver Atrasados arriba ↑`)}
                  </a>
                )}
              </>
            )}
          </section>
        );
      })}
    </div>
  );

  const nextWeek = (
    <Card title={`${L("Next week: planned", "Próxima semana: programado")} (${fmtDate(nextFrom, lang)}–${fmtDate(nextTo, lang)})`}>
      {plans.length === 0 ? <Empty>{L("Nothing planned yet. Set follow-up dates on contacts, or use Plan a day, to fill next week.", "Nada programado. Pon fechas de seguimiento o usa Planificar ruta.")}</Empty> : (
        <ul className="divide-y divide-line">
          {plans.map((p) => (
            <li key={p.key} className="flex gap-3 py-2 text-sm">
              <span className="tabular w-14 shrink-0 text-xs text-muted">{new Intl.DateTimeFormat(lang === "it" ? "es-PE" : "en-US", { weekday: "short", timeZone: "UTC" }).format(new Date(`${p.date}T12:00:00Z`))} {Number(p.date.slice(8))}</span>
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{p.title}</p>
                <p className="truncate text-xs text-muted">{p.contact_id ? <Link href={`/contacts/${p.contact_id}`} className="hover:text-brand-700">{p.contact}</Link> : p.contact}{p.company && p.contact ? ` · ${p.company}` : p.company ?? ""}</p>
              </div>
              {reps.length > 1 && <span className="w-16 shrink-0 truncate text-right text-xs text-muted">{names.get(p.owner_id)?.split(" ")[0]}</span>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );

  if (embedded) {
    return (
      <div className="space-y-3">
        {strip}
        {dayList}
        {nextWeek}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{L("Team week", "La semana del equipo")}</h1>
          <p className="text-sm text-muted">{L("What the team got done this week, what is still open, and what is planned next. Tap a name to open that person's My day.", "Qué hizo el equipo esta semana, qué queda abierto y qué está programado. Toca un nombre para abrir Su día.")}</p>
        </div>
        <div className="flex flex-wrap gap-2">{upload}{exportBtn}</div>
      </div>
      {strip}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-5">
        <div className="lg:col-span-3">{dayList}</div>
        <div className="space-y-5 lg:col-span-2">
          {nextWeek}
          {overdue.length > 0 && isThisWeek && (
            <p className="rounded-xl bg-red-50 px-3 py-2 text-xs text-red-800">{L(`${overdue.length} item(s) from earlier this week are still open.`, `${overdue.length} tareas de inicio de semana siguen abiertas.`)}</p>
          )}
        </div>
      </div>
    </div>
  );
}
