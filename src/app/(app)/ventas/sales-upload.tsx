"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { FileSpreadsheet, Upload } from "lucide-react";
import { readSheet } from "@/lib/read-sheet";
import { salesFromSheet, type SaleField, type SaleRow } from "@/lib/sales-import";
import { importSalesFile, type ImportResult } from "@/app/actions/ventas";
import { Button } from "@/components/ui";
import { soles } from "@/lib/services";

const FIELD: Record<SaleField, string> = {
  date: "Fecha", ref: "N° de pedido", name: "Cliente", phone: "Celular", email: "Correo", instagram: "Instagram", city: "Ciudad / distrito",
  dept: "Departamento", items: "Productos", qty: "Cantidad", total: "Total", price: "Precio", channel: "Canal", seller: "Vendedor",
};

/** Drop a sales file: it is read in the browser, shown for a quick check, then saved. */
export function SalesUpload() {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<string>("");
  const [sales, setSales] = useState<SaleRow[]>([]);
  const [found, setFound] = useState<{ field: SaleField; header: string }[]>([]);
  const [missing, setMissing] = useState<SaleField[]>([]);
  const [err, setErr] = useState("");
  const [done, setDone] = useState<ImportResult | null>(null);
  const [drag, setDrag] = useState(false);
  const [pending, start] = useTransition();

  const read = async (f: File) => {
    setErr(""); setDone(null); setSales([]);
    try {
      const sheet = await readSheet(f);
      const r = salesFromSheet(sheet.headers, sheet.rows, f.name);
      setFile(f.name);
      setSales(r.sales);
      setMissing(r.missing);
      setFound((Object.entries(r.mapping) as [SaleField, number][]).map(([field, i]) => ({ field, header: sheet.headers[i] })));
      if (!r.sales.length) setErr("No encontré ventas en el archivo. Revisa que tenga una fila de títulos (Fecha, Cliente, Producto, Total…).");
    } catch {
      setErr("No se pudo leer el archivo. Sube un Excel (.xlsx) o CSV.");
    }
  };

  const total = sales.reduce((s, r) => s + (r.total ?? 0), 0);
  return (
    <section className="rounded-2xl border border-line bg-white p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold">Subir ventas desde un archivo</h2>
        <p className="text-xs text-muted">Exportación de la tienda web, registro de ventas de WhatsApp / Instagram, ventas de una feria…</p>
      </div>
      <div
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files?.[0]; if (f) read(f); }}
        onClick={() => input.current?.click()}
        className={`mt-2 flex cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed px-4 py-6 text-center text-sm ${drag ? "border-brand-500 bg-brand-50" : "border-line hover:bg-stone-50"}`}
      >
        <Upload size={20} className="text-stone-500" />
        <span>Arrastra aquí el Excel o CSV, o <span className="font-medium text-brand-700">elige un archivo</span></span>
        <span className="text-xs text-muted">Cada venta se une al cliente por celular, correo o Instagram. Si el cliente no existe, se crea. Subir el mismo archivo dos veces no duplica nada.</span>
        <input ref={input} type="file" accept=".xlsx,.csv,.txt" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) read(f); e.target.value = ""; }} />
      </div>
      {err && <p className="mt-2 text-sm text-red-600">{err}</p>}
      {sales.length > 0 && !done && (
        <div className="mt-3 space-y-2 text-sm">
          <p className="flex items-center gap-1.5 font-medium"><FileSpreadsheet size={16} />{file}: {sales.length} ventas · {soles(total)}</p>
          <p className="text-xs text-muted">Columnas reconocidas: {found.map((f) => `${FIELD[f.field]} ← “${f.header}”`).join(" · ")}</p>
          {missing.length > 0 && <p className="text-xs text-amber-800">No encontré: {missing.map((m) => FIELD[m]).join(", ")}. {missing.includes("date") ? "Las ventas sin fecha quedan con la fecha de hoy." : ""}</p>}
          <ul className="max-h-48 overflow-auto rounded-lg border border-line text-xs">
            {sales.slice(0, 8).map((s, i) => <li key={i} className="flex gap-2 border-b border-line px-2 py-1 last:border-0"><span className="w-20 shrink-0">{s.date ?? "hoy"}</span><span className="w-36 shrink-0 truncate">{s.name || s.phone || s.email || (s.instagram && `@${s.instagram}`) || "—"}</span><span className="truncate">{s.items}</span><span className="ml-auto shrink-0">{soles(s.total)}</span></li>)}
            {sales.length > 8 && <li className="px-2 py-1 text-muted">… y {sales.length - 8} más</li>}
          </ul>
          <div className="flex gap-2">
            <Button disabled={pending} onClick={() => start(async () => { const r = await importSalesFile(file, sales); if (r.error) setErr(r.error); else { setDone(r); router.refresh(); } })}>{pending ? "Guardando…" : `Guardar ${sales.length} ventas`}</Button>
            <Button variant="secondary" onClick={() => { setSales([]); setFile(""); }}>Cancelar</Button>
          </div>
        </div>
      )}
      {done && (
        <div className="mt-3 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900">
          <p className="font-medium">Listo: {done.saved} ventas nuevas guardadas.</p>
          <p className="text-xs">{done.matched} de clientes que ya estaban · {done.new_contacts} clientes nuevos · {done.duplicates} ya estaban cargadas{done.skipped ? ` · ${done.skipped} filas saltadas` : ""}.</p>
          {!!done.errors?.length && <ul className="mt-1 list-disc pl-5 text-xs text-amber-900">{done.errors.slice(0, 5).map((e) => <li key={e.row}>Fila {e.row}: {e.error}</li>)}</ul>}
        </div>
      )}
    </section>
  );
}
