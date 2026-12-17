"use client";

import { useState, useTransition } from "react";
import Link from "@/components/link";
import { Repeat } from "lucide-react";
import { enroll, listSequences } from "@/app/actions/sequences";
import { searchContacts, type ContactHit } from "@/app/actions/deals";
import { Button, Input, Select } from "@/components/ui";
import { Modal } from "@/components/modal";
import { useT } from "@/components/i18n-provider";

/** "Add to sequence" for the people on screen (contacts list) or one person (contact page). */
export function AddToSequence({ ids, label }: { ids: string[]; label?: string }) {
  const { lang } = useT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [open, setOpen] = useState(false);
  const [seqs, setSeqs] = useState<{ id: string; name: string; steps: number }[] | null>(null);
  const [pick, setPick] = useState("");
  const [msg, setMsg] = useState("");
  const [pending, start] = useTransition();
  if (!ids.length) return null;
  const openIt = () => start(async () => { setOpen(true); setMsg(""); const s = await listSequences(); setSeqs(s); setPick(s[0]?.id ?? ""); });
  const go = () => start(async () => {
    const r = await enroll(pick, ids);
    if (r.error) return setMsg(r.error);
    setMsg(L(`${r.added} added.`, `${r.added} agregados.`) + (r.skipped.length ? ` ${L("Skipped", "Omitidos")}: ${r.skipped.slice(0, 5).map((s) => `${s.name} (${s.why})`).join(", ")}${r.skipped.length > 5 ? "…" : ""}` : ""));
  });
  return (
    <>
      <button type="button" onClick={openIt} className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-3 py-2 text-sm font-medium hover:bg-stone-50">
        <Repeat size={15} /> {label ?? L("Add to sequence", "Agregar a secuencia")}
      </button>
      {open && (
        <Modal onClose={() => setOpen(false)} className="max-w-md">
          <h2 className="text-base font-semibold">{L("Add to a sequence", "Agregar a una secuencia")}</h2>
          <p className="mb-3 text-sm text-muted">{ids.length === 1 ? L("This person gets the steps on schedule until someone logs a conversation with them.", "Esta persona recibe los pasos previstos hasta que alguien registre una conversación.") : L(`The ${ids.length} people on screen. Anyone already in a sequence, without a working email or marked do-not-contact is skipped.`, `Las ${ids.length} personas de la lista. Quien ya está en una secuencia, sin correo válido o que no quiere ser contactado se omite.`)}</p>
          {seqs === null ? <p className="text-sm text-muted">…</p> : seqs.length === 0 ? (
            <p className="text-sm">{L("No sequences yet.", "Ninguna secuencia.")} <Link href="/sequences" className="text-brand-700">{L("Create one", "Crea una")} →</Link></p>
          ) : (
            <Select value={pick} onChange={(e) => setPick(e.target.value)}>{seqs.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.steps} {L("steps", "pasos")})</option>)}</Select>
          )}
          {msg && <p className="mt-2 text-sm text-muted">{msg}</p>}
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>{L("Close", "Cerrar")}</Button>
            <Button disabled={pending || !pick} onClick={go}>{L("Add", "Agregar")}</Button>
          </div>
        </Modal>
      )}
    </>
  );
}

/** On a sequence's page: find people by name and add them. */
export function EnrollSearch({ sequenceId }: { sequenceId: string }) {
  const { lang } = useT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<ContactHit[]>([]);
  const [msg, setMsg] = useState("");
  const [pending, start] = useTransition();
  return (
    <div className="space-y-2">
      <Input value={q} placeholder={L("Find a person to add…", "Busca una persona para agregar…")} onChange={(e) => { const v = e.target.value; setQ(v); start(async () => setHits(v.trim().length > 1 ? await searchContacts(v) : [])); }} />
      {hits.length > 0 && (
        <ul className="divide-y divide-line rounded-xl border border-line">
          {hits.map((h) => (
            <li key={h.id} className="flex items-center gap-2 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate">{h.full_name}{h.company_name ? <span className="text-muted"> · {h.company_name}</span> : null}</span>
              <Button size="sm" variant="secondary" disabled={pending} onClick={() => start(async () => { const r = await enroll(sequenceId, [h.id]); setMsg(r.error ?? (r.added ? L(`${h.full_name} added.`, `${h.full_name} agregado.`) : `${h.full_name}: ${r.skipped[0]?.why ?? ""}`)); setHits([]); setQ(""); })}>{L("Add", "Agregar")}</Button>
            </li>
          ))}
        </ul>
      )}
      {msg && <p className="text-sm text-muted">{msg}</p>}
    </div>
  );
}
