"use client";

import { useState, useTransition } from "react";
import { Plus, Trash2 } from "lucide-react";
import { addPurchase, deletePurchase } from "@/app/actions/purchases";

export type Purchase = { id: string; purchased_on: string; channel: string; items: string; total: number | null };

const CH: Record<string, { en: string; it: string }> = {
  web: { en: "Website", it: "Web" },
  instagram: { en: "Instagram", it: "Instagram" },
  whatsapp: { en: "WhatsApp", it: "WhatsApp" },
  popup: { en: "Pop-up", it: "Feria / pop-up" },
  store: { en: "Store", it: "Tienda" },
  other: { en: "Other", it: "Otro" },
};

const soles = (n: number) => `S/ ${n.toLocaleString("es-PE", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

export function PurchasesCard({ contactId, purchases, lang, canEdit }: { contactId: string; purchases: Purchase[]; lang: "en" | "it"; canEdit: boolean }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();
  const spent = purchases.reduce((s, p) => s + (p.total ?? 0), 0);
  const last = purchases[0]?.purchased_on;
  const days = last ? Math.floor((Date.now() - new Date(last + "T12:00:00").getTime()) / 86400000) : null;

  return (
    <div className="rounded-xl border border-line bg-white p-4">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-sm font-semibold">{L("Purchases", "Compras")}</h2>
        {canEdit && <button type="button" onClick={() => setOpen((o) => !o)} className="inline-flex items-center gap-1 text-xs font-medium text-brand-700"><Plus size={14} /> {L("Log purchase", "Registrar compra")}</button>}
      </div>
      {purchases.length > 0 && (
        <p className="mb-2 text-xs text-muted">
          {L(`${purchases.length} purchase(s) · ${soles(spent)} total`, `${purchases.length} compra(s) · ${soles(spent)} en total`)}
          {days != null && (days > 120 ? L(` · last one ${days} days ago, time to reactivate`, ` · última hace ${days} días, toca reactivar`) : L(` · last one ${days} days ago`, ` · última hace ${days} días`))}
        </p>
      )}
      {open && (
        <form
          className="mb-3 grid gap-2 sm:grid-cols-4"
          action={(fd) => start(async () => { setErr(""); const r = await addPurchase(fd); if (r?.error) setErr(r.error); else setOpen(false); })}
        >
          <input type="hidden" name="contact_id" value={contactId} />
          <input name="items" required placeholder={L("What they bought (e.g. 2 felpa towels Golden Panic)", "Qué compró (ej. 2 toallas felpa Golden Panic)")} className="rounded-md border border-line px-2 py-1.5 text-sm sm:col-span-4" />
          <input name="total" inputMode="decimal" placeholder="S/ total" className="rounded-md border border-line px-2 py-1.5 text-sm" />
          <select name="channel" defaultValue="instagram" className="rounded-md border border-line px-2 py-1.5 text-sm">
            {Object.entries(CH).map(([v, l]) => <option key={v} value={v}>{l[lang]}</option>)}
          </select>
          <input type="date" name="purchased_on" className="rounded-md border border-line px-2 py-1.5 text-sm" />
          <button disabled={pending} className="rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50">{L("Save", "Guardar")}</button>
          {err && <p className="text-xs text-red-600 sm:col-span-4">{err}</p>}
        </form>
      )}
      {purchases.length ? (
        <ul className="divide-y divide-line">
          {purchases.map((p) => (
            <li key={p.id} className="flex items-center gap-2 py-2 text-sm">
              <span className="w-20 shrink-0 text-xs text-muted tabular">{p.purchased_on}</span>
              <span className="min-w-0 flex-1 truncate">{p.items}</span>
              <span className="text-xs text-muted">{(CH[p.channel] ?? CH.other)[lang]}</span>
              {p.total != null && <span className="tabular text-xs">{soles(Number(p.total))}</span>}
              {canEdit && <button type="button" aria-label={L("Delete", "Eliminar")} onClick={() => start(async () => { await deletePurchase(p.id, contactId); })} className="text-stone-400 hover:text-red-600"><Trash2 size={14} /></button>}
            </li>
          ))}
        </ul>
      ) : !open && <p className="text-sm text-muted">{L("No purchases logged yet.", "Aún no hay compras registradas.")}</p>}
    </div>
  );
}
