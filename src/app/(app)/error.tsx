"use client";

import { startTransition, useEffect } from "react";
import { useRouter } from "next/navigation";
import { closeAllDrafts } from "@/lib/drafts";

/**
 * If a page breaks outside its cards, the menu stays and this note replaces the page, instead of
 * a blank "Application error" screen. Kept drafts stop re-opening by themselves, so a reload works.
 */
export default function PageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const router = useRouter();
  useEffect(() => { closeAllDrafts(); console.error("[PageError]", error); }, [error]);
  // A busy server (Cloudflare free plan, Error 1102) usually answers the next try: retry by itself,
  // twice at most per page in a minute, so a real fault still shows this note instead of looping.
  useEffect(() => {
    const key = `mc_retry:${location.pathname}${location.search}`;
    let tries: number[] = [];
    try { tries = (JSON.parse(sessionStorage.getItem(key) ?? "[]") as number[]).filter((t) => Date.now() - t < 60000); } catch {}
    if (tries.length >= 2) return;
    try { sessionStorage.setItem(key, JSON.stringify([...tries, Date.now()])); } catch {}
    const id = setTimeout(() => startTransition(() => { router.refresh(); reset(); }), 800 + tries.length * 1200);
    return () => clearTimeout(id);
  }, [error, reset, router]);
  const it = typeof document !== "undefined" && document.documentElement.lang === "es";
  return (
    <div role="alert" className="mx-auto max-w-md space-y-3 rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
      <p className="font-semibold">{it ? "Esta página no cargó bien." : "This page didn't load properly."}</p>
      <p>{it ? "No se perdió ningún dato. Intenta de nuevo; si sigue pasando, avisa al administrador." : "Nothing was lost. Try again; if it keeps happening, tell joe."}</p>
      <div className="flex gap-2">
        <button type="button" onClick={() => reset()} className="rounded-lg bg-brand-600 px-3 py-1.5 font-medium text-white">{it ? "Reintentar" : "Try again"}</button>
        <button type="button" onClick={() => window.location.reload()} className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 font-medium">{it ? "Recargar" : "Reload"}</button>
      </div>
    </div>
  );
}
