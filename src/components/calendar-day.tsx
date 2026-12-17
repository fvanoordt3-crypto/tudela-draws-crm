"use client";

import { zonedIso, zoneHm, zoneYmd } from "@/lib/time-zones";
import { useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { Check, ChevronLeft, ChevronRight, Clock, ExternalLink, MapPin, Pencil, User, Users, Video } from "lucide-react";
import Link from "@/components/link";
import { Modal } from "@/components/modal";
import { Badge, Button, Input, Textarea } from "@/components/ui";
import { CalLogButton } from "./cal-log-button";
import { AddGuest } from "./add-guest";
import { updateCalendarEvent, type CalRow } from "@/app/actions/calendar";
import { PlaceInput, PlaceLink } from "@/components/place-input";
import { WhenPicker } from "@/components/when-picker";
import { WalkInCard } from "@/components/walk-in-card";
import { RecordMeetingButton } from "@/components/record-meeting";
import { addDays, weekStart } from "@/lib/dates";
import { meetingName } from "@/lib/meeting-link";

type Lang = "en" | "it";
const localYmd = (d: Date, tz: string) => zoneYmd(d, tz);
const localHm = (d: Date, tz: string) => zoneHm(d, tz);

/**
 * My Day calendar, one day at a time: it opens on TODAY (what I have to do now), with yesterday,
 * tomorrow and the rest of the week one tap away. Every booking opens: full details, guests,
 * agenda, and (when I organise it) change the time or the agenda straight into Google/Outlook.
 */
export function CalendarDay(p: {
  rows: CalRow[]; today: string; lang: Lang; tz: string; now: number;
  provider: "google" | "microsoft" | null; readOnly: boolean; selfEmails: string[];
}) {
  const { rows, today, lang, tz } = p;
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const loc = lang === "it" ? "es-PE" : "en-US";
  const [day, setDay] = useState(today);
  const [open, setOpen] = useState<CalRow | null>(null);
  // The calendar is loaded from last week to two weeks ahead; further than that is the Weekly log's job.
  const first = addDays(weekStart(today), -7), last = addDays(today, 14);
  const go = (d: string) => setDay(d < first ? first : d > last ? last : d);

  const fmtDay = (d: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(loc, { ...o, timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));
  const time = (iso: string) => new Intl.DateTimeFormat(loc, { timeZone: tz, hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
  const label = day === today ? L("Today", "Hoy") : day === addDays(today, -1) ? L("Yesterday", "Ayer") : day === addDays(today, 1) ? L("Tomorrow", "Mañana") : null;
  const list = rows.filter((r) => r.day === day);
  const isOver = (r: CalRow) => (r.ev.allDay ? r.day < today : Date.parse(r.ev.end) < p.now);
  const monday = weekStart(day);
  const week = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  const count = useMemo(() => { const m = new Map<string, number>(); for (const r of rows) m.set(r.day, (m.get(r.day) ?? 0) + 1); return m; }, [rows]);
  const nowIdx = day === today ? list.findIndex((r) => !isOver(r)) : -1;

  return (
    <div>
      {/* Day picker: Yesterday · Today · Tomorrow, arrows, and the week with how many events each day */}
      <div className="mb-2 flex items-center gap-1.5">
        <button type="button" onClick={() => go(addDays(day, -1))} disabled={day <= first} className="rounded-lg border border-line p-1.5 text-muted hover:text-ink disabled:opacity-30" aria-label={L("Previous day", "Día anterior")}><ChevronLeft size={15} /></button>
        <div className="min-w-0 flex-1 text-center">
          <p className="truncate text-sm font-semibold">{label ? `${label}, ` : ""}{fmtDay(day, { weekday: "long", day: "numeric", month: "long" })}</p>
        </div>
        <button type="button" onClick={() => go(addDays(day, 1))} disabled={day >= last} className="rounded-lg border border-line p-1.5 text-muted hover:text-ink disabled:opacity-30" aria-label={L("Next day", "Día siguiente")}><ChevronRight size={15} /></button>
      </div>
      <div className="mb-3 flex flex-wrap items-center justify-center gap-1">
        {[[-1, L("Yesterday", "Ayer")], [0, L("Today", "Hoy")], [1, L("Tomorrow", "Mañana")]].map(([n, t]) => {
          const d = addDays(today, n as number);
          return (
            <button key={n} type="button" onClick={() => go(d)} className={clsx("rounded-full border px-3 py-1 text-xs font-medium", day === d ? "border-brand-600 bg-brand-600 text-white" : "border-line bg-white text-stone-700 hover:border-brand-500/40")}>
              {t}{count.get(d) ? <span className={clsx("ml-1 tabular", day === d ? "text-white/80" : "text-muted")}>{count.get(d)}</span> : null}
            </button>
          );
        })}
      </div>
      <div className="mb-3 grid grid-cols-7 gap-1">
        {week.map((d) => (
          <button key={d} type="button" onClick={() => go(d)} disabled={d < first || d > last}
            className={clsx("rounded-lg px-0.5 py-1 text-center text-[11px] leading-tight disabled:opacity-30", d === day ? "bg-brand-50 font-semibold text-brand-800 ring-1 ring-brand-500/40" : "hover:bg-stone-50", d === today && d !== day && "text-brand-700")}>
            <span className="block">{fmtDay(d, { weekday: "short" }).replace(".", "")}</span>
            <span className="block tabular">{Number(d.slice(8, 10))}</span>
            <span className={clsx("mx-auto mt-0.5 block h-1.5 w-1.5 rounded-full", count.get(d) ? "bg-brand-500" : "bg-transparent")} />
          </button>
        ))}
      </div>

      {list.length ? (
        <ul className="divide-y divide-line">
          {list.map((r, i) => {
            const over = isOver(r);
            return (
              <li key={r.ev.uid + r.ev.start}>
                {i === nowIdx && i > 0 && <p className="flex items-center gap-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-brand-700"><span className="h-px flex-1 bg-brand-500/50" />{L("Now", "Ahora")}<span className="h-px flex-1 bg-brand-500/50" /></p>}
                <div className={clsx("flex items-start gap-3 py-2", over && "opacity-70")}>
                  <button type="button" onClick={() => setOpen(r)} className="flex min-w-0 flex-1 items-start gap-3 rounded-lg text-left hover:bg-stone-50">
                    <span className="tabular w-12 shrink-0 pt-0.5 text-xs text-muted">{r.ev.allDay ? L("all day", "día") : time(r.ev.start)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{r.ev.title || L("(no title)", "(sin título)")}</span>
                      <span className="block truncate text-xs text-muted">
                        {r.contacts.length ? r.contacts.map((c) => c.name).join(", ") + (r.contacts[0].company ? ` · ${r.contacts[0].company}` : "") : r.unknown.length ? L(`${r.unknown.length} guest(s) not in the CRM`, `${r.unknown.length} invitados no están en el CRM`) : ""}
                        {r.ev.video ? <span className="ml-1.5 inline-flex items-center gap-0.5"><Video size={11} />{meetingName(r.ev.video)}</span> : r.ev.location ? <span className="ml-1.5 inline-flex items-center gap-0.5"><MapPin size={11} />{r.ev.location}</span> : null}
                      </span>
                    </span>
                  </button>
                  {r.logged ? <span className="flex shrink-0 items-center gap-1 pt-0.5 text-xs text-emerald-700"><Check size={13} /> {L("Logged", "Registrado")}</span>
                    : over && r.contact && !p.readOnly ? <CalLogButton contactId={r.contact.id} uid={r.ev.uid} start={r.ev.start} title={r.ev.title} type={r.type} lang={lang} />
                    : null}
                </div>
              </li>
            );
          })}
        </ul>
      ) : <p className="py-3 text-center text-sm text-stone-400">{L("Nothing in the calendar this day.", "Nada en el calendario este día.")}</p>}

      {open && <EventSheet r={open} lang={lang} tz={tz} provider={p.provider} readOnly={p.readOnly} selfEmails={p.selfEmails} onClose={() => setOpen(null)} />}
    </div>
  );
}

/** One booking: everything about it, and (if I organise it) change the time, place or agenda in Google/Outlook. */
export function EventSheet({ r, lang, tz, provider, readOnly, selfEmails, onClose }: { r: CalRow; lang: Lang; tz: string; provider: "google" | "microsoft" | null; readOnly: boolean; selfEmails: string[]; onClose: () => void }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const loc = lang === "it" ? "es-PE" : "en-US";
  const router = useRouter();
  const ev = r.ev;
  const calName = provider === "microsoft" ? "Outlook" : "Google Calendar";
  const canEdit = Boolean(ev.id && ev.canEdit && provider && !readOnly && !ev.allDay);
  const startD = new Date(ev.start), endD = new Date(ev.end);
  const mins = ev.allDay ? 0 : Math.max(5, Math.round((endD.getTime() - startD.getTime()) / 60000));
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(ev.title);
  const [day, setDay] = useState(ev.allDay ? ev.start.slice(0, 10) : localYmd(startD, tz));
  const [at, setAt] = useState(ev.allDay ? "09:00" : localHm(startD, tz));
  const [minutes, setMinutes] = useState(mins || 30);
  const [where, setWhere] = useState(ev.location);
  const [notes, setNotes] = useState(ev.notes ?? ev.description);
  const [notify, setNotify] = useState(true);
  const [msg, setMsg] = useState<{ ok?: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  const when = ev.allDay
    ? new Intl.DateTimeFormat(loc, { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${ev.start.slice(0, 10)}T12:00:00Z`)) + ` · ${L("all day", "todo el día")}`
    : `${new Intl.DateTimeFormat(loc, { timeZone: tz, weekday: "long", day: "numeric", month: "long" }).format(startD)} · ${new Intl.DateTimeFormat(loc, { timeZone: tz, hour: "2-digit", minute: "2-digit" }).format(startD)}–${new Intl.DateTimeFormat(loc, { timeZone: tz, hour: "2-digit", minute: "2-digit", timeZoneName: "short" }).format(endD)}`;
  const self = new Set(selfEmails.map((e) => e.toLowerCase()));
  const byMail = new Map(r.contacts.filter((c) => c.email).map((c) => [c.email!, c]));
  const unknown = new Set(r.unknown);
  const guests = ev.attendees.filter((a) => !self.has(a));
  const notesTrim = (ev.notes ?? ev.description).trim();
  const otherGuests = guests.some((g) => !self.has(g));
  // "Before you walk in": for meetings still to come (or under way) with someone we know in the CRM.
  const briefCompany = r.contacts.find((c) => c.company_id)?.company_id ?? null;
  const showBrief = r.contacts.length > 0 && endD.getTime() > Date.now();
  // Record meeting (15 Dec): on the guest who is in the CRM, saved on this meeting's own entry.
  const recContact = r.contacts.find((c) => c.email && guests.includes(c.email)) ?? r.contacts[0] ?? null;
  const canRecord = Boolean(recContact && !readOnly && !ev.allDay && endD.getTime() > Date.now() - 12 * 3600000);
  const [askRec, setAskRec] = useState(false);
  const recStart = useRef<(() => void) | null>(null);
  const recKind = r.type === "call" || r.type === "visit" ? r.type : "meeting";

  const save = () => start(async () => {
    setMsg(null);
    const startIso = zonedIso(day, at, tz); // the AE's own time zone, as in New event
    const timeChanged = startIso !== new Date(ev.start).toISOString() || minutes !== mins;
    const res = await updateCalendarEvent({
      id: ev.id!, oldNotes: ev.notes ?? ev.description, oldStartIso: ev.start, oldTitle: ev.title, lang, notify: notify && otherGuests,
      title: title !== ev.title ? title : undefined,
      startIso: timeChanged ? startIso : undefined, minutes: timeChanged ? minutes : undefined,
      location: where !== ev.location ? where : undefined,
      notes: notes !== (ev.notes ?? ev.description) ? notes : undefined,
    });
    if ("error" in res) { setMsg({ text: res.error }); return; }
    setMsg({ ok: true, text: notify && otherGuests ? L(`Saved in ${calName}. Guests get the update.`, `Guardado en ${calName}. Los invitados reciben la actualización.`) : L(`Saved in ${calName}.`, `Guardado en ${calName}.`) });
    setEditing(false);
    router.refresh();
  });

  return (
    <Modal onClose={onClose} className="max-w-lg">
      {!editing ? (
        <div className="space-y-3 text-sm">
          <div className="flex items-start justify-between gap-3">
            <h2 className="text-base font-semibold">{ev.title || L("(no title)", "(sin título)")}</h2>
            {r.logged && <Badge tone="green">{L("Logged", "Registrado")}</Badge>}
          </div>
          <p className="flex items-start gap-2 text-stone-700"><Clock size={15} className="mt-0.5 shrink-0 text-muted" />{when}</p>
          {ev.location && <p className="flex items-start gap-2 text-stone-700"><MapPin size={15} className="mt-0.5 shrink-0 text-muted" /><PlaceLink place={ev.location} lang={lang} className="break-words" /></p>}
          {(ev.video || canRecord) && (
            <div className="flex flex-wrap items-center gap-2">
              {ev.video && <a href={ev.video} target="_blank" rel="noopener noreferrer"
                // joe 15 Dec: Join asks "Record this meeting?" first (when the guest is in the CRM).
                onClick={(e) => { if (canRecord && !askRec) { e.preventDefault(); setAskRec(true); } }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700"><Video size={16} /> {L("Join", "Unirse")} {meetingName(ev.video)}</a>}
              {canRecord && recContact && (
                <RecordMeetingButton contactId={recContact.id} companyId={recContact.company_id ?? null} kind={recKind} startRef={recStart}
                  calendar={{ uid: ev.uid, start: ev.start, title: ev.title, location: ev.location }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-4 py-2 text-sm font-semibold text-stone-800 hover:bg-stone-50"
                  onSaved={() => router.refresh()} />
              )}
              {askRec && ev.video && (
                <div className="flex w-full flex-wrap items-center gap-2 rounded-lg border border-brand-100 bg-brand-50 px-3 py-2 text-sm">
                  <span className="font-medium">{L("Record this meeting?", "¿Grabar esta reunión?")}</span>
                  <button type="button" onClick={() => {
                    setAskRec(false);
                    // Same tap: the browser asks to share the meeting's sound (recording starts at once), and the
                    // meeting opens in its own window beside the CRM, so it shows up in the share list right away.
                    recStart.current?.();
                    const W = window.screen.availWidth, H = window.screen.availHeight;
                    const w = window.open(ev.video!, "tudela-meeting", `popup,width=${Math.round(W * 0.62)},height=${H},left=${Math.round(W * 0.38)},top=0`);
                    if (w) { try { w.opener = null; } catch { /* other site */ } } else window.open(ev.video!, "_blank", "noopener");
                  }} className="rounded-lg bg-brand-600 px-3 py-1 text-xs font-semibold text-white hover:bg-brand-700">{L("Yes, record", "Sí, grabar")}</button>
                  <button type="button" onClick={() => { setAskRec(false); window.open(ev.video!, "_blank", "noopener"); }} className="rounded-lg border border-line bg-white px-3 py-1 text-xs font-medium hover:bg-stone-50">{L("No, just join", "No, solo entrar")}</button>
                  <span className="w-full text-[11px] text-muted">{L("Yes opens the meeting and asks which tab to share: pick the meeting and keep \"Share tab audio\" on. Both sides are recorded until you close the meeting.", "Sí abre la reunión y pregunta qué pestaña compartir: elige la reunión y deja activo \"Compartir audio de la pestaña\". Graba ambas partes hasta que cierres la reunión.")}</span>
                </div>
              )}
            </div>
          )}
          {showBrief && <WalkInCard companyId={briefCompany} contactIds={r.contacts.map((c) => c.id)} lang={lang} />}

          {guests.length > 0 && (
            <div>
              <p className="mb-1 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted"><Users size={13} /> {L("Guests", "Invitados")}</p>
              <ul className="space-y-1">
                {guests.map((g) => {
                  const c = byMail.get(g);
                  return (
                    <li key={g} className="flex flex-wrap items-center gap-2">
                      {c ? <Link href={`/contacts/${c.id}`} className="inline-flex items-center gap-1 font-medium text-brand-700"><User size={13} />{c.name}{c.company ? <span className="font-normal text-muted"> · {c.company}</span> : null}</Link>
                        : unknown.has(g) ? <AddGuest email={g} lang={lang} />
                        : <span className="text-stone-600">{g}{ev.organizer === g ? <span className="ml-1 text-xs text-muted">({L("organiser", "organizador")})</span> : null}</span>}
                    </li>
                  );
                })}
              </ul>
              {/* Matched by name in the title, not by email */}
              {r.contacts.filter((c) => !c.email || !guests.includes(c.email)).map((c) => (
                <Link key={c.id} href={`/contacts/${c.id}`} className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-brand-700"><User size={12} />{c.name}</Link>
              ))}
            </div>
          )}

          <div>
            <p className="mb-1 text-xs font-medium uppercase tracking-wide text-muted">{L("Agenda / description", "Agenda / descripción")}</p>
            {notesTrim ? <p className="max-h-60 overflow-auto whitespace-pre-wrap break-words rounded-xl bg-stone-50 px-3 py-2 text-[13px] text-stone-800">{notesTrim}</p>
              : <p className="text-xs text-stone-400">{L("No agenda yet.", "Sin agenda.")}</p>}
          </div>

          {msg && <p className={clsx("rounded-lg px-3 py-2 text-xs", msg.ok ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-800")}>{msg.text}</p>}
          {!canEdit && ev.id && provider && !readOnly && !ev.allDay && (
            <p className="text-xs text-muted">{L(`Organised by ${ev.organizer ?? "someone else"}: only they can change the time or agenda for everyone. Open it in ${calName} to reply or add your own notes.`, `Organizado por ${ev.organizer ?? "otra persona"}: solo el organizador puede cambiar horario o agenda para todos. Ábrelo en ${calName} para responder o agregar tus notas.`)}</p>
          )}
          {!ev.id && <p className="text-xs text-muted">{L("To change bookings from here, connect your calendar in Account (instead of the iCal link).", "Para editar los eventos desde aquí, conecta el calendario en Cuenta (en vez del enlace iCal).")}</p>}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            {ev.link && <a href={ev.link} target="_blank" rel="noopener noreferrer" className="mr-auto inline-flex items-center gap-1 text-xs font-medium text-brand-700">{L(`Open in ${calName}`, `Abrir en ${calName}`)} <ExternalLink size={12} /></a>}
            <Button variant="secondary" onClick={onClose}>{L("Close", "Cerrar")}</Button>
            {canEdit && <Button onClick={() => { setMsg(null); setEditing(true); }}><Pencil size={14} /> {L("Change time or agenda", "Cambiar horario o agenda")}</Button>}
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <h2 className="text-base font-semibold">{L("Change the booking", "Editar el evento")} <span className="ml-1 text-xs font-normal text-muted">→ {calName}</span></h2>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={L("Title", "Título")} />
          <WhenPicker day={day} setDay={setDay} time={at} setTime={setAt} minutes={minutes} setMinutes={setMinutes} lang={lang} />
          <PlaceInput value={where} onChange={setWhere} lang={lang} contactIds={r.contacts.map((c) => c.id)} placeholder={L("Where (optional): their store, a coffee shop, an address", "Dónde (opcional): la tienda, un café, una dirección")} />
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={7} placeholder={L("Agenda: what you'll cover, what to bring, questions to ask", "Agenda: temas, qué llevar, preguntas por hacer")} />
          {otherGuests && <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} /> {L("Email the guests about the change", "Avisar a los invitados por correo del cambio")}</label>}
          {msg && !msg.ok && <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-800">{msg.text}</p>}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setEditing(false)} disabled={pending}>{L("Back", "Volver")}</Button>
            <Button onClick={save} disabled={pending || !title.trim() || !day || !at}>{pending ? L("Saving…", "Guardando…") : L(`Save in ${calName}`, `Guardar en ${calName}`)}</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
