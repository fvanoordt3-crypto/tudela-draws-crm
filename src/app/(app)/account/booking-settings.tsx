"use client";

import { useState, useTransition } from "react";
import { AHEAD, BUFFERS, MEETING_LENGTHS, NOTICE, US_ZONES, hm, parseHm, type BookingSettings } from "@/lib/booking";
import { saveBookingSettings } from "@/app/actions/booking";
import { BookingLinkButton } from "@/components/booking-link-button";

const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const TIMES = Array.from({ length: 49 }, (_, i) => hm(i * 30));

/** Settings → My booking link: the link, when clients can book, how long, and the page's short intro. */
export function BookingSettingsForm({ lang, initial, url: initialUrl, calendarLinked }: { lang: "en" | "it"; initial: BookingSettings; url: string; calendarLinked: boolean }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [s, setS] = useState(initial);
  const [start, setStart] = useState(hm(initial.start_min));
  const [end, setEnd] = useState(hm(initial.end_min));
  const [url, setUrl] = useState(initialUrl);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, run] = useTransition();
  const set = <K extends keyof BookingSettings>(k: K, v: BookingSettings[K]) => { setS((x) => ({ ...x, [k]: v })); setMsg(null); };
  const dayName = (d: number) => new Intl.DateTimeFormat(lang === "it" ? "es-PE" : "en-US", { weekday: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2026, 0, 4 + d)));
  const zones = US_ZONES.includes(s.time_zone) ? US_ZONES : [s.time_zone, ...US_ZONES];
  const timeLabel = (t: string) => (lang === "it" ? t : new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" }).format(new Date(Date.UTC(2026, 0, 1, 0, parseHm(t) ?? 0))).replace(/^12:00 AM$/, t === "24:00" ? "Midnight" : "12:00 AM"));
  const box = "rounded-lg border border-line bg-white px-2 py-1.5 text-sm";

  const save = () => run(async () => {
    const a = parseHm(start), b = parseHm(end);
    if (a == null || b == null) { setMsg({ ok: false, text: L("Write times like 9:00 and 17:00.", "Escribe los horarios como 9:00 y 17:00.") }); return; }
    const r = await saveBookingSettings({ ...s, start_min: a, end_min: b }, lang);
    if (r.error) setMsg({ ok: false, text: r.error });
    else { setMsg({ ok: true, text: L("Saved. Your link shows the new times right away.", "Guardado. El enlace muestra los nuevos horarios al instante.") }); if (r.url) setUrl(r.url); }
  });

  return (
    <div className="space-y-4 text-sm">
      <p className="text-xs text-muted">{L("Share this link with clients: they pick a free time and it lands in your calendar and the CRM. Free times = your hours below, minus anything already in your calendar.", "Comparte este enlace con tus clientes: eligen un horario libre y queda en tu calendario y en el CRM. Horarios libres = tus horarios de abajo, menos lo que ya tienes en el calendario.")}</p>
      <div className="flex flex-wrap items-center gap-2">
        <a href={url} target="_blank" rel="noopener noreferrer" className="break-all font-medium text-brand-700 hover:underline">{url.replace(/^https:\/\//, "")}</a>
        <BookingLinkButton lang={lang} url={url} compact />
      </div>
      {!calendarLinked && <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">{L("Your calendar isn't linked: the page only knows your CRM bookings, and clients get an \"add to calendar\" link instead of an invite. Link Google or Outlook above.", "Tu calendario no está conectado: la página solo conoce las citas del CRM y los clientes reciben un enlace \"agregar al calendario\" en vez de la invitación. Conecta Google u Outlook arriba.")}</p>}

      <label className="flex items-center gap-2"><input type="checkbox" checked={s.enabled} onChange={(e) => set("enabled", e.target.checked)} /> {L("Booking link on", "Enlace de reservas activo")}</label>

      <div>
        <p className="mb-1 text-xs font-medium text-stone-600">{L("Days", "Días")}</p>
        <div className="flex flex-wrap gap-1.5">
          {DAY_ORDER.map((d) => (
            <label key={d} className={`cursor-pointer rounded-full border px-3 py-1 text-xs ${s.days.includes(d) ? "border-brand-600 bg-brand-600 text-white" : "border-line bg-white"}`}>
              <input type="checkbox" className="sr-only" checked={s.days.includes(d)} onChange={(e) => set("days", e.target.checked ? [...s.days, d] : s.days.filter((x) => x !== d))} />
              {dayName(d)}
            </label>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <label className="text-xs text-stone-600">{L("From", "Desde")}<select value={start} onChange={(e) => { setStart(e.target.value); setMsg(null); }} className={`mt-1 block w-full ${box}`}>{TIMES.map((t) => <option key={t} value={t}>{timeLabel(t)}</option>)}</select></label>
        <label className="text-xs text-stone-600">{L("To", "Hasta")}<select value={end} onChange={(e) => { setEnd(e.target.value); setMsg(null); }} className={`mt-1 block w-full ${box}`}>{TIMES.map((t) => <option key={t} value={t}>{timeLabel(t)}</option>)}</select></label>
        <label className="col-span-2 text-xs text-stone-600">{L("Time zone", "Zona horaria")}
          <select value={s.time_zone} onChange={(e) => set("time_zone", e.target.value)} className={`mt-1 block w-full ${box}`}>
            {zones.map((z) => <option key={z} value={z}>{z.replace(/_/g, " ")}</option>)}
          </select>
        </label>
        <label className="text-xs text-stone-600">{L("Meeting length", "Duración de la reunión")}
          <select value={s.meeting_min} onChange={(e) => set("meeting_min", Number(e.target.value))} className={`mt-1 block w-full ${box}`}>
            {MEETING_LENGTHS.map((m) => <option key={m} value={m}>{m} min</option>)}
          </select>
        </label>
        <label className="text-xs text-stone-600">{L("Gap between meetings", "Pausa entre reuniones")}
          <select value={s.buffer_min} onChange={(e) => set("buffer_min", Number(e.target.value))} className={`mt-1 block w-full ${box}`}>
            {BUFFERS.map((m) => <option key={m} value={m}>{m ? `${m} min` : L("None", "Ninguna")}</option>)}
          </select>
        </label>
        <label className="text-xs text-stone-600">{L("Bookable up to", "Reservable hasta")}
          <select value={s.days_ahead} onChange={(e) => set("days_ahead", Number(e.target.value))} className={`mt-1 block w-full ${box}`}>
            {AHEAD.map((d) => <option key={d} value={d}>{L(`${d} days ahead`, `${d} días antes`)}</option>)}
          </select>
        </label>
        <label className="text-xs text-stone-600">{L("Least notice", "Aviso mínimo")}
          <select value={s.notice_hours} onChange={(e) => set("notice_hours", Number(e.target.value))} className={`mt-1 block w-full ${box}`}>
            {NOTICE.map((h) => <option key={h} value={h}>{h === 0 ? L("None", "Ninguno") : h < 24 ? `${h} h` : L(`${h / 24} day${h > 24 ? "s" : ""}`, `${h / 24} día${h > 24 ? "s" : ""}`)}</option>)}
          </select>
        </label>
      </div>

      <label className="flex items-center gap-2"><input type="checkbox" checked={s.video} onChange={(e) => set("video", e.target.checked)} /> {L("Add a video link to the invite (your Teams link from Video meetings, or a new Meet/Teams link)", "Agregar un enlace de video a la invitación (tu enlace de Reuniones por video, o un nuevo enlace Meet/Teams)")}</label>

      <label className="block text-xs text-stone-600">{L("Short note on your page (optional)", "Nota breve en tu página (opcional)")}
        <textarea rows={2} maxLength={500} value={s.intro ?? ""} onChange={(e) => set("intro", e.target.value)} placeholder={L("e.g. A quick call to talk about our products for your stores.", "ej. Una llamada corta para conversar sobre nuestros productos y colaboraciones.")} className={`mt-1 block w-full ${box}`} />
      </label>

      <label className="block text-xs text-stone-600">{L("Link name", "Nombre del enlace")}
        <span className="mt-1 flex items-center gap-1"><span className="text-stone-400">/book/</span><input value={s.slug} maxLength={50} onChange={(e) => set("slug", e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))} className={`flex-1 ${box}`} /></span>
        <span className="mt-1 block text-stone-400">{L("Changing it stops the old link from working.", "Si lo cambias, el enlace anterior deja de funcionar.")}</span>
      </label>

      <div className="flex items-center gap-3">
        <button type="button" onClick={save} disabled={pending} className="rounded-lg bg-brand-600 px-4 py-2 font-semibold text-white hover:bg-brand-700 disabled:opacity-60">{pending ? L("Saving...", "Guardando...") : L("Save", "Guardar")}</button>
        {msg && <span className={msg.ok ? "text-xs text-emerald-700" : "text-xs text-red-700"}>{msg.text}</span>}
      </div>
    </div>
  );
}
