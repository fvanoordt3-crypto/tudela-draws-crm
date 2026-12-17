"use client";

import { zonedIso, zoneYmd } from "@/lib/time-zones";
import { useEffect, useRef, useState, useTransition } from "react";
import Link from "@/components/link";
import { CalendarPlus, Check } from "lucide-react";
import { scheduleMeeting, type ScheduleResult } from "@/app/actions/calendar";
import { Button } from "@/components/ui";
import type { Lang } from "@/lib/i18n";
import { WhenPicker } from "@/components/when-picker";
import { useMeetingPrefs } from "@/components/use-meeting-prefs";
import { meetingName, startingVideo } from "@/lib/meeting-link";

type Kind = "call" | "meeting" | "visit";
const ymd = (d: Date) => zoneYmd(d);

/** Schedule a call, meeting or visit from the contact: My Day + the rep's own calendar (+ invite) in one tap. */
export function ScheduleMeeting({ contactId, firstName, email, provider, lang }: {
  contactId: string; firstName: string; email: string | null; provider: "google" | "microsoft" | null; lang: Lang;
}) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const tomorrow = new Date(Date.now() + 86400000);
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<Kind>("meeting");
  const [day, setDay] = useState(ymd(tomorrow));
  const [time, setTime] = useState("10:00");
  const [minutes, setMinutes] = useState(30);
  const [notes, setNotes] = useState("");
  const [invite, setInvite] = useState(Boolean(email));
  const [video, setVideo] = useState(false);
  const [useMine, setUseMine] = useState(false);
  const [res, setRes] = useState<ScheduleResult | null>(null);
  const [pending, start] = useTransition();
  const calName = provider === "google" ? "Google Calendar" : provider === "microsoft" ? "Outlook" : null;
  // The rep's video default (Settings → Video meetings).
  const prefs = useMeetingPrefs(open);
  const touched = useRef(false);
  useEffect(() => {
    if (!prefs || touched.current) return;
    const v = startingVideo(prefs, provider);
    setUseMine(Boolean(v.url)); setVideo(v.auto);
  }, [prefs, provider]);
  const myLink = prefs?.link ?? null;

  const submit = () => start(async () => {
    const startIso = zonedIso(day, time); // the AE's own time zone (Settings)
    const mine = kind !== "visit" && useMine && myLink ? myLink : undefined;
    setRes(await scheduleMeeting({ contactId, kind, startIso, minutes, notes, invite: invite && Boolean(email), video: video && !mine, meetingUrl: mine, lang }));
  });

  if (!open) {
    return (
      <button onClick={() => { setOpen(true); setRes(null); }} className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-brand-100 bg-brand-50 px-3 py-2.5 text-sm font-medium text-brand-700">
        <CalendarPlus size={16} /> {L(`Schedule with ${firstName}`, `Agendar con ${firstName}`)}{calName ? <span className="text-xs font-normal text-brand-700">· {calName}</span> : null}
      </button>
    );
  }

  if (res && "ok" in res) {
    return (
      <div className="mt-3 space-y-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm">
        <p className="flex items-center gap-2 font-semibold text-emerald-800"><Check size={16} /> {res.pushed
          ? L(`In your ${res.provider === "google" ? "Google Calendar" : "Outlook calendar"} and on My Day`, `En tu calendario de ${res.provider === "google" ? "Google" : "Outlook"} y en Mi día`)
          : L("Saved on My Day", "Guardado en Mi día")}</p>
        <p className="text-xs text-stone-700">{res.title}</p>
        {res.pushed && res.invited && <p className="text-xs text-stone-700">{L(`Invite sent to ${res.invited}.`, `Invitación enviada a ${res.invited}.`)}</p>}
        {res.logged && <p className="text-xs text-stone-700">{L(`Shows in ${firstName}'s Activity as scheduled.`, `Aparece en las actividades de ${firstName} como agendado.`)}</p>}
        {res.video && <p className="text-xs"><a href={res.video} target="_blank" rel="noopener noreferrer" className="text-brand-700 underline">{meetingName(res.video)} {L("link", "enlace")}</a></p>}
        {res.pushed && res.link && <a href={res.link} target="_blank" rel="noopener noreferrer" className="text-xs font-medium text-brand-700 underline">{L("Open in calendar", "Abrir en el calendario")}</a>}
        {!res.pushed && (
          <>
            {res.why && <p className="text-xs text-red-800">{L("Not added to your calendar automatically: ", "No se agregó automáticamente al calendario: ")}{res.why}</p>}
            <div className="flex flex-wrap gap-2">
              <a href={res.google} target="_blank" rel="noopener noreferrer" className="rounded-lg bg-brand-600 px-3 py-2 text-xs font-medium text-white">{L("Add to Google Calendar", "Agregar a Google Calendar")}</a>
              <a href={res.ics} download="tudela-meeting.ics" className="rounded-lg border border-line bg-white px-3 py-2 text-xs font-medium">{L("iPhone / Outlook", "iPhone / Outlook")}</a>
            </div>
            {!provider && <p className="text-xs text-muted"><Link href="/connect" className="text-brand-700 underline">{L("Connect your calendar", "Conecta el calendario")}</Link>{L(" and next time this goes in by itself, with the invite.", " y la próxima vez entra solo, con la invitación.")}</p>}
          </>
        )}
        <button onClick={() => { setOpen(false); setRes(null); setNotes(""); }} className="text-xs text-muted underline">{L("Done", "Hecho")}</button>
      </div>
    );
  }

  const chip = (k: Kind, en: string, it: string) => (
    <button key={k} onClick={() => { setKind(k); setMinutes(k === "call" ? 30 : 60); }} className={`rounded-full px-3 py-1 text-xs font-medium ${kind === k ? "bg-brand-600 text-white" : "border border-line bg-white"}`}>{L(en, it)}</button>
  );
  return (
    <div className="mt-3 space-y-3 rounded-xl border border-line bg-stone-50 p-3 text-sm">
      <div className="flex gap-2">{chip("call", "Call", "Llamada")}{chip("meeting", "Meeting", "Reunión")}{chip("visit", "Visit", "Visita")}</div>
      <WhenPicker day={day} setDay={setDay} time={time} setTime={setTime} minutes={minutes} setMinutes={setMinutes} lang={lang} />
      <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} placeholder={L("Agenda or notes (optional)", "Agenda o notas (opcional)")} className="w-full rounded-lg border border-line px-2 py-2" />
      {provider && (
        <div className="space-y-1.5 text-xs">
          <label className={`flex items-center gap-2 ${email ? "" : "text-muted"}`}><input type="checkbox" checked={invite && Boolean(email)} disabled={!email} onChange={(e) => setInvite(e.target.checked)} /> {email ? L(`Send a calendar invite to ${email}`, `Enviar la invitación a ${email}`) : L(`No email for ${firstName}, so no invite`, `Sin correo para ${firstName}: sin invitación`)}</label>
          {kind !== "visit" && !(useMine && myLink) && <label className="flex items-center gap-2"><input type="checkbox" checked={video} onChange={(e) => { touched.current = true; setVideo(e.target.checked); }} /> {provider === "google" ? L("Add a new Google Meet link", "Agregar un nuevo enlace de Google Meet") : L("Add a new Teams link", "Agregar un nuevo enlace de Teams")}</label>}
        </div>
      )}
      {kind !== "visit" && (
        <div className="text-xs">
          {myLink
            ? <label className="flex items-center gap-2"><input type="checkbox" checked={useMine} onChange={(e) => { touched.current = true; setUseMine(e.target.checked); if (e.target.checked) setVideo(false); }} /> {L(`Add my ${meetingName(myLink)} link`, `Agregar mi enlace de ${meetingName(myLink)}`)}</label>
            : prefs && <a href="/account#video" className="text-muted underline">{L("Use Teams? Save your Teams link once in Settings", "¿Usas Teams? Guarda tu enlace de Teams una vez en Configuración")}</a>}
        </div>
      )}
      {res && "error" in res && <p className="text-xs text-red-700">{res.error}</p>}
      <div className="flex items-center gap-2">
        <Button size="sm" disabled={pending || !day || !time} onClick={submit}>{pending ? "…" : calName ? L(`Put in ${calName}`, `Poner en ${calName}`) : L("Schedule", "Agendar")}</Button>
        <button onClick={() => setOpen(false)} className="text-xs text-muted underline">{L("Cancel", "Cancelar")}</button>
      </div>
      {!provider && <p className="text-xs text-muted">{L("It goes on My Day. ", "Va a Mi día. ")}<Link href="/connect" className="text-brand-700 underline">{L("Connect your calendar", "Conecta el calendario")}</Link>{L(" to add it there automatically with an invite.", " para agregarlo ahí automáticamente, con la invitación.")}</p>}
    </div>
  );
}
