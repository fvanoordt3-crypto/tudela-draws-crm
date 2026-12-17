"use client";

import { useState, useTransition } from "react";
import { CalendarCheck, CircleAlert, RefreshCw } from "lucide-react";
import { calendarStatus, disconnectCalendar, type CalStatus } from "@/app/actions/calendar";
import type { Lang } from "@/lib/i18n";

type Status = CalStatus & { events: number };

const NAMES = { google: "Google Calendar", microsoft: "Outlook / Microsoft 365", ics: "iCal link", none: "" } as const;

/** One sign-in with Google or Microsoft, then a plain "Linked and working" line the rep can trust. */
export function CalendarConnect({ lang, initial, setup, isAdmin, flash }: {
  lang: Lang; initial: Status; setup: { google: boolean; microsoft: boolean; missing: string[] }; isAdmin: boolean;
  flash: { kind: "linked" | "denied" | "failed" | "expired" | "not_setup"; n?: number; why?: string } | null;
}) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [st, setSt] = useState<Status>(initial);
  const [pending, start] = useTransition();
  const test = () => start(async () => setSt(await calendarStatus()));
  const connected = st.mode === "google" || st.mode === "microsoft";
  const time = st.checkedAt ? new Date(st.checkedAt).toLocaleTimeString(lang === "it" ? "es-PE" : "en-US", { hour: "numeric", minute: "2-digit" }) : "";

  const flashText = flash && {
    linked: L(`Linked and working. I read your calendar: ${flash.n ?? 0} events in the next two weeks.`, `Conectado y funcionando. Leí el calendario: ${flash.n ?? 0} eventos en las próximas dos semanas.`),
    denied: L("You closed the sign-in or said no, so nothing was linked. Try again and allow every box.", "Cerraste el acceso o lo rechazaste: no se conectó nada. Intenta de nuevo y permite todos los permisos."),
    failed: L(`It did not link: ${flash.why ?? "unknown error"}`, `No se pudo conectar: ${flash.why ?? "error desconocido"}`),
    expired: L("That sign-in took too long. Press Connect again.", "El acceso venció. Presiona Conectar de nuevo."),
    not_setup: L("Calendar sign-in is not switched on yet. Your admin needs to finish the setup.", "El acceso al calendario aún no está activo. El administrador debe completar la configuración."),
  }[flash.kind];

  return (
    <div id="mailbox" className="space-y-3 text-sm">
      {flashText && <p className={`rounded-lg px-3 py-2 text-xs ${flash!.kind === "linked" ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-900"}`}>{flashText}</p>}

      {st.mode !== "none" && (
        <div className={`rounded-xl border px-3 py-2.5 ${st.working ? "border-emerald-200 bg-emerald-50" : "border-red-200 bg-red-50"}`}>
          <p className={`flex items-center gap-2 font-semibold ${st.working ? "text-emerald-800" : "text-red-800"}`}>
            {st.working ? <CalendarCheck size={16} /> : <CircleAlert size={16} />}
            {st.working ? L("Linked and working", "Conectado y funcionando") : L("Linked, but not working", "Conectado, pero no funciona")}
          </p>
          <p className="mt-0.5 text-xs text-stone-700">
            {NAMES[st.mode]}{st.email ? ` · ${st.email}` : ""}
            {st.working && ` · ${L(`${st.events} events in the next two weeks`, `${st.events} eventos en las próximas dos semanas`)} · ${L("checked", "verificado")} ${time}`}
          </p>
          {!st.working && st.error && <p className="mt-1 text-xs text-red-800">{st.error}</p>}
          {st.working && connected && (
            <p className="mt-1 text-xs text-stone-700">{L("Meetings you add in your calendar show on My Day straight away, and meetings you schedule in the CRM go into your calendar with an invite to the contact.", "Las citas que agregas en el calendario aparecen al instante en Mi día, y las que fijas en el CRM entran al calendario con la invitación al contacto.")}{st.canSend ? " " + L("Campaign emails go out from your own address.", "Los correos de las campañas salen desde tu dirección.") : ""}</p>
          )}
          {st.working && st.mode === "ics" && (
            <p className="mt-1 text-xs text-amber-800">{L("This older link is read-only and Google can take several hours to pass on new events. Connect with the button below for instant updates and scheduling.", "Este enlace es de solo lectura y Google puede tardar unas horas en pasar los nuevos eventos. Conéctate con el botón de abajo para actualizaciones inmediatas.")}</p>
          )}
          <div className="mt-2 flex flex-wrap gap-3 text-xs">
            <button disabled={pending} onClick={test} className="inline-flex items-center gap-1 font-medium text-brand-700"><RefreshCw size={12} className={pending ? "animate-spin" : ""} /> {L("Test now", "Verificar ahora")}</button>
            {connected && !st.working && <a href={`/api/oauth/${st.mode}/start`} className="font-medium text-brand-700">{L("Reconnect", "Reconectar")}</a>}
            {connected && <button disabled={pending} onClick={() => start(async () => { await disconnectCalendar(); setSt(await calendarStatus()); })} className="text-muted underline">{L("Disconnect", "Desconectar")}</button>}
          </div>
        </div>
      )}

      {!connected && (
        <>
          <p className="text-muted">{L("Sign in once with the account your work calendar is in. Then what you book in Google or Outlook shows on My Day right away, what you schedule here lands in your calendar with an invite, and campaign emails go out from your own address.", "Inicia sesión una vez con la cuenta de tu calendario de trabajo. Lo que fijas en Google u Outlook aparece al instante en Mi día, lo que programas aquí entra al calendario con la invitación, y los correos de campañas salen desde tu dirección.")}</p>
          {(setup.google || setup.microsoft) ? (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {setup.google && <a href="/api/oauth/google/start" className="flex items-center justify-center gap-2 rounded-xl border border-line bg-white px-3 py-2.5 font-medium shadow-sm"><GoogleMark /> {L("Connect Google", "Conectar Google")}</a>}
              {setup.microsoft && <a href="/api/oauth/microsoft/start" className="flex items-center justify-center gap-2 rounded-xl border border-line bg-white px-3 py-2.5 font-medium shadow-sm"><MsMark /> {L("Connect Outlook / 365", "Conectar Outlook / 365")}</a>}
            </div>
          ) : (
            <p className="rounded-lg bg-stone-50 px-3 py-2 text-xs text-muted">{isAdmin
              ? L(`Admin: add these in Cloudflare (Workers, tudela-crm, Settings, Variables and secrets) to switch on the Connect buttons: ${setup.missing.join(", ")}.`, `Admin: agrega en el hosting (variables de entorno del proyecto tudela-crm) para activar los botones Conectar: ${setup.missing.join(", ")}.`)
              : L("Calendar sign-in is coming soon. Your admin is switching it on.", "El acceso al calendario llega pronto: el administrador lo está activando.")}</p>
          )}
        </>
      )}
    </div>
  );
}

const GoogleMark = () => (
  <svg width="16" height="16" viewBox="0 0 48 48" aria-hidden><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" /><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" /><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" /><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" /></svg>
);
const MsMark = () => (
  <svg width="15" height="15" viewBox="0 0 21 21" aria-hidden><rect x="1" y="1" width="9" height="9" fill="#f25022" /><rect x="11" y="1" width="9" height="9" fill="#7fba00" /><rect x="1" y="11" width="9" height="9" fill="#00a4ef" /><rect x="11" y="11" width="9" height="9" fill="#ffb900" /></svg>
);
