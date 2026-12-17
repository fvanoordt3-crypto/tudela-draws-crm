"use client";

import Link from "@/components/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { UsersRound } from "lucide-react";
import { addAllAttendees } from "@/app/actions/show-attendees";

/** Put everyone new on the show's list into the CRM in one go, with progress. */
export function AddAllAttendees({ showId, count, lang }: { showId: string; count: number; lang: "en" | "it" }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const router = useRouter();
  const [state, setState] = useState<{ running: boolean; added: number; failed: number; done: boolean; error?: string }>({ running: false, added: 0, failed: 0, done: false });
  const run = async () => {
    if (!confirm(L(`Add ${count} new people from this list to the CRM as your prospects, linked to this show?`, `¿Agregar ${count} personas nuevas de esta lista al CRM como tus prospectos, vinculadas a esta feria?`))) return;
    let added = 0;
    const skip: string[] = [];
    setState({ running: true, added: 0, failed: 0, done: false });
    for (let guard = 0; guard < 200; guard++) {
      const r = await addAllAttendees(showId, skip).catch(() => ({ added: 0, failed: [], remaining: 0, error: "network" }));
      if (r.error) { setState((s) => ({ ...s, running: false, error: r.error })); return; }
      added += r.added;
      skip.push(...r.failed.map((f) => f.id));
      setState({ running: true, added, failed: skip.length, done: false });
      if (r.remaining === 0 || (r.added === 0 && r.failed.length === 0)) break;
    }
    setState({ running: false, added, failed: skip.length, done: true });
    router.refresh();
  };
  if (state.done) {
    return (
      <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
        {L(`Added ${state.added} people to the CRM.`, `Se agregaron ${state.added} personas al CRM.`)}{state.failed ? L(` ${state.failed} were skipped (already in the CRM with the same email, or missing details).`, ` ${state.failed} omitidas (ya en el CRM con el mismo correo, o faltan datos).`) : ""}{" "}
        <Link href={`/contacts?show=${showId}`} className="font-medium underline">{L("See them in Contacts", "Verlos en Contactos")}</Link>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" disabled={state.running} onClick={run} className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60">
        <UsersRound size={15} />
        {state.running ? L(`Adding… ${state.added} of ${count}`, `Agregando… ${state.added} de ${count}`) : L(`Add all ${count} new people to the CRM`, `Agregar las ${count} personas nuevas al CRM`)}
      </button>
      {state.error && <span className="text-xs text-red-700">{state.error}</span>}
      {!state.running && <span className="text-xs text-muted">{L("People you already know are not added twice.", "A quien ya conoces no se le agrega dos veces.")}</span>}
    </div>
  );
}
