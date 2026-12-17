"use client";

import { useState, useTransition } from "react";
import Link from "@/components/link";
import { Pencil } from "lucide-react";
import { saveRestaurantProfile } from "@/app/actions/menu-leads";
import { Button, Input, Select } from "@/components/ui";
import { useT } from "@/components/i18n-provider";
import { formatPhone } from "@/lib/normalize";

export interface ProfileView {
  menu: string[];
  dishes: string[];
  locations: number | null;
  dishPrice: number | null;
  rating: number | null;
  phone: string | null;
  instagram: string | null;
  source: string | null;
  updated: string | null;
  buysThrough: { id: string; name: string } | null;
  tier: string | null;
  score: number | null;
  pitch: { product: string; because: string[] }[];
}

/** What's on their menu, chain size, dish price and which distributor supplies them. */
export function RestaurantProfile({ id, p, distributors, canEdit }: { id: string; p: ProfileView; distributors: { id: string; name: string }[]; canEdit: boolean }) {
  const { lang } = useT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const empty = !p.menu.length && !p.locations && !p.dishPrice && !p.buysThrough;

  if (editing) {
    return (
      <form className="space-y-2 text-sm" action={(f) => start(async () => {
        const r = await saveRestaurantProfile(id, f);
        if (r.error) setError(r.error); else { setError(""); setEditing(false); }
      })}>
        <label className="block">
          <span className="text-[11px] text-muted">{L("On their menu (comma separated)", "En el menú (separados por coma)")}</span>
          <Input name="menu" defaultValue={p.menu.join(", ")} placeholder="guanciale, carbonara, burrata" />
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className="text-[11px] text-muted">{L("Locations", "Locales")}</span>
            <Input name="locations" inputMode="numeric" defaultValue={p.locations ?? ""} />
          </label>
          <label className="block">
            <span className="text-[11px] text-muted">{L("Typical dish price ($)", "Ticket promedio (S/)")}</span>
            <Input name="dish_price" inputMode="decimal" defaultValue={p.dishPrice ?? ""} />
          </label>
        </div>
        <label className="block">
          <span className="text-[11px] text-muted">{L("Buys through (distributor)", "Compra a través de (distribuidor)")}</span>
          <Select name="wholesaler_id" defaultValue={p.buysThrough?.id ?? ""} className="w-full">
            <option value="">{L("Not known", "No se sabe")}</option>
            {distributors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </Select>
        </label>
        {error && <p className="text-xs text-red-700">{error}</p>}
        <div className="flex gap-2">
          <Button size="sm" disabled={pending}>{pending ? "…" : L("Save", "Guardar")}</Button>
          <Button size="sm" type="button" variant="ghost" onClick={() => setEditing(false)}>{L("Cancel", "Cancelar")}</Button>
        </div>
      </form>
    );
  }

  return (
    <div className="space-y-2 text-sm">
      {empty ? (
        <p className="text-muted">{L("Add what they buy through whom and what's on their menu, so the next Account Executive knows.", "Agrega a través de quién compran y qué ofrecen, así el próximo vendedor lo sabe.")}</p>
      ) : (
        <>
          {p.tier && (
            <p className="text-xs">
              <b className={p.tier === "a" ? "text-emerald-700" : p.tier === "b" ? "text-amber-700" : "text-stone-600"}>{L("Focus", "Foco")} {p.tier.toUpperCase()}</b>
              <span className="text-muted"> · {p.tier === "a" ? L("worth visiting first", "visitar primero") : p.tier === "b" ? L("next in line", "justo después") : L("when you're nearby", "si estás por la zona")}{p.score != null ? ` (${p.score}/100)` : ""}</span>
            </p>
          )}
          {p.pitch.length > 0 && (
            <div className="rounded-xl bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
              {p.pitch.slice(0, 3).map((x) => (
                <p key={x.product}>
                  <Link href={`/catalog?q=${encodeURIComponent(x.product)}`} className="font-semibold capitalize hover:underline">{x.product}</Link>
                  {" "}{L("— they serve", "— se necesitan")} {x.because.join(", ")}
                </p>
              ))}
            </div>
          )}
          {p.menu.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {p.menu.map((t) => (
                <Link key={t} href={`/companies?owner=all&has=${encodeURIComponent(t)}`} className="rounded-full bg-brand-50 px-2 py-0.5 text-xs text-brand-700 hover:bg-brand-100">{t}</Link>
              ))}
            </div>
          )}
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
            {p.buysThrough && <div className="col-span-2"><dt className="text-[11px] text-muted">{L("Buys through", "Compra a través de")}</dt><dd><Link href={`/companies/${p.buysThrough.id}`} className="font-medium hover:text-brand-700">{p.buysThrough.name}</Link></dd></div>}
            {p.locations != null && <div><dt className="text-[11px] text-muted">{L("Locations", "Locales")}</dt><dd className="tabular">{p.locations}</dd></div>}
            {p.dishPrice != null && <div><dt className="text-[11px] text-muted">{L("Typical dish price", "Ticket promedio")}</dt><dd className="tabular">${p.dishPrice}</dd></div>}
            {p.rating != null && <div><dt className="text-[11px] text-muted">{L("Rating", "Calificación")}</dt><dd className="tabular">{p.rating}★</dd></div>}
            {p.phone && <div><dt className="text-[11px] text-muted">{L("Phone", "Teléfono")}</dt><dd><a href={`tel:${p.phone}`} className="hover:text-brand-700">{formatPhone(p.phone)}</a></dd></div>}
            {p.instagram && <div><dt className="text-[11px] text-muted">Instagram</dt><dd><a href={`https://instagram.com/${p.instagram}`} target="_blank" rel="noopener noreferrer" className="hover:text-brand-700">@{p.instagram}</a></dd></div>}
          </dl>
          {p.dishes.length > 0 && <p className="text-xs text-stone-600">{p.dishes.slice(0, 5).join(" · ")}</p>}
          {p.source && <p className="text-[11px] text-muted">{L("Menu data", "Datos del menú")}: {p.source}{p.updated ? `, ${p.updated}` : ""}</p>}
        </>
      )}
      {canEdit && <button type="button" onClick={() => setEditing(true)} className="inline-flex items-center gap-1 text-xs font-medium text-brand-700"><Pencil size={12} /> {L("Edit", "Editar")}</button>}
    </div>
  );
}
