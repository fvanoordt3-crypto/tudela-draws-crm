"use client";

import { AddressSearch } from "@/components/address-search";
import { addrFromHit } from "@/lib/place";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { MapPin, Pencil } from "lucide-react";
import { saveCompanyAddress } from "@/app/actions/company-address";
import { formatAddress } from "@/lib/address-offer";
import { STATES } from "@/lib/provinces";
import type { Addr } from "@/lib/orders";
import { Button, Input, Select } from "@/components/ui";

/** The account's address on the company page: a Maps link, with a pencil to change it (any rep; every change is in the audit log). */
export function AddressEditor({ companyId, name, address, lang, canEdit }: { companyId: string; name: string; address: Addr; lang: "en" | "it"; canEdit: boolean }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [a, setA] = useState<Addr>(address);
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();
  const text = formatAddress(address);
  const maps = text ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${name}, ${text}`)}` : null;

  const save = () => start(async () => {
    setErr("");
    const r = await saveCompanyAddress(companyId, a);
    if (r.error) { setErr(r.error === "Incomplete address." ? L("Add street, city and state (ZIP: 5 digits).", "Agrega calle, distrito y departamento.") : r.error); return; }
    setOpen(false); router.refresh();
  });

  if (!open) return (
    <span className="inline-flex items-center gap-1">
      {maps ? <a href={maps} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 hover:text-brand-700"><MapPin size={13} />{text}</a>
        : canEdit ? <span className="inline-flex items-center gap-1"><MapPin size={13} />{L("No address yet", "Sin dirección")}</span> : null}
      {canEdit && <button type="button" onClick={() => { setA(address); setOpen(true); }} aria-label={L("Edit address", "Editar dirección")} title={L("Edit address", "Editar dirección")} className="rounded p-1 text-muted hover:bg-stone-100 hover:text-brand-700"><Pencil size={12} /></button>}
    </span>
  );
  return (
    <span className="mt-1 block w-full max-w-md space-y-2 rounded-lg border border-line bg-white p-2.5 text-ink">
      <span className="grid grid-cols-6 gap-2">
        <AddressSearch value={a.street} onChange={(v) => setA((x) => ({ ...x, street: v }))} onPick={(h) => setA((x) => addrFromHit(x, h))} placeholder={L("Start typing the address…", "Empieza a escribir la dirección…")} lang={lang} className="col-span-6" />
        <Input value={a.city} onChange={(e) => setA({ ...a, city: e.target.value })} placeholder={L("City", "Ciudad")} className="col-span-3" />
        <Select value={a.state} onChange={(e) => setA({ ...a, state: e.target.value })} className="col-span-1 px-1.5" aria-label={L("State", "Estado")}>
          <option value="">—</option>{STATES.map((s) => <option key={s.code} value={s.code}>{s.code}</option>)}
        </Select>
        <Input value={a.zip} onChange={(e) => setA({ ...a, zip: e.target.value })} placeholder="ZIP" inputMode="numeric" className="col-span-2" />
      </span>
      {err && <span className="block text-xs text-red-700">{err}</span>}
      <span className="flex justify-end gap-2">
        <Button size="sm" variant="secondary" onClick={() => setOpen(false)} disabled={pending}>{L("Cancel", "Cancelar")}</Button>
        <Button size="sm" onClick={save} disabled={pending}>{pending ? L("Saving…", "Guardando…") : L("Save address", "Guardar dirección")}</Button>
      </span>
    </span>
  );
}
