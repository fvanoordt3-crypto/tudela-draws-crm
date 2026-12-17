"use client";

import { useState, useTransition } from "react";
import { FolderSync, Store, Copy } from "lucide-react";
import { newSyncKey } from "@/app/actions/ventas";
import { Button, Input } from "@/components/ui";

/** Admins: make a sync key and see how to hook a PC folder or the web store. */
export function ConnectFolder() {
  const [key, setKey] = useState("");
  const [labelText, setLabelText] = useState("PC de María Pía");
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const copy = (t: string) => navigator.clipboard?.writeText(t);
  return (
    <section className="rounded-2xl border border-line bg-white p-4 text-sm">
      <h2 className="mb-1 flex items-center gap-1.5 text-sm font-semibold"><FolderSync size={16} />Conectar una carpeta o la tienda web</h2>
      <p className="text-xs text-muted">Para que las ventas entren solas: una carpeta en la computadora (Google Drive, OneDrive o Dropbox) donde guardan los Excel de ventas, o la tienda web enviando cada pedido.</p>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <label className="min-w-[12rem] flex-1"><span className="mb-1 block text-xs text-muted">Nombre de la conexión</span><Input value={labelText} onChange={(e) => setLabelText(e.target.value)} /></label>
        <Button disabled={pending} onClick={() => start(async () => { setErr(""); const r = await newSyncKey(labelText); if (r.error) setErr(r.error); else setKey(r.key ?? ""); })}>Crear clave</Button>
      </div>
      {err && <p className="mt-2 text-red-600">{err}</p>}
      {key && (
        <div className="mt-3 space-y-2 rounded-xl bg-amber-50 p-3 text-xs text-amber-950">
          <p className="font-medium">Copia la clave ahora: no se vuelve a mostrar.</p>
          <p className="flex items-center gap-2"><code className="break-all rounded bg-white px-1.5 py-0.5">{key}</code><button type="button" onClick={() => copy(key)} aria-label="Copiar"><Copy size={14} /></button></p>
        </div>
      )}
      <ol className="mt-3 list-decimal space-y-2 pl-5 text-xs text-stone-700">
        <li><b>Carpeta en la PC:</b> instalar Node.js, copiar la carpeta <code>scripts/folder-sync</code> del repositorio y ejecutar <code>node ventas-sync.mjs --url {origin || "https://<crm>"} --key &lt;clave&gt; --folder &quot;C:\Users\...\Drive\Ventas&quot; --watch</code>. Cada Excel o CSV nuevo o cambiado se sube solo (las instrucciones completas están en <code>scripts/folder-sync/README.md</code>).</li>
        <li className="flex items-start gap-1"><span><b><Store size={12} className="inline" /> Tienda web (Shopify):</b> Configuración › Notificaciones › Webhooks › Crear webhook › evento <i>Creación de pedido</i>, formato JSON, URL: <code className="break-all">{origin || "https://<crm>"}/api/sales-import?key=&lt;clave&gt;</code>. Con WooCommerce: Ajustes › Avanzado › Webhooks, tema <i>Pedido creado</i>, misma URL.</span></li>
        <li><b>WhatsApp Business:</b> los mensajes entrantes crean o encuentran al cliente (ver <code>docs/whatsapp-business.md</code>).</li>
      </ol>
    </section>
  );
}
