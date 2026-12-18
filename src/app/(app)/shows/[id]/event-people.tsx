"use client";

import { useState, useTransition } from "react";
import Link from "@/components/link";
import { X } from "lucide-react";
import { searchContacts, type ContactHit } from "@/app/actions/deals";
import { linkEventContact, unlinkEventContact, type EventRole } from "@/app/actions/event-contacts";

const ROLE: Record<EventRole, string> = { organizer: "Organiza", participant: "Participa", sponsor: "Auspicia", invited: "Invitado" };

/** People linked to this event: who organizes it, who takes part. Not only "where we met". */
export function EventPeople({ showId, people, canEdit }: { showId: string; people: { id: string; name: string; role: EventRole }[]; canEdit: boolean }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<ContactHit[]>([]);
  const [role, setRole] = useState<EventRole>("participant");
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();
  const find = (v: string) => { setQ(v); if (v.trim().length >= 2) void searchContacts(v).then(setHits); else setHits([]); };
  return (
    <section className="rounded-2xl border border-line bg-white p-4">
      <h2 className="text-sm font-semibold">Contactos del evento</h2>
      <p className="mb-2 text-xs text-muted">Quién organiza, participa o auspicia. Aparecen en Hoy cuando el evento se acerca.</p>
      {people.length ? (
        <ul className="mb-2 flex flex-wrap gap-2 text-sm">
          {people.map((p) => (
            <li key={p.id} className="flex items-center gap-1.5 rounded-full border border-line px-3 py-1">
              <Link href={`/contacts/${p.id}`} className="hover:underline">{p.name}</Link>
              <span className="text-xs text-muted">{ROLE[p.role] ?? p.role}</span>
              {canEdit && <button aria-label="Quitar" disabled={pending} onClick={() => start(async () => { const r = await unlinkEventContact(showId, p.id); if (r.error) setErr(r.error); })} className="text-stone-400 hover:text-red-600"><X size={13} /></button>}
            </li>
          ))}
        </ul>
      ) : <p className="mb-2 text-sm text-stone-400">Aún nadie vinculado.</p>}
      {canEdit && (
        <div className="relative flex flex-wrap gap-2">
          <input value={q} onChange={(e) => find(e.target.value)} placeholder="Buscar contacto…" className="min-w-0 flex-1 rounded-lg border border-line px-3 py-2 text-sm" />
          <select value={role} onChange={(e) => setRole(e.target.value as EventRole)} className="rounded-lg border border-line px-2 py-2 text-sm">
            {(Object.keys(ROLE) as EventRole[]).map((r) => <option key={r} value={r}>{ROLE[r]}</option>)}
          </select>
          {hits.length > 0 && (
            <ul className="absolute left-0 top-full z-10 mt-1 w-full max-w-md overflow-hidden rounded-lg border border-line bg-white shadow-lg">
              {hits.map((h) => (
                <li key={h.id}>
                  <button className="block w-full px-3 py-2 text-left text-sm hover:bg-stone-50" onClick={() => start(async () => { const r = await linkEventContact(showId, h.id, role); if (r.error) setErr(r.error); else { setQ(""); setHits([]); } })}>
                    {h.full_name}{h.company_name ? <span className="text-xs text-muted"> · {h.company_name}</span> : null}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {err && <p className="mt-1 text-xs text-red-600">{err}</p>}
    </section>
  );
}
