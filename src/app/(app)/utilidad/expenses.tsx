"use client";

import { useState, useTransition } from "react";
import { Plus, Trash2 } from "lucide-react";
import { addExpense, deleteExpense } from "@/app/actions/expenses";
import { soles } from "@/lib/services";

export const EXPENSE_KIND: Record<string, string> = { purchase: "Compra de stock", shipping: "Envío", ads: "Publicidad", event: "Feria / evento", services: "Servicios", other: "Otro" };
export type Expense = { id: string; spent_on: string; kind: string; status: string; description: string; amount: number; tax: number };

/** Expenses of the month: shipping, ads, fairs... Stock purchases are listed but not subtracted (each sale already carries its cost). */
export function Expenses({ rows, canEdit }: { rows: Expense[]; canEdit: boolean }) {
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();
  return (
    <section className="rounded-2xl border border-line bg-white p-4">
      <div className="mb-1 flex items-center justify-between">
        <h2 className="text-sm font-semibold">Gastos</h2>
        {canEdit && <button onClick={() => setOpen(!open)} className="inline-flex items-center gap-1 text-xs font-medium text-brand-700"><Plus size={14} /> Registrar gasto</button>}
      </div>
      <p className="mb-2 text-xs text-muted">Envíos, publicidad, ferias y otros. Las compras de stock se listan aparte: el costo de cada producto ya se descuenta en cada venta.</p>
      {open && (
        <form action={(fd) => start(async () => { setErr(""); const r = await addExpense(fd); if (r.error) setErr(r.error); else setOpen(false); })} className="mb-3 grid gap-2 sm:grid-cols-5">
          <input name="description" required placeholder="Qué se pagó (ej. Olva Courier)" className="rounded-md border border-line px-2 py-1.5 text-sm sm:col-span-2" />
          <input name="amount" required inputMode="decimal" placeholder="S/ monto" className="rounded-md border border-line px-2 py-1.5 text-sm" />
          <select name="kind" defaultValue="shipping" className="rounded-md border border-line px-2 py-1.5 text-sm">
            {Object.entries(EXPENSE_KIND).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <input type="date" name="spent_on" className="rounded-md border border-line px-2 py-1.5 text-sm" />
          <button disabled={pending} className="rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50 sm:col-span-5 sm:justify-self-start">Guardar</button>
          {err && <p className="text-xs text-red-600 sm:col-span-5">{err}</p>}
        </form>
      )}
      {rows.length ? (
        <ul className="divide-y divide-line text-sm">
          {rows.map((e) => (
            <li key={e.id} className="flex items-center gap-2 py-1.5">
              <span className="w-20 shrink-0 text-xs tabular text-muted">{e.spent_on}</span>
              <span className="min-w-0 flex-1 truncate">{e.description}{e.status !== "paid" && <span className="ml-1 text-xs text-amber-800">({e.status === "advance" ? "adelanto" : "pendiente"})</span>}</span>
              <span className="text-xs text-muted">{EXPENSE_KIND[e.kind] ?? e.kind}</span>
              <span className="tabular text-xs">{soles(Number(e.amount) + Number(e.tax))}</span>
              {canEdit && <button aria-label="Eliminar" onClick={() => start(async () => { await deleteExpense(e.id); })} className="text-stone-400 hover:text-red-600"><Trash2 size={14} /></button>}
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-stone-400">Aún no hay gastos registrados.</p>}
    </section>
  );
}
