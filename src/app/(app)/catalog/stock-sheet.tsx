"use client";

import { useState, useTransition } from "react";
import { saveStockSheet } from "@/app/actions/stock-sheet";

export type SheetStatus = { url: string | null; matched: number; unknown: string[]; error: string | null; at: string | null };

/** "Stock from your sheet": the link, when it was read, and rows that didn't match a product. */
export function StockSheet({ status, admin }: { status: SheetStatus; admin: boolean }) {
  const [editing, setEditing] = useState(!status.url && admin);
  const [link, setLink] = useState(status.url ?? "");
  const [msg, setMsg] = useState("");
  const [pending, start] = useTransition();
  if (!status.url && !admin) return null;
  return (
    <div className={`rounded-xl px-3 py-2 text-xs ${status.error ? "bg-amber-50 text-amber-900" : "bg-brand-50 text-brand-700"}`}>
      {status.url && !editing && (
        <p>
          {status.error ? `No pude leer la hoja de inventario: ${status.error}` : `Stock leído de tu hoja de inventario a las ${status.at}: ${status.matched} productos.`}
          {status.unknown.length > 0 && ` Sin producto en el catálogo: ${status.unknown.slice(0, 6).join(", ")}${status.unknown.length > 6 ? "…" : ""}.`}
          {" "}<a href={status.url} target="_blank" rel="noreferrer" className="font-medium underline">Abrir hoja</a>
          {admin && <> · <button type="button" onClick={() => setEditing(true)} className="font-medium underline">Cambiar</button></>}
        </p>
      )}
      {editing && (
        <form className="flex flex-wrap items-center gap-2" action={() => start(async () => { const r = await saveStockSheet(link); if (r.error) setMsg(r.error); else { setMsg(""); setEditing(false); } })}>
          <span className="font-medium">Stock en vivo desde tu hoja de inventario:</span>
          <input value={link} onChange={(e) => setLink(e.target.value)} placeholder="Enlace de Google Sheets (compartido: cualquiera con el enlace puede ver)" className="min-w-0 flex-1 rounded-md border border-line bg-white px-2 py-1 text-stone-800" />
          <button disabled={pending} className="rounded-md bg-brand-600 px-2.5 py-1 font-medium text-white disabled:opacity-50">{pending ? "Guardando…" : "Conectar"}</button>
          {status.url && <button type="button" onClick={() => setEditing(false)} className="underline">Cancelar</button>}
          <span className="basis-full text-[11px] opacity-80">La hoja necesita una columna con el código o nombre del producto y otra con las unidades (Stock, Cantidad o Unidades). Se lee cada vez que abres el catálogo.</span>
          {msg && <span className="basis-full text-red-700">{msg}</span>}
        </form>
      )}
    </div>
  );
}
