"use client";

import { useState, useTransition } from "react";
import { CalendarCheck } from "lucide-react";
import { linkCalendar, unlinkCalendar } from "@/app/actions/calendar";
import { Button } from "@/components/ui";
import type { Lang } from "@/lib/i18n";

/** Paste the calendar's secret address once; calls and meetings then appear on My Day, matched to contacts. */
export function CalendarLink({ lang, linked }: { lang: Lang; linked: boolean }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [url, setUrl] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [isLinked, setLinked] = useState(linked);
  const [pending, start] = useTransition();
  const save = () => start(async () => {
    const r = await linkCalendar(url);
    if (r.error) setMsg({ ok: false, text: r.error });
    else { setLinked(true); setUrl(""); setMsg({ ok: true, text: L(`Linked and working. I read ${r.events} events in the next two weeks.`, `Conectado y funcionando. Leí ${r.events} eventos en las próximas dos semanas.`) }); }
  });
  return (
    <div className="space-y-3 text-sm">
      {isLinked ? (
        <p className="flex items-center gap-2 font-medium text-emerald-700"><CalendarCheck size={16} /> {L("Your calendar is linked. See it on My Day.", "Calendario conectado. Lo ves en Mi día.")}</p>
      ) : (
        <>
          <p className="text-muted">{L("Optional, and only needed to see what is already in your calendar. Anything you schedule with Ask Tudela goes in without this.", "Opcional: solo sirve para ver aquí lo que ya tienes en el calendario. Lo que fijas con Ask Tudela entra igual, sin este paso.")}</p>
          <ol className="space-y-2.5">
            {[
              [L("On a computer, open Google Calendar settings", "Desde la computadora, abre la configuración de Google Calendar"), <a key="a" className="font-medium text-brand-700 underline" href="https://calendar.google.com/calendar/u/0/r/settings" target="_blank" rel="noopener noreferrer">{L("Open it here", "Ábrelo aquí")}</a>],
              [L("In the left list under “Settings for my calendars”, click your own calendar (the one with your name)", "En la lista de la izquierda, bajo «Configuración de mis calendarios», haz clic en tu calendario (con tu nombre)"), null],
              [L("Scroll down to “Integrate calendar”. Copy the box named “Secret address in iCal format” (not “Public URL”). It is a long link ending in .ics", "Baja hasta «Integrar el calendario». Copia el campo «Dirección secreta en formato iCal» (no «URL pública»). Es un enlace largo que termina en .ics"), null],
              [L("Paste it below and press Link. I will tell you how many events I found", "Pégalo abajo y presiona Conectar. Te digo cuántos eventos encontré"), null],
            ].map(([text, extra], i) => (
              <li key={i} className="flex gap-3"><span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-600 text-xs font-semibold text-white">{i + 1}</span><span className="text-stone-700">{text} {extra}</span></li>
            ))}
          </ol>
          <p className="rounded-lg bg-stone-50 px-3 py-2 text-xs text-muted">{L("Can't find “Integrate calendar”? Your company may have turned it off in Google Workspace. Then skip this: use the Ask Tudela button “Add to Google Calendar” whenever you schedule something. Outlook: Settings, Calendar, Shared calendars, Publish a calendar, copy the ICS link.", "¿No encuentras «Integrar el calendario»? Tu organización puede haberlo desactivado en Google Workspace. Sáltate este paso: usa el botón «Agregar a Google Calendar» de Ask Tudela. Outlook: Configuración, Calendario, Calendarios compartidos, Publicar un calendario, copia el enlace ICS.")}</p>
        </>
      )}
      <div className="flex gap-2">
        <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://calendar.google.com/calendar/ical/…/basic.ics" className="min-w-0 flex-1 rounded-lg border border-line px-3 py-2 text-sm" />
        <Button size="sm" disabled={pending || !url.trim()} onClick={save}>{isLinked ? L("Replace", "Reemplazar") : L("Link", "Conectar")}</Button>
      </div>
      {msg && <p className={msg.ok ? "text-xs text-emerald-700" : "text-xs text-red-700"}>{msg.text}</p>}
      {isLinked && <button disabled={pending} onClick={() => start(async () => { await unlinkCalendar(); setLinked(false); setMsg(null); })} className="text-xs text-brand-700 underline">{L("Unlink my calendar", "Desconectar el calendario")}</button>}
      {isLinked && <p className="text-xs text-muted">{L("A call in your calendar is matched to a contact when the person's email is a guest, or their full name is in the event title (for example “Call Tom Okafor”).", "Una llamada en el calendario se vincula a un contacto si su correo está entre los invitados o su nombre completo está en el título (ej. “Llamada Lucía Ramos”).")}</p>}
    </div>
  );
}
