"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "@/components/link";
import { ExternalLink, Plus } from "lucide-react";
import { archiveCollab, saveCollab } from "@/app/actions/services";
import { COLLAB_STATUSES } from "@/lib/services";
import { Badge, Button, Input, Label, Select, Textarea } from "@/components/ui";
import { Modal } from "@/components/modal";
import { useT } from "@/components/i18n-provider";

export type CollabRow = {
  id: string; brand: string; status: string; collection: string | null; year: number | null; products: string | null; instagram: string | null;
  link: string | null; notes: string | null; company_id: string | null; company_name: string | null; projects: number;
};

export function CollabList({ rows, companies, canEdit }: { rows: CollabRow[]; companies: { id: string; name: string }[]; canEdit: boolean }) {
  const { lang } = useT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const router = useRouter();
  const [editing, setEditing] = useState<CollabRow | "new" | null>(null);
  const [filter, setFilter] = useState<string | null>(null);
  const shown = rows.filter((r) => !filter || r.status === filter);
  const rank = (s: string) => COLLAB_STATUSES.findIndex((x) => x.value === s);
  const chip = (on: boolean) => `rounded-full border px-3 py-1 text-sm ${on ? "border-brand-600 bg-brand-50 text-brand-700" : "border-line bg-white text-stone-600 hover:bg-stone-50"}`;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          <button type="button" className={chip(!filter)} onClick={() => setFilter(null)}>{L("All", "Todas")} ({rows.length})</button>
          {COLLAB_STATUSES.map((s) => {
            const n = rows.filter((r) => r.status === s.value).length;
            return n ? <button type="button" key={s.value} className={chip(filter === s.value)} onClick={() => setFilter(s.value)}>{s[lang]} ({n})</button> : null;
          })}
        </div>
        {canEdit && <Button onClick={() => setEditing("new")}><Plus size={16} />{L("Add brand", "Agregar marca")}</Button>}
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {[...shown].sort((a, b) => rank(a.status) - rank(b.status) || a.brand.localeCompare(b.brand)).map((r) => {
          const st = COLLAB_STATUSES.find((s) => s.value === r.status);
          const ig = r.instagram?.replace(/^@/, "");
          return (
            <article key={r.id} className="flex flex-col rounded-2xl border border-line bg-white p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold">{r.brand}</h2>
                  {(r.collection || r.year) && <p className="text-sm">{[r.collection && `“${r.collection}”`, r.year].filter(Boolean).join(" · ")}</p>}
                </div>
                {st && <Badge tone={st.tone}>{st[lang]}</Badge>}
              </div>
              {r.products && <p className="mt-1 text-sm text-stone-700">{r.products}</p>}
              {r.notes && <p className="mt-1 text-xs text-muted">{r.notes}</p>}
              <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 pt-3 text-xs">
                {ig && <a className="inline-flex items-center gap-1 text-brand-700 hover:underline" href={`https://instagram.com/${ig}`} target="_blank" rel="noopener noreferrer">@{ig}<ExternalLink size={12} /></a>}
                {r.link && <a className="inline-flex items-center gap-1 text-brand-700 hover:underline" href={r.link} target="_blank" rel="noopener noreferrer">{L("Link", "Enlace")}<ExternalLink size={12} /></a>}
                {r.company_id && <Link className="text-brand-700 hover:underline" href={`/companies/${r.company_id}`}>{L("Company page", "Ficha de empresa")}</Link>}
                {r.projects > 0 && <Link className="text-brand-700 hover:underline" href="/services">{L(`${r.projects} project(s)`, `${r.projects} proyecto(s)`)}</Link>}
                {canEdit && <button type="button" className="ml-auto font-medium text-stone-600 hover:text-ink" onClick={() => setEditing(r)}>{L("Edit", "Editar")}</button>}
              </div>
            </article>
          );
        })}
        {!shown.length && <p className="text-sm text-muted">{L("No brands yet.", "Todavía no hay marcas.")}</p>}
      </div>
      {editing && <CollabForm row={editing === "new" ? null : editing} companies={companies} lang={lang} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); router.refresh(); }} />}
    </div>
  );
}

function CollabForm({ row, companies, lang, onClose, onSaved }: { row: CollabRow | null; companies: { id: string; name: string }[]; lang: "it" | "en"; onClose: () => void; onSaved: () => void }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();
  return (
    <Modal onClose={onClose} className="sm:max-w-lg">
      <h2 className="mb-3 text-lg font-semibold">{row ? row.brand : L("New brand", "Nueva marca")}</h2>
      <form className="space-y-3" action={(fd) => start(async () => { setErr(""); const r = await saveCollab(fd); if (r?.error) setErr(r.error); else onSaved(); })}>
        {row && <input type="hidden" name="id" value={row.id} />}
        <div className="grid grid-cols-2 gap-2">
          <label><Label>{L("Brand", "Marca")}</Label><Input name="brand" required defaultValue={row?.brand ?? ""} placeholder="Billabong" /></label>
          <label><Label>{L("Status", "Estado")}</Label><Select name="status" defaultValue={row?.status ?? "prospect"}>{COLLAB_STATUSES.map((s) => <option key={s.value} value={s.value}>{s[lang]}</option>)}</Select></label>
          <label><Label hint={L("optional", "opcional")}>{L("Collection", "Colección")}</Label><Input name="collection" defaultValue={row?.collection ?? ""} placeholder="Chasing Moments" /></label>
          <label><Label hint={L("optional", "opcional")}>{L("Year", "Año")}</Label><Input name="year" inputMode="numeric" defaultValue={row?.year ?? ""} placeholder="2027" /></label>
          <label><Label hint={L("optional", "opcional")}>Instagram</Label><Input name="instagram" defaultValue={row?.instagram ?? ""} placeholder="@marca" /></label>
          <label><Label>{L("Company", "Empresa")}</Label><Select name="company_id" defaultValue={row?.company_id ?? ""}><option value="">—</option>{companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></label>
        </div>
        <label className="block"><Label hint={L("optional", "opcional")}>{L("Products", "Productos")}</Label><Input name="products" defaultValue={row?.products ?? ""} placeholder={L("Towels, tees, boards…", "Toallas, polos, tablas…")} /></label>
        <label className="block"><Label hint={L("optional", "opcional")}>{L("Link (post, press, lookbook)", "Enlace (post, nota de prensa, lookbook)")}</Label><Input name="link" type="url" defaultValue={row?.link ?? ""} placeholder="https://" /></label>
        <label className="block"><Label hint={L("optional", "opcional")}>{L("Notes", "Notas")}</Label><Textarea name="notes" rows={3} defaultValue={row?.notes ?? ""} /></label>
        {err && <p className="text-sm text-red-600">{err}</p>}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          {row ? <Button type="button" variant="danger" size="sm" disabled={pending} onClick={() => start(async () => { const r = await archiveCollab(row.id); if (r?.error) setErr(r.error); else onSaved(); })}>{L("Delete", "Eliminar")}</Button> : <span />}
          <div className="flex gap-2">
            <Button type="button" variant="secondary" onClick={onClose}>{L("Cancel", "Cancelar")}</Button>
            <Button disabled={pending}>{L("Save", "Guardar")}</Button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
