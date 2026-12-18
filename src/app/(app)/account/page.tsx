import { getT, requireProfile, savedZoneInSession } from "@/lib/session";
import { Card } from "@/components/ui";
import { PasswordForm } from "./password-form";
import { InstallApp } from "@/components/install-app";
import { LanguageAndSignOut } from "./language-signout";
import { CalendarFeed } from "./calendar-feed";
import { CalendarLink } from "./calendar-link";
import { calendarStatus } from "@/app/actions/calendar";
import { CalendarConnect } from "./calendar-connect";
import { oauthSetup } from "@/lib/oauth";
import { TwoStep } from "./two-step";
import { QuickSignInSettings } from "@/components/quick-sign-in";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { PushToggle } from "@/components/notifications-list";
import { myBookingSettings } from "@/app/actions/booking";
import { BookingSettingsForm } from "./booking-settings";
import { MeetingPrefsForm } from "./meeting-prefs";
import { SignatureForm } from "./signature-form";
import { TimeZoneForm } from "./time-zone-form";
import { cleanZone } from "@/lib/time-zones";

export default async function AccountPage({ searchParams }: { searchParams: Promise<{ cal?: string; n?: string; why?: string; tz?: string }> }) {
  const sp = await searchParams;
  const me = await requireProfile();
  const { t, lang } = await getT();
  const here = (await cookies()).get("mc_device")?.value;
  const supabase = await createClient();
  const [{ data: keys }, cal, booking, savedZone] = await Promise.all([
    supabase.from("passkeys").select("id, credential_id, device_name, created_at, last_used_at").eq("user_id", me.id).order("created_at"),
    calendarStatus(),
    me.role === "viewer" ? Promise.resolve(null) : myBookingSettings().catch(() => null),
    savedZoneInSession(),
  ]);
  const kinds = ["linked", "denied", "failed", "expired", "not_setup"] as const;
  const flash = kinds.includes(sp.cal as never) ? { kind: sp.cal as (typeof kinds)[number], n: Number(sp.n ?? 0), why: sp.why?.slice(0, 200) } : null;
  const devices = (keys ?? []).map((k) => ({ id: k.id, device_name: k.device_name, created_at: k.created_at, last_used_at: k.last_used_at, here: k.credential_id === here }));
  return (
    <div className="max-w-md space-y-5">
      <h1 className="text-2xl font-semibold tracking-tight">{lang === "it" ? "Configuración" : "Settings"}</h1>
      <p className="text-sm text-muted">{me.full_name} · {me.email}</p>
      {me.role === "admin" && <a href="/team" className="inline-block rounded-lg border border-line bg-white px-3 py-2 text-sm font-medium hover:bg-stone-50">{lang === "it" ? "Usuarios y permisos →" : "Users & permissions →"}</a>}
      <nav className="flex flex-wrap gap-1.5 text-xs">
        {[["#mailbox", lang === "it" ? "Correo y calendario" : "Email & calendar"], ["#time-zone", lang === "it" ? "Zona horaria" : "Time zone"], ...(me.role !== "viewer" ? [["#signature", lang === "it" ? "Firma de correo" : "Email signature"]] : []), ...(me.role !== "viewer" ? [["#video", lang === "it" ? "Reuniones por video" : "Video meetings"]] : []), ...(booking?.settings ? [["#booking", lang === "it" ? "Enlace de reservas" : "Booking link"]] : []), ["#security", lang === "it" ? "Seguridad" : "Security"], ["#password", "Password"], ["#language", lang === "it" ? "Idioma" : "Language"]].map(([h, l]) => (
          <a key={h} href={h} className="rounded-full border border-line bg-white px-3 py-1 hover:border-brand-500/60">{l}</a>
        ))}
      </nav>
      <Card title={lang === "it" ? "App en el celular" : "Phone app"}><InstallApp /></Card>
      <Card title={lang === "it" ? "Notificaciones" : "Notifications"}>
        <p className="mb-2 text-xs text-muted">{lang === "it" ? "Solicitudes por aprobar, aprobaciones y otros avisos: siempre en la campanita, y también en el celular o la computadora si las activas aquí." : "Requests to approve, approvals and other alerts: always in the bell, and on your phone or computer too if you turn them on here."}</p>
        <PushToggle lang={lang === "it" ? "it" : "en"} />
      </Card>
      <Card title={lang === "it" ? "Correo y calendario (sincroniza)" : "Email and calendar sync"}>
        <span id="mailbox" className="block scroll-mt-24" />
        <p className="mb-3 text-xs text-muted">{lang === "it" ? "Conecta una vez Gmail u Outlook: los correos del CRM salen desde tu dirección y las reuniones quedan en tu calendario." : "Connect Gmail or Outlook once: CRM emails go out from your own address and meetings land in your calendar."}</p>
        <div id="calendar" className="scroll-mt-24"><CalendarConnect lang={lang} initial={cal} setup={oauthSetup()} isAdmin={me.role === "admin"} flash={flash} /></div>
        <details className="mt-4 border-t border-line pt-3">
          <summary className="cursor-pointer text-sm font-medium">{lang === "it" ? "Seguimientos del CRM en el calendario del celular" : "CRM follow-ups in your phone's calendar"}</summary>
          <div className="mt-3"><CalendarFeed lang={lang} /></div>
        </details>
        {cal.mode !== "google" && cal.mode !== "microsoft" && (
          <details className="mt-3 border-t border-line pt-3" open={cal.mode === "ics"}>
            <summary className="cursor-pointer text-sm font-medium">{lang === "it" ? "Otra forma: pega un enlace iCal (iPhone/iCloud o si el acceso está bloqueado)" : "Other way: paste an iCal link (iPhone/iCloud, or if sign-in is blocked)"}</summary>
            <div className="mt-3"><CalendarLink lang={lang} linked={cal.mode === "ics"} /></div>
          </details>
        )}
      </Card>
      <Card title={lang === "it" ? "Zona horaria" : "Time zone"}>
        <span id="time-zone" className="block scroll-mt-24" />
        <TimeZoneForm lang={lang === "it" ? "it" : "en"} saved={savedZone} calendarZone={cleanZone(cal.zone)} fromCalendar={sp.cal === "linked" ? cleanZone(sp.tz) : null} />
      </Card>
      {me.role !== "viewer" && (
        <Card title={lang === "it" ? "Firma de correo" : "Email signature"}>
          <span id="signature" className="block scroll-mt-24" />
          <SignatureForm lang={lang === "it" ? "it" : "en"} name={me.full_name} email={me.email} />
        </Card>
      )}
      {me.role !== "viewer" && (
        <Card title={lang === "it" ? "Reuniones por video (Teams)" : "Video meetings (Teams)"}>
          <span id="video" className="block scroll-mt-24" />
          <MeetingPrefsForm lang={lang} provider={cal.mode === "google" || cal.mode === "microsoft" ? cal.mode : null} />
        </Card>
      )}
      {booking?.settings && booking.url && (
        <Card title={lang === "it" ? "Mi enlace de reservas" : "My booking link"}>
          <span id="booking" className="block scroll-mt-24" />
          <BookingSettingsForm lang={lang} initial={booking.settings} url={booking.url} calendarLinked={cal.mode === "google" || cal.mode === "microsoft"} />
        </Card>
      )}
      {booking?.error && <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">{booking.error}</p>}
      <span id="security" className="block scroll-mt-24" />
      <Card title={lang === "it" ? "Acceso rápido con Face ID o huella" : "Quick sign-in with Face ID or fingerprint"}><QuickSignInSettings devices={devices} enrolled={devices.some((d) => d.here)} lang={lang} /></Card>
      <Card title={lang === "it" ? "Acceso en dos pasos" : "Two-step sign-in"}><TwoStep lang={lang} /></Card>
      <span id="password" className="block scroll-mt-24" />
      <Card title={lang === "it" ? "Cambiar contraseña" : "Change password"}><PasswordForm label={t.save} /></Card>
      <span id="language" className="block scroll-mt-24" />
      <Card><LanguageAndSignOut lang={lang} /></Card>
    </div>
  );
}
