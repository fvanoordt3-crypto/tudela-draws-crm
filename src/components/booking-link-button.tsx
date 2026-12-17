"use client";

import { useState } from "react";
import Link from "next/link";
import { CalendarCheck, Check } from "lucide-react";
import clsx from "clsx";
import { myBookingLink } from "@/app/actions/booking";

/**
 * "Copy my booking link": the rep's public page where clients pick a free time. The link is fetched on tap
 * (nothing extra on page load). iPhones only allow copying during the tap, so the copy is handed a promise.
 */
export function BookingLinkButton({ lang, url: known, compact }: { lang: "en" | "it"; url?: string; compact?: boolean }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [state, setState] = useState<"idle" | "copied" | "show">("idle");
  const [url, setUrl] = useState(known ?? "");
  const [error, setError] = useState<string | null>(null);

  const get = async () => {
    if (url) return url;
    const r = await myBookingLink();
    if (!r.url) throw new Error(r.error ?? "no link");
    setUrl(r.url);
    return r.url;
  };

  const copy = async () => {
    setError(null);
    const p = get();
    try {
      if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
        await navigator.clipboard.write([new ClipboardItem({ "text/plain": p.then((u) => new Blob([u], { type: "text/plain" })) })]);
      } else {
        await navigator.clipboard.writeText(await p);
      }
      setState("copied");
      setTimeout(() => setState("idle"), 2500);
    } catch {
      // Copy blocked (or the link failed): show the link to select by hand.
      try { await p; setState("show"); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    }
  };

  return (
    <span className="relative inline-flex flex-col">
      <button type="button" onClick={copy} title={L("Copy your booking link: clients pick a free time with you", "Copia tu enlace de reservas: los clientes eligen un horario libre contigo")}
        className={clsx("inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-medium", state === "copied" ? "border-emerald-500 bg-emerald-50 text-emerald-800" : "border-line bg-white text-stone-700 hover:bg-stone-50")}>
        {state === "copied" ? <Check size={15} /> : <CalendarCheck size={15} className="text-brand-600" />}
        {state === "copied" ? L("Link copied", "Enlace copiado") : compact ? L("Booking link", "Enlace de reservas") : L("Copy my booking link", "Copiar mi enlace de reservas")}
      </button>
      {state === "show" && url && (
        <span className="absolute right-0 top-full z-30 mt-1 w-72 rounded-lg border border-line bg-white p-2 text-xs shadow-lg">
          <input readOnly value={url} onFocus={(e) => e.currentTarget.select()} autoFocus className="w-full rounded border border-line px-2 py-1" />
          <span className="mt-1 flex justify-between">
            <Link href="/account#booking" className="text-brand-600 hover:underline">{L("Hours and settings", "Horarios y configuración")}</Link>
            <button type="button" onClick={() => setState("idle")} className="text-stone-500">{L("Close", "Cerrar")}</button>
          </span>
        </span>
      )}
      {error && <span className="mt-1 max-w-64 text-xs text-red-700">{error}</span>}
    </span>
  );
}
