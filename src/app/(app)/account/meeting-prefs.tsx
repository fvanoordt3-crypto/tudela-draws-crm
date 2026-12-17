"use client";

import { useEffect, useState, useTransition } from "react";
import { Video } from "lucide-react";
import { Button, Input } from "@/components/ui";
import { saveMeetingPrefs } from "@/app/actions/meeting-prefs";
import { meetingLink, meetingName, type VideoDefault } from "@/lib/meeting-link";
import { useMeetingPrefs } from "@/components/use-meeting-prefs";

/** Settings → Video meetings: the rep's own Teams (or Zoom) link and what new calls and meetings start with. */
export function MeetingPrefsForm({ lang, provider }: { lang: "en" | "it"; provider: "google" | "microsoft" | null }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const loaded = useMeetingPrefs(true);
  const [video, setVideo] = useState<VideoDefault>("none");
  const [link, setLink] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, run] = useTransition();
  useEffect(() => { if (loaded) { setVideo(loaded.video); setLink(loaded.link ?? ""); } }, [loaded]);

  const clean = meetingLink(link);
  const autoName = provider === "google" ? "Google Meet" : provider === "microsoft" ? "Teams" : null;
  const save = () => run(async () => {
    const r = await saveMeetingPrefs({ video, link }, lang);
    setMsg(r.error ? { ok: false, text: r.error } : { ok: true, text: L("Saved. New calls, meetings and bookings start with this.", "Guardado. Las nuevas llamadas, reuniones y reservas salen así.") });
  });
  const option = (v: VideoDefault, label: string, hint?: string, disabled?: boolean) => (
    <label className={`flex items-start gap-2 ${disabled ? "text-muted" : ""}`}>
      <input type="radio" name="video-default" className="mt-0.5" checked={video === v} disabled={disabled} onChange={() => { setVideo(v); setMsg(null); }} />
      <span>{label}{hint && <span className="block text-[11px] text-muted">{hint}</span>}</span>
    </label>
  );

  return (
    <div className="space-y-3 text-sm">
      <p className="text-xs text-muted">{L("Tudela Draws uses Microsoft Teams. Save your personal Teams link once and it goes into every call and meeting invite you send from the CRM, and into bookings from your booking link.", "Guarda una vez tu enlace personal de videollamada (Teams, Meet o Zoom): entra en cada invitación a llamadas y reuniones que manda el CRM y en las reservas de tu enlace.")}</p>
      <div className="space-y-1">
        <div className="relative">
          <Video size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <Input value={link} onChange={(e) => { setLink(e.target.value); setMsg(null); if (meetingLink(e.target.value) && video === "none") setVideo("link"); }} placeholder={L("My Teams link (or Zoom)", "Mi enlace de Teams (o Zoom)")} className="pl-9" inputMode="url" />
        </div>
        {link.trim() && !clean && <p className="text-[11px] text-red-700">{L("Paste the whole link, starting with https://", "Pega el enlace completo, que empieza con https://")}</p>}
        {clean && <p className="text-[11px] text-emerald-700">✓ {meetingName(clean)} · <a href={clean} target="_blank" rel="noopener noreferrer" className="underline">{L("test it", "pruébalo")}</a></p>}
        <details className="text-[11px] text-muted">
          <summary className="cursor-pointer">{L("Where do I find my Teams link?", "¿Dónde encuentro mi enlace de Teams?")}</summary>
          <ol className="ml-4 mt-1 list-decimal space-y-0.5">
            <li>{L("In Teams, open Calendar and make a new meeting called \"My Teams room\". Set it to repeat (no end date) so the link never expires.", "En Teams abre Calendario y crea una reunión \"Mi sala de Teams\". Hazla recurrente (sin fin) para que el enlace no venza.")}</li>
            <li>{L("Open it, click \"Copy link\" (or right-click \"Join the meeting now\" and copy the link).", "Ábrela, haz clic en \"Copiar vínculo\" (o clic derecho en \"Unirse a la reunión\" y copia el enlace).")}</li>
            <li>{L("Paste it here and Save. Same link for every client: only one meeting at a time.", "Pégalo aquí y Guarda. Mismo enlace para cada cliente: una reunión a la vez.")}</li>
          </ol>
        </details>
      </div>
      <div className="space-y-1.5 rounded-xl bg-stone-50 p-2.5 text-xs">
        <p className="font-medium">{L("New calls and meetings start with:", "Las nuevas llamadas y reuniones salen con:")}</p>
        {option("link", L("My Teams link (above)", "Mi enlace de Teams (arriba)"), undefined, !clean)}
        {option("auto", autoName ? L(`A new ${autoName} link each time`, `Un nuevo enlace de ${autoName} cada vez`) : L("A new video link each time", "Un nuevo enlace de video cada vez"),
          autoName ? (provider === "google" ? L("Made by your Google Calendar. Guests join with any browser.", "Creado desde tu Google Calendar. Los invitados entran desde cualquier navegador.") : undefined)
            : L("Connect your calendar first (above).", "Conecta primero el calendario (arriba)."), !autoName)}
        {option("none", L("No video (I'll pick each time)", "Sin video (elijo cada vez)"))}
        <p className="text-[11px] text-muted">{L("You can still change it on each invite. Visits never get a video link.", "Siempre puedes cambiarlo en cada invitación. Las visitas nunca llevan enlace de video.")}</p>
      </div>
      {msg && <p className={`text-xs ${msg.ok ? "text-emerald-700" : "text-red-700"}`}>{msg.text}</p>}
      <Button size="sm" disabled={pending || !loaded} onClick={save}>{pending ? "…" : L("Save", "Guardar")}</Button>
    </div>
  );
}
