"use client";

import { useEffect, useState, useTransition } from "react";
import { Globe } from "lucide-react";
import { Button } from "@/components/ui";
import { saveTimeZone } from "@/app/actions/time-zone";
import { ZONES, zoneAbbr, zoneName } from "@/lib/time-zones";

const AUTO = "";

/** Settings → Time zone: the AE's own clock for My day, bookings, new events, tasks and reminders. */
export function TimeZoneForm({ lang, saved, calendarZone, fromCalendar }: { lang: "en" | "it"; saved: string | null; calendarZone: string | null; fromCalendar: string | null }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [device, setDevice] = useState<string | null>(null);
  const [current, setCurrent] = useState<string | null>(saved);
  const [pick, setPick] = useState<string>(saved ?? AUTO);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(fromCalendar ? { ok: true, text: L(`Set from your calendar: ${zoneName(fromCalendar, "en")}. Change it below if that's wrong.`, `Configurado desde tu calendario: ${zoneName(fromCalendar, "it")}. Cámbialo abajo si no es correcto.`) } : null);
  const [pending, run] = useTransition();
  useEffect(() => { try { setDevice(Intl.DateTimeFormat().resolvedOptions().timeZone || null); } catch {} }, []);

  const effective = current ?? device;
  const clock = (z: string | null) => {
    if (!z) return "";
    try { return new Intl.DateTimeFormat(lang === "it" ? "es-PE" : "en-US", { timeZone: z, hour: "numeric", minute: "2-digit" }).format(new Date()) + " " + zoneAbbr(z); } catch { return ""; }
  };
  const extra = [current, device, calendarZone].filter((z): z is string => Boolean(z) && !ZONES.some((x) => x.id === z));
  const save = (zone: string | null) => run(async () => {
    const r = await saveTimeZone(zone, device, lang);
    if (r.error) { setMsg({ ok: false, text: r.error }); return; }
    setCurrent(r.zone ?? null); setPick(r.zone ?? AUTO);
    setMsg({ ok: true, text: L("Saved. Your calendar, bookings, tasks and reminders now use this time.", "Guardado. El calendario, las reservas, las actividades y los recordatorios ahora usan esta hora.") });
  });

  return (
    <div className="space-y-3 text-sm">
      <p className="flex items-start gap-2">
        <Globe size={16} className="mt-0.5 shrink-0 text-brand-700" />
        <span>
          <span className="font-medium">{effective ? zoneName(effective, lang) : "…"}</span>
          {effective && <span className="text-muted"> · {L("now", "ahora")} {clock(effective)}</span>}
          <span className="block text-xs text-muted">{current ? L("Your choice, on every phone and computer.", "Elegido por ti, en cada celular y computadora.") : L("Following this device's clock (changes by itself when you travel).", "Sigue el reloj de este dispositivo (cambia solo cuando viajas).")}</span>
        </span>
      </p>
      {calendarZone && calendarZone !== effective && (
        <div className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
          {L(`Your Google calendar is set to ${zoneName(calendarZone, "en")}.`, `Tu calendario de Google está en ${zoneName(calendarZone, "it")}.`)}{" "}
          <button disabled={pending} onClick={() => save(calendarZone)} className="font-semibold underline">{L("Use it", "Usarlo")}</button>
        </div>
      )}
      <label className="block text-xs font-medium text-stone-600">
        {L("My time zone", "Mi zona horaria")}
        <select value={pick} onChange={(e) => { setPick(e.target.value); setMsg(null); }} className="mt-1 block w-full rounded-lg border border-line bg-white px-3 py-2 text-sm">
          <option value={AUTO}>{L("Follow this device", "Seguir este dispositivo")}{device ? ` (${zoneName(device, lang)})` : ""}</option>
          {ZONES.map((z) => <option key={z.id} value={z.id}>{z[lang]}</option>)}
          {extra.filter((z, i, a) => a.indexOf(z) === i).map((z) => <option key={z} value={z}>{zoneName(z, lang)}</option>)}
        </select>
      </label>
      <p className="text-[11px] text-muted">{L("Meetings you book with a client in another zone are saved at the right moment for both of you: Google and Outlook show each guest their own time.", "Las citas con clientes en otra zona horaria se guardan a la hora correcta para ambos: Google y Outlook muestran a cada invitado su hora.")}</p>
      <div className="flex items-center gap-3">
        <Button type="button" disabled={pending || pick === (current ?? AUTO)} onClick={() => save(pick || null)}>{pending ? L("Saving…", "Guardando…") : L("Save", "Guardar")}</Button>
        {msg && <span className={`text-xs ${msg.ok ? "text-emerald-700" : "text-red-700"}`}>{msg.text}</span>}
      </div>
    </div>
  );
}
