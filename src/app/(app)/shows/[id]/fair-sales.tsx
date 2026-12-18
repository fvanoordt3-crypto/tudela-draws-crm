"use client";

import { useRef, useState, useTransition } from "react";
import Link from "@/components/link";
import { Button, Card, Input } from "@/components/ui";
import { addFairSale } from "@/app/actions/fair-sale";

export type FairSale = { id: string; purchased_on: string; items: string | null; total: number | null; contact_id: string | null; company_id: string | null; buyer: string | null };

const soles = (n: number | null) => (n == null ? "—" : `S/ ${n.toLocaleString("es-PE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);

/** Sales at this feria, each with who bought it, and a quick form to log one with the buyer's details. */
export function FairSales({ showId, sales, canEdit }: { showId: string; sales: FairSale[]; canEdit: boolean }) {
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();
  const form = useRef<HTMLFormElement>(null);
  const withBuyer = sales.filter((s) => s.contact_id || s.company_id).length;
  return (
    <Card title={`Ventas en la feria (${sales.length}) · ${withBuyer} con datos del comprador`}
      action={canEdit ? <Button size="sm" variant="secondary" onClick={() => setOpen(!open)}>{open ? "Cerrar" : "+ Registrar venta"}</Button> : undefined}>
      {open && (
        <form ref={form} className="mb-4 grid gap-2 sm:grid-cols-3" action={(f) => start(async () => {
          setErr("");
          const r = await addFairSale(showId, f);
          if ("error" in r && r.error) setErr(r.error); else { form.current?.reset(); setOpen(false); }
        })}>
          <Input name="name" required placeholder="Nombre del comprador" />
          <Input name="phone" inputMode="tel" placeholder="Celular" />
          <Input name="email" type="email" placeholder="Correo" />
          <Input name="instagram" placeholder="@instagram" />
          <Input name="dni" inputMode="numeric" placeholder="DNI (opcional)" />
          <Input name="payment" placeholder="Pago (Yape, Plin, POS…)" />
          <Input name="items" required placeholder="Qué compró (ej. 2 toallas felpa Golden Panic)" className="sm:col-span-2" />
          <Input name="total" inputMode="decimal" placeholder="S/ total" />
          {err && <p className="text-sm text-red-700 sm:col-span-3">{err}</p>}
          <div className="sm:col-span-3"><Button disabled={pending}>{pending ? "Guardando…" : "Guardar venta"}</Button></div>
          <p className="text-xs text-muted sm:col-span-3">El comprador queda como contacto (o se une al que ya existe por celular, correo, Instagram o DNI) y la venta cuenta para esta feria.</p>
        </form>
      )}
      {sales.length === 0 ? <p className="text-sm text-muted">Aún no hay ventas registradas en esta feria.</p> : (
        <ul className="divide-y divide-stone-100 text-sm">
          {sales.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-3 py-1.5">
              <span className="min-w-0 truncate">
                {s.contact_id ? <Link href={`/contacts/${s.contact_id}`} className="font-medium hover:underline">{s.buyer}</Link>
                  : s.company_id ? <Link href={`/companies/${s.company_id}`} className="font-medium hover:underline">{s.buyer}</Link>
                  : <span className="text-muted">Venta directa sin datos</span>}
                <span className="text-muted"> · {s.items}</span>
              </span>
              <span className="shrink-0 tabular-nums">{soles(s.total)}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
