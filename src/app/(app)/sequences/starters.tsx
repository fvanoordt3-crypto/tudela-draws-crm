"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Sparkles } from "lucide-react";
import { addStarterSequences } from "@/app/actions/sequences";

/** One tap: create the team's ready-made sequences (only the ones not there yet). */
export function AddStarters({ lang, missing }: { lang: "en" | "it"; missing: number }) {
  const router = useRouter();
  const [msg, setMsg] = useState("");
  const [pending, start] = useTransition();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  if (!missing) return null;
  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        disabled={pending}
        onClick={() => start(async () => {
          const r = await addStarterSequences(lang);
          setMsg(r.error ?? L(`${r.added} added`, `${r.added} agregadas`));
          router.refresh();
        })}
        className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-3 py-2 text-sm font-medium hover:bg-stone-50 disabled:opacity-50"
      >
        <Sparkles size={15} /> {pending ? L("Adding…", "Agregando…") : L(`Add ${missing} starter sequence${missing > 1 ? "s" : ""}`, `Agregar ${missing} secuencias listas`)}
      </button>
      {msg && <span className="text-xs text-muted">{msg}</span>}
    </span>
  );
}
