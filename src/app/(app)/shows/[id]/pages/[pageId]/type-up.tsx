"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, ZoomIn, ZoomOut } from "lucide-react";
import { QuickAddForm, SavedList, type ShowRef } from "@/components/quick-add";
import { countPageLead, setShowPageDone } from "@/app/actions/shows";
import { Button } from "@/components/ui";
import { useT } from "@/components/i18n-provider";

export function TypeUp({ show, pageId, photo, done, nextHref }: { show: ShowRef; pageId: string; photo: string; done: boolean; nextHref: string | null }) {
  const { lang } = useT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const router = useRouter();
  const [saved, setSaved] = useState<{ id: string; name: string }[]>([]);
  const [zoom, setZoom] = useState(false);
  const [pending, start] = useTransition();
  const finish = (d: boolean) => start(async () => {
    await setShowPageDone(pageId, d);
    if (d && nextHref) router.push(nextHref);
    else router.refresh();
  });
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <div className="lg:sticky lg:top-4 lg:self-start">
        <div className={`relative overflow-auto rounded-2xl border border-line bg-stone-100 ${zoom ? "max-h-[75vh]" : ""}`}>
          {photo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={photo} alt={L("Show book page", "Página del cuaderno")} className={zoom ? "max-w-none" : "w-full"} style={zoom ? { width: "220%" } : undefined} />
          ) : <p className="p-6 text-sm text-muted">{L("The photo could not be loaded.", "Foto no disponible.")}</p>}
          <button type="button" onClick={() => setZoom((z) => !z)} className="absolute right-2 top-2 rounded-full bg-white/90 p-2 shadow" aria-label="Zoom">{zoom ? <ZoomOut size={16} /> : <ZoomIn size={16} />}</button>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {done ? (
            <>
              <span className="inline-flex items-center gap-1 text-sm text-emerald-700"><Check size={15} /> {L("Typed up", "Transcrita")}</span>
              <Button variant="ghost" disabled={pending} onClick={() => finish(false)}>{L("Reopen", "Reabrir")}</Button>
            </>
          ) : (
            <Button disabled={pending} onClick={() => finish(true)}><Check size={15} /> {nextHref ? L("Page done, next page", "Página terminada, siguiente") : L("Page done", "Página terminada")}</Button>
          )}
        </div>
      </div>
      <div className="rounded-2xl border border-line bg-white p-4 sm:p-5">
        <QuickAddForm show={show} readFrom={photo || undefined} autoFocus={false} onDone={(id, name) => { setSaved((s) => [{ id, name }, ...s]); void countPageLead(pageId); }} />
        <SavedList items={saved} />
      </div>
    </div>
  );
}
