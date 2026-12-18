"use client";

import { useState, useTransition } from "react";
import { saveDeliveryPcts } from "@/app/actions/delivery";
import { COURIER, type Zone } from "@/lib/delivery";

const title = (d: string) => d.replace(/\b\w/g, (c) => c.toUpperCase());

/** Delivery % per zone from Miraflores. Admins can change the %; districts are set in src/lib/delivery.ts. */
export function DeliveryZones({ zones, admin, monthFees, monthCount }: { zones: Zone[]; admin: boolean; monthFees: number; monthCount: number }) {
  const [pcts, setPcts] = useState(zones.map((z) => String(z.pct)));
  const [msg, setMsg] = useState("");
  const [pending, start] = useTransition();
  const changed = pcts.some((p, i) => Number(p) !== zones[i].pct);
  return (
    <div className="space-y-3 text-sm">
      <p className="text-muted">Se envía desde Miraflores. El delivery es un % del total de productos según el distrito; provincias pagan el costo real del courier. Este mes: <b className="text-stone-800">S/ {monthFees.toLocaleString("es-PE")}</b> de delivery en {monthCount} pedidos.</p>
      <ul className="divide-y divide-stone-100">
        {zones.map((z, i) => (
          <li key={z.key} className="flex items-start gap-3 py-2">
            <span className="w-28 shrink-0 font-medium">{z.name}</span>
            <span className="min-w-0 flex-1 text-xs text-muted">{[...new Set(z.districts.filter((d) => d.length > 3).map(title))].join(", ")}</span>
            {admin ? (
              <span className="inline-flex shrink-0 items-center gap-1">
                <input value={pcts[i]} onChange={(e) => setPcts((p) => p.map((x, j) => (j === i ? e.target.value.replace(/[^\d.]/g, "") : x)))} inputMode="decimal" className="w-14 rounded-md border border-line px-2 py-1 text-right" aria-label={`% ${z.name}`} />%
              </span>
            ) : <span className="shrink-0 tabular-nums">{z.pct}%</span>}
          </li>
        ))}
        <li className="flex gap-3 py-2 text-muted"><span className="w-28 shrink-0 font-medium text-stone-800">Provincias</span><span className="flex-1 text-xs">{COURIER.name}</span></li>
      </ul>
      {admin && changed && (
        <button disabled={pending} onClick={() => start(async () => { const r = await saveDeliveryPcts(pcts.map(Number)); setMsg(r.error ?? "Guardado."); })}
          className="rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50">{pending ? "Guardando…" : "Guardar %"}</button>
      )}
      {msg && <p className="text-xs text-muted">{msg}</p>}
    </div>
  );
}
