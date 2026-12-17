"use client";

import { useEffect, useState, useTransition } from "react";
import { CalendarDays, Copy } from "lucide-react";
import { calendarToken } from "@/app/actions/session";
import { Button } from "@/components/ui";
import type { Lang } from "@/lib/i18n";

/** Subscribe link for the rep's own calendar app. */
export function CalendarFeed({ lang }: { lang: Lang }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [token, setToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, start] = useTransition();
  useEffect(() => { calendarToken().then(setToken).catch(() => {}); }, []);
  if (!token) return <p className="text-sm text-muted">…</p>;
  const host = window.location.host;
  const https = `https://${host}/api/calendar/${token}.ics`;
  const webcal = `webcal://${host}/api/calendar/${token}.ics`;
  const google = `https://calendar.google.com/calendar/render?cid=${encodeURIComponent(webcal)}`;
  const copy = async () => { try { await navigator.clipboard.writeText(https); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch {} };
  return (
    <div className="space-y-3 text-sm">
      <p className="text-muted">{L("One tap: your CRM follow-ups and meetings show up in your phone's calendar and stay up to date.", "Un toque: los seguimientos y citas del CRM aparecen en el calendario del celular y se mantienen actualizados.")}</p>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <a href={webcal} className="flex items-center justify-center gap-2 rounded-xl bg-brand-600 px-3 py-2.5 font-medium text-white"><CalendarDays size={16} /> {L("iPhone / Outlook calendar", "Calendario iPhone / Outlook")}</a>
        <a href={google} target="_blank" rel="noopener noreferrer" className="flex items-center justify-center gap-2 rounded-xl border border-line bg-white px-3 py-2.5 font-medium"><CalendarDays size={16} /> {L("Google Calendar (Android)", "Google Calendar (Android)")}</a>
      </div>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-lg bg-stone-100 px-2 py-1.5 text-xs">{https}</code>
        <Button size="sm" variant="secondary" onClick={copy}><Copy size={13} /> {copied ? L("Copied", "Copiado") : L("Copy", "Copiar")}</Button>
      </div>
      <p className="text-xs text-muted">
        {L("This link is private to you. If it was shared by mistake, ", "El enlace es privado. Si se compartió por error, ")}
        <button disabled={pending} onClick={() => start(async () => setToken(await calendarToken(true)))} className="text-brand-700 underline">{L("make a new one", "crea uno nuevo")}</button>.
      </p>
    </div>
  );
}
