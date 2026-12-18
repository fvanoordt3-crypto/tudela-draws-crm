"use client";

import { useState, useTransition } from "react";
import { Plus, Trash2 } from "lucide-react";
import { addPurchase, deletePurchase, setPurchaseStatus } from "@/app/actions/purchases";
import { STATUS_LABEL, type SaleStatus } from "@/lib/sales-import";
import { COURIER, ZONES, feeFor, zoneOf, type Zone } from "@/lib/delivery";

export type Purchase = {
  id: string; purchased_on: string; channel: string; items: string; total: number | null;
  status?: SaleStatus; origin?: string | null; cost?: number | null; payment_method?: string | null; promo_code?: string | null; delivery?: string | null;
  delivery_fee?: number | null; delivery_zone?: string | null;
};
const ORIGINS = ["Anuncio Instagram", "Instagram orgánico", "WhatsApp referidos", "WhatsApp orgánico", "Anuncio IG a WhatsApp", "Punto de venta", "Feria", "Tienda web", "Collab"];

const CH: Record<string, { en: string; it: string }> = {
  web: { en: "Website", it: "Web" },
  instagram: { en: "Instagram", it: "Instagram" },
  whatsapp: { en: "WhatsApp", it: "WhatsApp" },
  facebook: { en: "Facebook", it: "Facebook" },
  popup: { en: "Pop-up", it: "Feria / pop-up" },
  store: { en: "Store", it: "Tienda" },
  other: { en: "Other", it: "Otro" },
};

const soles = (n: number) => `S/ ${n.toLocaleString("es-PE", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

export function PurchasesCard({ contactId, purchases, lang, canEdit, district = null, zones = ZONES }: {
  contactId: string; purchases: Purchase[]; lang: "en" | "it"; canEdit: boolean;
  /** the contact's district, to pick the delivery zone by itself */ district?: string | null; zones?: Zone[];
}) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();
  // Delivery: the zone comes from the contact's district; the fee is a % of the total (src/lib/delivery.ts).
  const [zoneKey, setZoneKey] = useState(zoneOf(district, zones)?.key ?? (district ? COURIER.key : ""));
  const [total, setTotal] = useState("");
  const [fee, setFee] = useState<string | null>(null);
  const zone = zones.find((z) => z.key === zoneKey) ?? null;
  const autoFee = feeFor(Number(total.replace(",", ".")) || null, zone);
  const done = purchases.filter((p) => (p.status ?? "done") === "done");
  const spent = done.reduce((s, p) => s + Number(p.total ?? 0), 0);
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
          {L(`${done.length} purchase(s) · ${soles(spent)} total`, `${done.length} compra(s) · ${soles(spent)} en total`)}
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
          <input name="total" inputMode="decimal" placeholder={L("S/ products total", "S/ total productos")} value={total} onChange={(e) => setTotal(e.target.value)} className="rounded-md border border-line px-2 py-1.5 text-sm" />
          <select name="channel" defaultValue="instagram" className="rounded-md border border-line px-2 py-1.5 text-sm">
            {Object.entries(CH).map(([v, l]) => <option key={v} value={v}>{l[lang]}</option>)}
          </select>
          <input type="date" name="purchased_on" className="rounded-md border border-line px-2 py-1.5 text-sm" />
          <select name="status" defaultValue="done" className="rounded-md border border-line px-2 py-1.5 text-sm">
            {(Object.keys(STATUS_LABEL) as SaleStatus[]).map((v) => <option key={v} value={v}>{STATUS_LABEL[v]}</option>)}
          </select>
          <select name="origin" defaultValue="" className="rounded-md border border-line px-2 py-1.5 text-sm">
            <option value="">{L("Origin…", "Origen…")}</option>
            {ORIGINS.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
          <input name="cost" inputMode="decimal" placeholder={L("S/ cost", "S/ costo")} className="rounded-md border border-line px-2 py-1.5 text-sm" />
          <input name="payment_method" placeholder={L("Paid with (Yape, Plin…)", "Pago (Yape, Plin…)")} className="rounded-md border border-line px-2 py-1.5 text-sm" />
          <select name="delivery_zone" value={zoneKey} onChange={(e) => { setZoneKey(e.target.value); setFee(null); }} className="rounded-md border border-line px-2 py-1.5 text-sm" aria-label="Delivery">
            <option value="">{L("Pick-up / no delivery", "Recojo / sin delivery")}</option>
            {zones.map((z) => <option key={z.key} value={z.key}>{z.name} · {z.pct}%</option>)}
            <option value={COURIER.key}>{COURIER.name}</option>
          </select>
          <input name="delivery_fee" inputMode="decimal" placeholder={zoneKey === COURIER.key ? L("S/ courier cost", "S/ costo del courier") : L("S/ delivery", "S/ delivery")}
            value={fee ?? (autoFee != null ? String(autoFee) : "")} onChange={(e) => setFee(e.target.value)} className="rounded-md border border-line px-2 py-1.5 text-sm" />
          <button disabled={pending} className="rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50">{L("Save", "Guardar")}</button>
          {err && <p className="text-xs text-red-600 sm:col-span-4">{err}</p>}
        </form>
      )}
      {purchases.length ? (
        <ul className="divide-y divide-line">
          {purchases.map((p) => (
            <li key={p.id} className="flex items-center gap-2 py-2 text-sm">
              <span className="w-20 shrink-0 text-xs text-muted tabular">{p.purchased_on}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate">{p.items}</span>
                <span className="block truncate text-[11px] text-muted">{[p.origin || (CH[p.channel] ?? CH.other)[lang], p.payment_method, p.promo_code && `${L("code", "código")} ${p.promo_code}`, p.cost != null && `${L("cost", "costo")} ${soles(Number(p.cost))}`, p.delivery, p.delivery_fee != null && `delivery ${soles(Number(p.delivery_fee))}`].filter(Boolean).join(" · ")}</span>
              </span>
              {canEdit ? (
                <select value={p.status ?? "done"} disabled={pending} onChange={(e) => start(async () => { await setPurchaseStatus(p.id, contactId, e.target.value); })} className={`rounded-md border px-1 py-0.5 text-[11px] ${(p.status ?? "done") === "done" ? "border-line text-muted" : "border-amber-300 bg-amber-50 text-amber-900"}`}>
                  {(Object.keys(STATUS_LABEL) as SaleStatus[]).map((v) => <option key={v} value={v}>{STATUS_LABEL[v]}</option>)}
                </select>
              ) : <span className="text-xs text-muted">{STATUS_LABEL[p.status ?? "done"]}</span>}
              {p.total != null && <span className="tabular text-xs">{soles(Number(p.total))}</span>}
              {canEdit && <button type="button" aria-label={L("Delete", "Eliminar")} onClick={() => start(async () => { await deletePurchase(p.id, contactId); })} className="text-stone-400 hover:text-red-600"><Trash2 size={14} /></button>}
            </li>
          ))}
        </ul>
      ) : !open && <p className="text-sm text-muted">{L("No purchases logged yet.", "Aún no hay compras registradas.")}</p>}
    </div>
  );
}
