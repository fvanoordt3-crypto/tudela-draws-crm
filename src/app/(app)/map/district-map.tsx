"use client";

import "leaflet/dist/leaflet.css";
import { useEffect, useRef } from "react";
import type * as Leaflet from "leaflet";
import Link from "@/components/link";

export type DistrictPoint = { name: string; at: [number, number]; total: number; clients: number; people: { id: string; name: string }[] };
export type Abroad = { country: string; people: { id: string; name: string; place: string }[] };

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Lima by district: one circle per district, bigger with more customers, darker with more clients. */
export function DistrictMap({ points, abroad, otherPeru }: { points: DistrictPoint[]; abroad: Abroad[]; otherPeru: { place: string; total: number }[] }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let m: Leaflet.Map | null = null;
    let off = false;
    (async () => {
      const leaflet = await import("leaflet");
      const Lf = (leaflet.default ?? leaflet) as typeof Leaflet;
      if (off || !box.current) return;
      m = Lf.map(box.current, { scrollWheelZoom: false, minZoom: 9, maxZoom: 16 }).setView([-12.16, -76.97], 11);
      Lf.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      }).addTo(m);
      const max = Math.max(1, ...points.map((p) => p.total));
      for (const p of points) {
        const share = p.total ? p.clients / p.total : 0;
        Lf.circleMarker(p.at, {
          radius: 7 + 22 * Math.sqrt(p.total / max), color: "#ffffff", weight: 1.5,
          fillColor: share >= 0.5 ? "#0b717a" : "#5fb3b9", fillOpacity: 0.8,
        })
          .bindTooltip(`<b>${esc(p.name)}</b><br/>${p.total} contactos · ${p.clients} clientes`, { direction: "top" })
          .bindPopup(`<b>${esc(p.name)}</b> · ${p.total}<br/>${p.people.slice(0, 12).map((x) => `<a href="/contacts/${x.id}">${esc(x.name)}</a>`).join("<br/>")}${p.people.length > 12 ? `<br/>… y ${p.people.length - 12} más` : ""}`)
          .addTo(m);
      }
    })();
    return () => { off = true; m?.remove(); };
  }, [points]);

  const top = [...points].sort((a, b) => b.total - a.total);
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_280px]">
      <div ref={box} className="h-[440px] w-full overflow-hidden rounded-xl border border-line" />
      <div className="space-y-4 text-sm">
        <div>
          <p className="mb-1 font-medium">Por distrito</p>
          <ul className="max-h-48 space-y-0.5 overflow-y-auto">
            {top.map((p) => (
              <li key={p.name} className="flex justify-between gap-2"><span className="truncate">{p.name}</span><span className="tabular-nums text-muted">{p.total}</span></li>
            ))}
          </ul>
        </div>
        {otherPeru.length > 0 && (
          <div>
            <p className="mb-1 font-medium">Resto del Perú</p>
            <ul className="space-y-0.5">
              {otherPeru.map((p) => (
                <li key={p.place} className="flex justify-between gap-2"><span className="truncate">{p.place}</span><span className="tabular-nums text-muted">{p.total}</span></li>
              ))}
            </ul>
          </div>
        )}
        <div>
          <p className="mb-1 font-medium">Fuera del Perú</p>
          {abroad.length === 0 ? <p className="text-muted">Aún no hay ventas fuera del Perú.</p> : (
            <ul className="space-y-1">
              {abroad.map((a) => (
                <li key={a.country}>
                  <span className="font-medium">{a.country}</span> <span className="text-muted">({a.people.length})</span>
                  <div className="text-xs">{a.people.map((p, i) => <span key={p.id}>{i > 0 && ", "}<Link href={`/contacts/${p.id}`} className="hover:underline">{p.name}</Link>{p.place ? ` · ${p.place}` : ""}</span>)}</div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
