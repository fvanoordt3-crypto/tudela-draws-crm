import Link from "@/components/link";
import { CalendarDays } from "lucide-react";
import { loadCalendar, type CalRow } from "@/app/actions/calendar";
import { addDays, localDate, weekStart } from "@/lib/dates";
import { Card } from "@/components/ui";
import { getTz, requireProfile } from "@/lib/session";
import { CalLogButton } from "./cal-log-button";
import { NewEvent } from "./new-event";
import { CalendarDay } from "./calendar-day";
import type { Lang } from "@/lib/i18n";

/**
 * My Day: my calendar, opening on today (yesterday, tomorrow and the week one tap away), matched to my contacts.
 * Each booking opens with its details and can be changed (time, agenda) straight into Google/Outlook. New events can be added from here
 * (with invites to contacts); events booked from the CRM are logged by themselves once over, others in one tap.
 */
export async function CalendarCard({ lang: raw }: { lang: Lang }) {
  const lang = raw === "it" ? "it" : "en";
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const title = <span className="flex items-center gap-2"><CalendarDays size={15} className="text-brand-600" /> {L("My calendar", "Mi calendario")}</span>;
  const cal = await loadCalendar();
  const tz = await getTz();
  const provider = cal.status.mode === "google" || cal.status.mode === "microsoft" ? cal.status.mode : null;
  if (!cal.linked) {
    return (
      <Card title={title} action={<NewEvent lang={lang} provider={null} />}>
        <p className="text-sm text-muted">{L("Not linked yet. Connect your Google or Outlook calendar once: your week shows up here, matched to your contacts, and events you add from the CRM go straight into it with the invites.", "Aún no conectado. Conecta una vez el calendario de Google u Outlook: la semana aparece aquí, vinculada a tus contactos, y los eventos creados desde el CRM van directo con las invitaciones.")}</p>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
          <Link href="/log" className="text-sm font-medium text-brand-700">{L("See my whole week (Weekly log) →", "Ver toda la semana (Reporte semanal) →")}</Link>
          <Link href="/connect" className="text-sm font-medium text-muted hover:text-ink">{L("Link my calendar →", "Conectar el calendario →")}</Link>
        </div>
      </Card>
    );
  }
  const today = localDate(new Date(), tz);
  const now = Date.now();
  const monday = weekStart(today);
  const isOver = (r: CalRow) => (r.ev.allDay ? r.day < today : Date.parse(r.ev.end) < now);
  const toLog = cal.rows.filter((r) => !r.logged && r.contact && isOver(r) && r.day >= addDays(monday, -7) && r.day < monday);
  const me = await requireProfile();
  const selfEmails = [me.email, cal.status.email].filter((e): e is string => Boolean(e));

  return (
    <Card
      title={title}
      action={
        <span className="flex items-center gap-2">
          {cal.status.working
            ? <Link href="/account#calendar" className="hidden items-center gap-1 text-xs font-medium text-emerald-700 sm:flex"><span className="h-2 w-2 rounded-full bg-emerald-500" /> {L("Linked", "Conectado")}</Link>
            : <Link href="/account#calendar" className="flex items-center gap-1 text-xs font-medium text-red-700"><span className="h-2 w-2 rounded-full bg-red-500" /> {L("Not working: fix", "No funciona: arréglalo")}</Link>}
          <Link href="/log" className="text-xs font-medium text-brand-700">{L("Whole week", "Semana")}</Link>
          <NewEvent lang={lang} provider={provider} />
        </span>
      }
    >
      {cal.error && <p className="mb-2 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-800">{cal.error} <Link href="/account#calendar" className="font-medium underline">{L("Open settings", "Abrir configuración")}</Link></p>}
      {cal.status.mode === "ics" && <p className="mb-2 text-xs text-muted">{L("Using the older iCal link: Google can take a few hours to pass on new events. ", "Enlace iCal: Google puede tardar unas horas con los nuevos eventos. ")}<Link href="/account#calendar" className="text-brand-700 underline">{L("Connect for instant updates", "Conéctate para actualizaciones inmediatas")}</Link></p>}
      {cal.autoLogged > 0 && <p className="mb-2 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800">{L(`${cal.autoLogged} meeting(s) booked from the CRM were logged on their contacts.`, `${cal.autoLogged} reuniones agendadas desde el CRM se registraron en los contactos.`)}</p>}

      <CalendarDay rows={cal.rows} today={today} lang={lang} tz={tz} now={now} provider={provider} readOnly={me.role === "viewer"} selfEmails={selfEmails} />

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
    </Card>
  );
}
