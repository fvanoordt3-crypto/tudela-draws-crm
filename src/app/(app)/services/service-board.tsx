"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "@/components/link";
import clsx from "clsx";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { archiveService, moveService, saveService } from "@/app/actions/services";
import { LOST_STAGE, SERVICE_KINDS, SERVICE_STAGES, soles } from "@/lib/services";
import { label } from "@/lib/picklists";
import { fmtDate } from "@/lib/dates";
import { Button, Input, Label, Select, Textarea } from "@/components/ui";
import { Modal } from "@/components/modal";
import { useT } from "@/components/i18n-provider";

export type ServiceRow = {
  id: string; name: string; kind: string; stage: string; value: number | null; deposit: number | null; due_date: string | null;
  location: string | null; notes: string | null; company_id: string | null; contact_id: string | null; company_name: string | null; contact_name: string | null;
};

const KIND_TONE: Record<string, string> = {
  mural: "bg-amber-50 text-amber-800", brand_collab: "bg-brand-50 text-brand-700", licensing: "bg-sky-50 text-sky-800",
  custom_art: "bg-emerald-50 text-emerald-800", corporate_gift: "bg-stone-100 text-stone-700", other: "bg-stone-100 text-stone-700",
};

export function ServiceBoard({ rows, canEdit, companies, contacts, openNew, preset }: {
  rows: ServiceRow[]; canEdit: boolean; companies: { id: string; name: string }[]; contacts: { id: string; full_name: string }[];
  openNew: boolean; preset: { company_id: string | null; contact_id: string | null };
}) {
  const { lang } = useT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const router = useRouter();
  const [local, setLocal] = useState(rows);
  useEffect(() => setLocal(rows), [rows]);
  const [editing, setEditing] = useState<ServiceRow | "new" | null>(openNew ? "new" : null);
  const [showLost, setShowLost] = useState(false);
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();
  const order = SERVICE_STAGES.map((s) => s.value);

  const move = (r: ServiceRow, dir: -1 | 1) => {
    const next = order[order.indexOf(r.stage) + dir];
    if (!next) return;
    setLocal((l) => l.map((x) => (x.id === r.id ? { ...x, stage: next } : x)));
    start(async () => { const res = await moveService(r.id, next); if (res?.error) { setErr(res.error); setLocal(rows); } else router.refresh(); });
  };
  const lost = local.filter((r) => r.stage === LOST_STAGE.value);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted">{L("Use the arrows to move a project to the next stage. Click a card to edit it.", "Usa las flechas para pasar un proyecto a la siguiente etapa. Toca una tarjeta para editarla.")}</p>
        {canEdit && <Button onClick={() => setEditing("new")}><Plus size={16} />{L("New project", "Nuevo proyecto")}</Button>}
      </div>
      {err && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{err}</p>}
      <div className="grid gap-3 overflow-x-auto pb-2 md:grid-cols-5">
        {SERVICE_STAGES.map((st, i) => {
          const list = local.filter((r) => r.stage === st.value);
          const total = list.reduce((s, r) => s + (r.value ?? 0), 0);
          return (
            <section key={st.value} className="min-w-[220px] rounded-2xl border border-line bg-stone-50/60 p-2.5">
              <header className="mb-2 px-1">
                <div className="flex items-baseline justify-between gap-2">
                  <h2 className="text-sm font-semibold">{i + 1}. {st[lang]}</h2>
                  <span className="text-xs text-muted">{list.length}</span>
                </div>
                <p className="text-[11px] text-muted">{st.hint}</p>
                {total > 0 && <p className="tabular mt-0.5 text-xs font-medium">{soles(total)}</p>}
              </header>
              <ul className="space-y-2">
                {list.map((r) => (
                  <li key={r.id} className="rounded-xl border border-line bg-white p-2.5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
                    <button type="button" onClick={() => setEditing(r)} className="block w-full text-left">
                      <span className={clsx("inline-block rounded-full px-2 py-0.5 text-[10px] font-medium", KIND_TONE[r.kind] ?? KIND_TONE.other)}>{label(SERVICE_KINDS, r.kind, lang)}</span>
                      <p className="mt-1 text-sm font-medium leading-snug">{r.name}</p>
                      {(r.company_name || r.contact_name) && <p className="text-xs text-muted">{[r.company_name, r.contact_name].filter(Boolean).join(" · ")}</p>}
                      <p className="tabular mt-1 text-xs">
                        {soles(r.value)}
                        {r.deposit ? <span className="text-emerald-700"> · {L("deposit", "adelanto")} {soles(r.deposit)}</span> : null}
                      </p>
                      {r.due_date && <p className="text-[11px] text-muted">{L("Due", "Entrega")}: {fmtDate(r.due_date, lang)}</p>}
                    </button>
                    {canEdit && (
                      <div className="mt-1.5 flex justify-between">
                        <button type="button" aria-label={L("Previous stage", "Etapa anterior")} disabled={i === 0 || pending} onClick={() => move(r, -1)} className="rounded-md p-1 text-stone-500 hover:bg-stone-100 disabled:opacity-30"><ChevronLeft size={16} /></button>
                        <button type="button" aria-label={L("Next stage", "Siguiente etapa")} disabled={i === order.length - 1 || pending} onClick={() => move(r, 1)} className="rounded-md p-1 text-stone-500 hover:bg-stone-100 disabled:opacity-30"><ChevronRight size={16} /></button>
                      </div>
                    )}
                  </li>
                ))}
                {!list.length && <li className="px-1 py-4 text-center text-xs text-stone-400">{L("Nothing here", "Nada aquí")}</li>}
              </ul>
            </section>
          );
        })}
      </div>
      {lost.length > 0 && (
        <div className="text-sm">
          <button type="button" onClick={() => setShowLost((v) => !v)} className="text-xs font-medium text-muted hover:text-ink">
            {showLost ? L("Hide lost", "Ocultar perdidos") : L(`Show lost (${lost.length})`, `Ver perdidos (${lost.length})`)}
          </button>
          {showLost && <ul className="mt-2 space-y-1">{lost.map((r) => <li key={r.id}><button type="button" className="text-left hover:underline" onClick={() => setEditing(r)}>{r.name}</button> <span className="text-xs text-muted">{soles(r.value)}</span></li>)}</ul>}
        </div>
      )}
      {editing && (
        <ServiceForm row={editing === "new" ? null : editing} preset={preset} companies={companies} contacts={contacts} canEdit={canEdit} lang={lang}
          onClose={() => setEditing(null)} onSaved={() => { setEditing(null); router.refresh(); }} />
      )}
    </div>
  );
}

function ServiceForm({ row, preset, companies, contacts, canEdit, lang, onClose, onSaved }: {
  row: ServiceRow | null; preset: { company_id: string | null; contact_id: string | null }; companies: { id: string; name: string }[]; contacts: { id: string; full_name: string }[];
  canEdit: boolean; lang: "it" | "en"; onClose: () => void; onSaved: () => void;
}) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();
  return (
    <Modal onClose={onClose} className="sm:max-w-lg">
      <h2 className="mb-3 text-lg font-semibold">{row ? L("Edit project", "Editar proyecto") : L("New project", "Nuevo proyecto")}</h2>
      <form className="space-y-3" action={(fd) => start(async () => { setErr(""); const r = await saveService(fd); if (r?.error) setErr(r.error); else onSaved(); })}>
        {row && <input type="hidden" name="id" value={row.id} />}
        <label className="block"><Label>{L("Project", "Proyecto")}</Label><Input name="name" required defaultValue={row?.name ?? ""} placeholder={L("e.g. Mural for café terrace", "ej. Mural terraza del café")} disabled={!canEdit} /></label>
        <div className="grid grid-cols-2 gap-2">
          <label><Label>{L("Type", "Tipo")}</Label><Select name="kind" defaultValue={row?.kind ?? "mural"} disabled={!canEdit}>{SERVICE_KINDS.map((k) => <option key={k.value} value={k.value}>{k[lang]}</option>)}</Select></label>
          <label><Label>{L("Stage", "Etapa")}</Label><Select name="stage" defaultValue={row?.stage ?? "brief"} disabled={!canEdit}>{[...SERVICE_STAGES, LOST_STAGE].map((k) => <option key={k.value} value={k.value}>{k[lang]}</option>)}</Select></label>
          <label><Label>{L("Price (S/)", "Precio (S/)")}</Label><Input name="value" inputMode="decimal" defaultValue={row?.value ?? ""} disabled={!canEdit} /></label>
          <label><Label>{L("Deposit received (S/)", "Adelanto recibido (S/)")}</Label><Input name="deposit" inputMode="decimal" defaultValue={row?.deposit ?? ""} disabled={!canEdit} /></label>
          <label><Label>{L("Delivery date", "Fecha de entrega")}</Label><Input name="due_date" type="date" defaultValue={row?.due_date ?? ""} disabled={!canEdit} /></label>
          <label><Label hint={L("optional", "opcional")}>{L("Place", "Lugar")}</Label><Input name="location" defaultValue={row?.location ?? ""} placeholder="Barranco, Lima" disabled={!canEdit} /></label>
          <label><Label>{L("Company", "Empresa")}</Label><Select name="company_id" defaultValue={row?.company_id ?? preset.company_id ?? ""} disabled={!canEdit}><option value="">—</option>{companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></label>
          <label><Label>{L("Contact", "Contacto")}</Label><Select name="contact_id" defaultValue={row?.contact_id ?? preset.contact_id ?? ""} disabled={!canEdit}><option value="">—</option>{contacts.map((c) => <option key={c.id} value={c.id}>{c.full_name}</option>)}</Select></label>
        </div>
        <label className="block"><Label hint={L("optional", "opcional")}>{L("Notes", "Notas")}</Label><Textarea name="notes" rows={3} defaultValue={row?.notes ?? ""} placeholder={L("Size, style, what they asked for…", "Medidas, estilo, qué pidió el cliente…")} disabled={!canEdit} /></label>
        {err && <p className="text-sm text-red-600">{err}</p>}
        {row && (row.company_id || row.contact_id) && (
          <p className="text-xs text-muted">
            {row.company_id && <Link className="text-brand-700 hover:underline" href={`/companies/${row.company_id}`}>{L("Open company", "Ver empresa")}</Link>}
            {row.company_id && row.contact_id && " · "}
            {row.contact_id && <Link className="text-brand-700 hover:underline" href={`/contacts/${row.contact_id}`}>{L("Open contact", "Ver contacto")}</Link>}
          </p>
        )}
        {canEdit && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            {row ? <Button type="button" variant="danger" size="sm" disabled={pending} onClick={() => start(async () => { const r = await archiveService(row.id); if (r?.error) setErr(r.error); else onSaved(); })}>{L("Delete", "Eliminar")}</Button> : <span />}
            <div className="flex gap-2">
              <Button type="button" variant="secondary" onClick={onClose}>{L("Cancel", "Cancelar")}</Button>
              <Button disabled={pending}>{L("Save", "Guardar")}</Button>
            </div>
          </div>
        )}
      </form>
    </Modal>
  );
}
