"use client";

import { myZone, zonedIso, zoneYmd } from "@/lib/time-zones";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CalendarPlus, Check, Mail, Search, User, Video, X } from "lucide-react";
import { inviteMailto, meetingLink, meetingName, startingVideo } from "@/lib/meeting-link";
import { useMeetingPrefs } from "@/components/use-meeting-prefs";
import { createCalendarEvent, logInviteEmailed, type NewEventResult } from "@/app/actions/calendar";
import { deleteActivity } from "@/app/actions/contacts";
import { searchContacts, type ContactHit } from "@/app/actions/deals";
import { Button, Input, Textarea } from "@/components/ui";
import { Modal } from "@/components/modal";
import { AddGuest } from "@/components/add-guest";
import { PlaceInput } from "@/components/place-input";
import { WhenPicker } from "@/components/when-picker";

type Kind = "call" | "meeting" | "visit";
type Guest = { kind: "contact"; id: string; name: string; company: string | null } | { kind: "email"; email: string };
const ymd = (d: Date) => zoneYmd(d);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * New event, as in Google/Outlook, from My Day: any title, a time, a place, and guests typed by name
 * from the CRM (or any email). It lands in the rep's calendar with the invites, shows on My Day,
 * and is logged on each contact once it has happened. Guests not in the CRM can be added in one tap.
 */
export function NewEvent({ lang, provider, at, onClose }: {
  lang: "en" | "it"; provider: "google" | "microsoft" | null;
  /** Opened from a click on the calendar grid: the form starts open on that day, time and length (no button). */
  at?: { day: string; time: string; minutes: number };
  onClose?: () => void;
}) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const router = useRouter();
  const [open, setOpenRaw] = useState(Boolean(at));
  const setOpen = (v: boolean) => { setOpenRaw(v); if (!v) onClose?.(); };
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<Kind>("meeting");
  const [day, setDay] = useState(at?.day ?? ymd(new Date(Date.now() + 86400000)));
  const [time, setTime] = useState(at?.time ?? "10:00");
  const [minutes, setMinutes] = useState(at?.minutes ?? 30);
  const [where, setWhere] = useState("");
  const [notes, setNotes] = useState("");
  const [video, setVideo] = useState(false);
  const [meetUrl, setMeetUrl] = useState("");
  const [guests, setGuests] = useState<Guest[]>([]);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<ContactHit[]>([]);
  const [res, setRes] = useState<NewEventResult | null>(null);
  // The invite emailed from the rep's own mail app: logged on the invited contacts on tap, with Undo.
  const [mailed, setMailed] = useState<{ ids: string[]; text: string; ok: boolean } | null>(null);
  const [pending, start] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const calName = provider === "google" ? "Google Calendar" : provider === "microsoft" ? "Outlook" : null;
  // The rep's video default (Settings → Video meetings): their Teams link pasted in, or "make a link" ticked.
  const prefs = useMeetingPrefs(open);
  const applyPrefs = () => { if (!prefs) return; const v = startingVideo(prefs, provider); setMeetUrl(v.url); setVideo(v.auto); };
  const touchedVideo = useRef(false);
  useEffect(() => { if (prefs && !touchedVideo.current) applyPrefs(); }, [prefs]); // eslint-disable-line react-hooks/exhaustive-deps

  const reset = () => { setMailed(null); setTitle(""); setKind("meeting"); setWhere(""); setNotes(""); touchedVideo.current = false; setVideo(false); setMeetUrl(""); applyPrefs(); setGuests([]); setQ(""); setHits([]); setRes(null); };
  const search = (v: string) => {
    setQ(v);
    if (timer.current) clearTimeout(timer.current);
    if (v.trim().length < 2 || EMAIL.test(v.trim())) { setHits([]); return; }
    timer.current = setTimeout(async () => setHits(await searchContacts(v)), 220);
  };
  const addContact = (h: ContactHit) => {
    setGuests((g) => (g.some((x) => x.kind === "contact" && x.id === h.id) ? g : [...g, { kind: "contact", id: h.id, name: h.full_name, company: h.company_name }]));
    if (!title.trim()) setTitle(`${kind === "call" ? L("Call", "Llamada") : kind === "visit" ? L("Visit", "Visita") : L("Meeting", "Reunión")}: ${h.full_name}${h.company_name ? ` (${h.company_name})` : ""}`);
    setQ(""); setHits([]);
  };
  const addEmail = () => {
    const e = q.trim().toLowerCase();
    if (!EMAIL.test(e)) return;
    setGuests((g) => (g.some((x) => x.kind === "email" && x.email === e) ? g : [...g, { kind: "email", email: e }]));
    setQ(""); setHits([]);
  };
  const remove = (i: number) => setGuests((g) => g.filter((_, j) => j !== i));

  const submit = () => start(async () => {
    const startIso = zonedIso(day, time); // the AE's own time zone (Settings)
    const r = await createCalendarEvent({
      title, kind, startIso, minutes, location: where, notes, video: video && !meetUrl.trim(), meetingUrl: meetUrl, lang,
      contactIds: guests.flatMap((g) => (g.kind === "contact" ? [g.id] : [])),
      emails: guests.flatMap((g) => (g.kind === "email" ? [g.email] : [])),
    });
    setRes(r);
    if ("ok" in r) router.refresh();
  });

  return (
    <>
      {!at && <button type="button" onClick={() => { reset(); setOpen(true); }} className="inline-flex items-center gap-1 rounded-lg bg-brand-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-brand-700">
        <CalendarPlus size={14} /> {L("New event", "Nuevo evento")}
      </button>}
      {open && (
        <Modal onClose={() => setOpen(false)} className="max-w-lg">
          <h2 className="mb-3 text-base font-semibold">{L("New event", "Nuevo evento")}{calName ? <span className="ml-2 text-xs font-normal text-muted">→ {calName}</span> : null}</h2>
          {res && "ok" in res ? (
            <div className="space-y-3 text-sm">
              <p className="flex items-start gap-2 rounded-xl bg-emerald-50 px-3 py-2 text-emerald-900"><Check size={16} className="mt-0.5 shrink-0" />
                <span>
                  {res.pushed ? L("In your calendar, invites sent.", "En el calendario, invitaciones enviadas.") : L("Saved on My Day.", "Guardado en Mi día.")}
                  {res.pushed && res.logged ? L(` Invite logged on ${res.logged} contact(s) now; it becomes the meeting once it has happened.`, ` Invitación registrada ahora en ${res.logged} contactos; se vuelve la reunión cuando ocurre.`)
                    : res.planned ? L(` On My Day for ${res.planned} contact(s); logged on them by itself once it has happened.`, ` En Mi día para ${res.planned} contactos; se registra solo cuando ocurre.`) : ""}
                </span>
              </p>
              {!res.pushed && (
                <div className="space-y-1">
                  {res.why && <p className="text-xs text-amber-800">{res.why}</p>}
                  <p className="text-xs text-muted">{L("Calendar not connected yet: add it in one tap.", "Calendario aún no conectado: agrégalo con un toque.")}</p>
                  <div className="flex gap-2">
                    {res.google && <a href={res.google} target="_blank" rel="noopener noreferrer" className="rounded-lg border border-line px-3 py-1.5 text-xs font-medium">Google Calendar</a>}
                    {res.ics && <a href={res.ics} download="event.ics" className="rounded-lg border border-line px-3 py-1.5 text-xs font-medium">Outlook / Apple (.ics)</a>}
                  </div>
                  {(res.guestEmails?.length ?? 0) > 0 && (
                    <div className="pt-1">
                      <a href={inviteMailto({ to: res.guestEmails!, title, when: new Date(zonedIso(day, time)).toLocaleString(lang === "it" ? "es-PE" : "en-US", { timeZone: myZone(), weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZoneName: "short" }) + ` (${minutes} min)`, meeting: res.video, location: where, notes, lang })} onClick={() => {
                        if (!res.ok || !res.inviteContactIds?.length || !res.startIso || mailed) return;
                        setMailed({ ids: [], text: L("Logging the invite…", "Registrando la invitación…"), ok: true });
                        void logInviteEmailed(res.inviteContactIds, title, res.startIso, lang === "it" ? "it" : "en").then((r) => setMailed(r.error ? { ids: [], text: L(`Invite not logged: ${r.error}`, `Invitación no registrada: ${r.error}`), ok: false } : { ids: r.ids ?? [], text: L(`Invite logged on ${r.ids?.length ?? 0} contact(s).`, `Invitación registrada en ${r.ids?.length ?? 0} contactos.`), ok: true }))
                          .catch(() => setMailed({ ids: [], text: L("Invite not logged. Reload and try again.", "Invitación no registrada. Recarga e intenta de nuevo."), ok: false }));
                      }} className="inline-flex items-center gap-1 rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-medium text-white"><Mail size={13} /> {L("Email the invite to your guests", "Enviar la invitación a los invitados por correo")}</a>
                      {mailed && (
                        <p className={`mt-1 flex flex-wrap items-center gap-2 text-xs ${mailed.ok ? "text-emerald-700" : "text-red-700"}`} role="status">
                          {mailed.text}
                          {mailed.ids.length > 0 && <button type="button" className="font-medium text-stone-600 underline" onClick={() => { const ids = mailed.ids; setMailed({ ids: [], text: L("Removing…", "Quitando…"), ok: true }); void Promise.all(ids.map((id) => deleteActivity(id))).then(() => setMailed(null)); }}>{L("Undo (not sent)", "Cancelar (no enviado)")}</button>}
                        </p>
                      )}
                      <p className="mt-1 text-[11px] text-muted">{L("Opens your email app with the time and the meeting link filled in.", "Abre tu app de correo con horario y enlace de la reunión ya escritos.")}</p>
                    </div>
                  )}
                </div>
              )}
              {res.video && <a href={res.video} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-xs font-medium text-brand-700"><Video size={13} /> {meetingName(res.video)} {L("link", "enlace")} →</a>}
              {res.link && <a href={res.link} target="_blank" rel="noopener noreferrer" className="text-xs font-medium text-brand-700">{L("Open the event", "Abrir el evento")} →</a>}
              {res.unknown.length > 0 && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2">
                  <p className="mb-1.5 text-xs font-medium text-amber-900">{L("Not in the CRM yet. Add them so this invite and meeting are logged on them:", "Aún no están en el CRM. Agrégalos para registrar invitación y reunión en ellos:")}</p>
                  <div className="flex flex-wrap gap-1.5">{res.unknown.map((u) => <AddGuest key={u.email} email={u.email} lang={lang} />)}</div>
                </div>
              )}
              <div className="flex justify-end gap-2">
                <Button variant="secondary" onClick={reset}>{L("Another event", "Otro evento")}</Button>
                <Button onClick={() => setOpen(false)}>{L("Done", "Hecho")}</Button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={L("Title, e.g. Tasting at Esposito Market", "Título, ej. Presentación de colección en Surf Shop Miraflores")} autoFocus />
              <div className="flex flex-wrap gap-1.5">
                {(["call", "meeting", "visit"] as Kind[]).map((k) => (
                  <button key={k} type="button" onClick={() => setKind(k)} className={`rounded-full border px-2.5 py-1 text-xs ${kind === k ? "border-brand-600 bg-brand-600 text-white" : "border-line bg-white"}`}>
                    {k === "call" ? L("Call", "Llamada") : k === "visit" ? L("Visit in person", "Visita en persona") : L("Meeting", "Reunión")}
                  </button>
                ))}
              </div>
              <WhenPicker day={day} setDay={setDay} time={time} setTime={setTime} minutes={minutes} setMinutes={setMinutes} lang={lang} />

              <div>
                <div className="mb-1.5 flex flex-wrap gap-1.5">
                  {guests.map((g, i) => (
                    <span key={i} className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs ${g.kind === "contact" ? "bg-brand-50 text-brand-800" : "bg-stone-100 text-stone-700"}`}>
                      {g.kind === "contact" ? <User size={12} /> : <Mail size={12} />}
                      {g.kind === "contact" ? g.name : g.email}
                      <button type="button" onClick={() => remove(i)} aria-label={L("Remove", "Quitar")}><X size={12} /></button>
                    </span>
                  ))}
                </div>
                <div className="relative">
                  <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
                  <Input value={q} onChange={(e) => search(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); if (hits[0]) addContact(hits[0]); else addEmail(); } }} placeholder={L("Invite: type a contact's name or any email", "Invitar: escribe el nombre de un contacto o un correo")} className="pl-9" />
                  {(hits.length > 0 || EMAIL.test(q.trim())) && (
                    <ul className="absolute z-20 mt-1 max-h-56 w-full overflow-auto rounded-xl border border-line bg-white shadow-lg">
                      {hits.map((h) => (
                        <li key={h.id}><button type="button" onClick={() => addContact(h)} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-stone-50"><User size={14} className="text-muted" /><b className="font-medium">{h.full_name}</b><span className="truncate text-muted">{h.company_name}</span></button></li>
                      ))}
                      {EMAIL.test(q.trim()) && <li><button type="button" onClick={addEmail} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-stone-50"><Mail size={14} className="text-muted" />{L("Invite", "Invitar")} {q.trim()}</button></li>}
                    </ul>
                  )}
                </div>
              </div>

              <PlaceInput value={where} onChange={setWhere} lang={lang} contactIds={guests.flatMap((g) => (g.kind === "contact" ? [g.id] : []))}
                placeholder={L("Where (optional): their store, a coffee shop, an address", "Dónde (opcional): la tienda, un café, una dirección")} />
              <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} placeholder={L("Notes or agenda (optional)", "Notas o agenda (opcional)")} />
              {kind !== "visit" && (
                <div className="space-y-1.5 rounded-xl bg-stone-50 p-2.5">
                  {provider && !meetUrl.trim() && <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={video} onChange={(e) => { touchedVideo.current = true; setVideo(e.target.checked); }} /> {provider === "google" ? L("Create a Google Meet link automatically", "Crear un enlace de Google Meet automáticamente") : L("Create a Teams link automatically", "Crear un enlace de Teams automáticamente")}</label>}
                  {!(provider === "microsoft" && video) && (
                    <>
                      <div className="relative">
                        <Video size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
                        <Input value={meetUrl} onChange={(e) => { touchedVideo.current = true; setMeetUrl(e.target.value); }} placeholder={L("Paste a Teams link (or Zoom / Meet)", "Pega un enlace de Teams (o Zoom / Meet)")} className="pl-9" inputMode="url" />
                      </div>
                      {meetUrl.trim() && !meetingLink(meetUrl) && <p className="text-[11px] text-red-700">{L("Paste the whole link, starting with https://", "Pega el enlace completo, que empieza con https://")}</p>}
                      {meetUrl.trim() && meetingLink(meetUrl) && <p className="text-[11px] text-emerald-700">✓ {meetingName(meetingLink(meetUrl)!)} {L("link goes into the invite and the CRM note.", "enlace incluido en la invitación y en la nota del CRM.")}</p>}
                      {!meetUrl.trim() && <p className="text-[11px] text-muted">{prefs?.link
                        ? <button type="button" onClick={() => { touchedVideo.current = true; setVideo(false); setMeetUrl(prefs.link!); }} className="text-brand-700 underline">{L("Use my Teams link", "Usar mi enlace de Teams")}</button>
                        : <>{L("In Teams: Calendar → Meet now → Get a link to share, then paste it here. ", "En Teams: Calendario → Reunirse ahora → Obtener un vínculo para compartir, luego pégalo aquí. ")}<a href="/account#video" className="text-brand-700 underline">{L("Save it once in Settings", "Guárdalo una vez en Configuración")}</a></>}</p>}
                      {meetUrl.trim() && <button type="button" onClick={() => { touchedVideo.current = true; setMeetUrl(""); }} className="text-[11px] text-muted underline">{L("No video for this one", "Sin video para esta")}</button>}
                    </>
                  )}
                </div>
              )}
              {res && "error" in res && <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-800">{res.error}</p>}
              <div className="flex justify-end gap-2">
                <Button variant="secondary" onClick={() => setOpen(false)}>{L("Cancel", "Cancelar")}</Button>
                <Button onClick={submit} disabled={pending || !title.trim()}>{pending ? L("Saving…", "Guardando…") : guests.length ? L("Save and send invites", "Guardar y enviar invitaciones") : L("Save", "Guardar")}</Button>
              </div>
            </div>
          )}
        </Modal>
      )}
    </>
  );
}
