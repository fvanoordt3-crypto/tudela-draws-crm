"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { BookOpen, Loader2 } from "lucide-react";
import { uploadPhotos } from "@/lib/photo";
import { addShowPages } from "@/app/actions/shows";

/**
 * "Photo of a book page": the reps keep writing in the paper show book; a photo of each
 * page is saved on the show, so the page is never lost and can be typed up after the show.
 */
export function BookPhoto({ showId, lang, compact = false }: { showId: string; lang: "en" | "it"; compact?: boolean }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const router = useRouter();
  const camera = useRef<HTMLInputElement>(null);
  const pick = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState("");
  const [pending, start] = useTransition();

  const send = (files: FileList | null) => {
    if (!files?.length) return;
    const list = Array.from(files).slice(0, 30);
    start(async () => {
      setMsg("");
      const up = await uploadPhotos(`shows/${showId}/pages`, list);
      if (!up.paths.length) {
        setMsg(L(`The photo could not be saved (${up.error ?? "storage not set up yet"}). Keep the paper page for now.`, `La foto no se guardó (${up.error ?? "almacenamiento aún no activo"}). Guarda la hoja de papel por ahora.`));
        return;
      }
      const r = await addShowPages(showId, up.paths);
      setMsg(r.error
        ? L(`Photo uploaded but not listed (${r.error}). Ask your admin to run the show-capture database step.`, `Foto subida pero no registrada (${r.error}). Pide al administrador que complete el paso en la base de datos.`)
        : L(`${r.n} page${r.n === 1 ? "" : "s"} saved on the show, to type up later.`, `${r.n} página${r.n === 1 ? " guardada" : "s guardadas"} en la feria, para transcribir después.`));
      router.refresh();
      if (camera.current) camera.current.value = "";
      if (pick.current) pick.current.value = "";
    });
  };

  return (
    <div className={compact ? "" : "rounded-2xl border border-line bg-white p-4"}>
      <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => send(e.target.files)} />
      <input ref={pick} type="file" accept="image/*" multiple className="hidden" onChange={(e) => send(e.target.files)} />
      <button type="button" disabled={pending} onClick={() => camera.current?.click()} className="flex w-full items-center justify-center gap-2 rounded-xl border border-line bg-stone-50 px-3 py-3 text-sm font-medium text-stone-800 hover:bg-stone-100 disabled:opacity-70">
        {pending ? <Loader2 size={18} className="animate-spin" /> : <BookOpen size={18} />}
        {pending ? L("Saving the page…", "Guardando la página…") : L("Photo of a show-book page", "Foto de una página del cuaderno")}
      </button>
      <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
        <span>{L("Wrote it on paper? Snap the page: it's kept on this show to type up later.", "¿Lo escribiste en el cuaderno? Fotografía la página: queda en la feria para transcribir después.")}</span>
        <button type="button" disabled={pending} onClick={() => pick.current?.click()} className="text-brand-700 hover:underline">{L("or choose photos", "o elige fotos")}</button>
      </div>
      {msg && <p className="mt-1.5 text-xs text-ink">{msg}</p>}
    </div>
  );
}
