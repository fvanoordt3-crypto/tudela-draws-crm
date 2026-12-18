"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import forge from "node-forge";
import { createClient } from "@/lib/supabase/client";
import { cancelOrder, checkSummariesNow, confirmPayment, savePaySettings, saveSunatSettings, sendSummariesNow } from "@/app/actions/shop";
import { QrImage } from "@/components/shop/qr-image";

const soles = (n: number) => `S/ ${Number(n).toFixed(2)}`;
const STATUS: Record<string, [string, string]> = {
  pending_payment: ["Esperando pago", "bg-amber-100 text-amber-800"],
  voucher_sent: ["Subió comprobante", "bg-blue-100 text-blue-800"],
  paid: ["Pagado", "bg-green-100 text-green-800"],
  cancelled: ["Anulado", "bg-stone-100 text-stone-500"],
  pending: ["Por enviar a SUNAT", "bg-amber-100 text-amber-800"],
  sent: ["Enviada, esperando SUNAT", "bg-blue-100 text-blue-800"],
  accepted: ["Aceptada por SUNAT", "bg-green-100 text-green-800"],
  rejected: ["Rechazada", "bg-red-100 text-red-700"],
  error: ["Error", "bg-red-100 text-red-700"],
};
const Badge = ({ s }: { s: string }) => <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS[s]?.[1] ?? "bg-stone-100"}`}>{STATUS[s]?.[0] ?? s}</span>;
const SOURCE: Record<string, string> = { web: "Link", store: "Caja", whatsapp: "WhatsApp", instagram: "Instagram" };
const card = "rounded-2xl bg-white p-4 ring-1 ring-stone-200";
const input = "h-10 w-full rounded-lg border border-stone-300 px-3 text-sm";

export function ShopLink() {
  const url = typeof window !== "undefined" ? `${window.location.origin}/tienda` : "/tienda";
  const [copied, setCopied] = useState(false);
  return (
    <div className={`${card} flex flex-wrap items-center gap-4`}>
      <QrImage text={url} className="w-24" />
      <div className="min-w-0 flex-1">
        <p className="font-medium">Link de la tienda</p>
        <p className="truncate text-sm text-stone-500">{url}</p>
        <p className="text-xs text-stone-500">Ponlo en la bio de Instagram o envíalo por WhatsApp: el cliente elige, paga y deja su nombre y correo.</p>
      </div>
      <button onClick={() => { navigator.clipboard.writeText(url); setCopied(true); }} className="rounded-lg bg-brand-600 px-4 py-2 text-sm text-white">{copied ? "Copiado" : "Copiar link"}</button>
      <a href="/caja" className="rounded-lg bg-stone-900 px-4 py-2 text-sm text-white">Abrir Caja (iPad)</a>
    </div>
  );
}

type OrderRow = { id: string; token: string; number: number; status: string; source: string; customer_name: string; email: string | null; phone: string | null; district: string | null; delivery: string; total: number; payment_method: string | null; voucher_url: string | null; created_at: string; shop_order_lines: { name: string; variant: string | null; qty: number; amount: number }[] };

export function OrdersList({ orders, canConfirm }: { orders: OrderRow[]; canConfirm: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const [filter, setFilter] = useState<"open" | "all">("open");
  const list = orders.filter((o) => filter === "all" || o.status === "pending_payment" || o.status === "voucher_sent");
  const act = (fn: () => Promise<{ error?: string; note?: string | null; boleta?: string | null }>) => start(async () => {
    const r = await fn();
    setMsg(r.error ?? ([r.boleta ? `Boleta ${r.boleta} emitida.` : null, r.note].filter(Boolean).join(" ") || "Listo."));
    router.refresh();
  });
  return (
    <section className="space-y-3">
      <div className="flex items-center gap-2">
        <h2 className="text-lg font-semibold">Pedidos</h2>
        {(["open", "all"] as const).map((f) => <button key={f} onClick={() => setFilter(f)} className={`rounded-full px-3 py-1 text-sm ${filter === f ? "bg-brand-600 text-white" : "bg-white ring-1 ring-stone-200"}`}>{f === "open" ? "Por cobrar" : "Todos"}</button>)}
      </div>
      {msg && <p className="rounded-lg bg-brand-50 p-3 text-sm text-brand-700">{msg}</p>}
      {!list.length && <p className="text-sm text-stone-500">No hay pedidos {filter === "open" ? "por cobrar" : "todavía"}.</p>}
      {list.map((o) => (
        <div key={o.id} className={card}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">#{o.number}</span><Badge s={o.status} />
            <span className="text-sm text-stone-500">{SOURCE[o.source] ?? o.source} · {new Date(o.created_at).toLocaleString("es-PE", { timeZone: "America/Lima", dateStyle: "short", timeStyle: "short" })}</span>
            <span className="ml-auto text-lg font-semibold">{soles(o.total)}</span>
          </div>
          <p className="mt-1 text-sm">{o.customer_name} · {o.email}{o.phone ? ` · ${o.phone}` : ""}{o.delivery === "delivery" && o.district ? ` · Delivery a ${o.district}` : " · Recojo"}</p>
          <p className="text-sm text-stone-600">{o.shop_order_lines.map((l) => `${l.qty} ${l.name}${l.variant ? ` (${l.variant})` : ""}`).join(", ")} · {o.payment_method ?? "—"}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {o.voucher_url && <a href={o.voucher_url} target="_blank" rel="noreferrer" className="rounded-lg bg-stone-100 px-3 py-1.5 text-sm">Ver comprobante</a>}
            <a href={`/pedido/${o.token}`} target="_blank" rel="noreferrer" className="rounded-lg bg-stone-100 px-3 py-1.5 text-sm">{o.status === "paid" ? "Ver boleta" : "Link del cliente"}</a>
            {canConfirm && (o.status === "pending_payment" || o.status === "voucher_sent") && (
              <>
                <button disabled={pending} onClick={() => act(() => confirmPayment(o.id) as never)} className="rounded-lg bg-brand-600 px-3 py-1.5 text-sm text-white disabled:opacity-50">Confirmar pago</button>
                <button disabled={pending} onClick={() => act(() => cancelOrder(o.id))} className="rounded-lg bg-white px-3 py-1.5 text-sm ring-1 ring-stone-300">Anular</button>
              </>
            )}
          </div>
        </div>
      ))}
    </section>
  );
}

type BoletaRow = { id: string; env: string; serie: string; numero: number; issue_date: string; customer_name: string; total: number; status: string; sunat_message: string | null };
type SummaryRow = { id: string; env: string; file_name: string; ticket: string | null; status: string; sunat_message: string | null; created_at: string };

export function BoletasPanel({ boletas, summaries, env, admin }: { boletas: BoletaRow[]; summaries: SummaryRow[]; env: string; admin: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const run = (fn: () => Promise<unknown>) => start(async () => {
    const r = (await fn()) as { error?: string; sent?: number; results?: string[]; checked?: number };
    setMsg(r.error ?? (r.results?.join(" · ") || (r.sent === 0 ? "No hay boletas por enviar." : r.checked != null ? `Consultadas ${r.checked}.` : "Listo.")));
    router.refresh();
  });
  const waiting = boletas.filter((b) => b.env === env && b.status === "pending").length;
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-semibold">Boletas</h2>
        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${env === "prod" ? "bg-green-100 text-green-800" : "bg-amber-100 text-amber-800"}`}>{env === "prod" ? "SUNAT real" : "SUNAT modo prueba"}</span>
        {admin && <button disabled={pending} onClick={() => run(sendSummariesNow)} className="ml-auto rounded-lg bg-brand-600 px-3 py-1.5 text-sm text-white disabled:opacity-50">Enviar a SUNAT ({waiting})</button>}
        {admin && <button disabled={pending} onClick={() => run(checkSummariesNow)} className="rounded-lg bg-white px-3 py-1.5 text-sm ring-1 ring-stone-300 disabled:opacity-50">Consultar respuesta</button>}
      </div>
      <p className="text-xs text-stone-500">Las boletas van a SUNAT en el resumen diario: presiona Enviar a SUNAT al cerrar el día (o al día siguiente). Luego Consultar respuesta.</p>
      {msg && <p className="rounded-lg bg-brand-50 p-3 text-sm text-brand-700">{msg}</p>}
      <div className={`${card} overflow-x-auto p-0`}>
        <table className="w-full text-sm">
          <thead><tr className="border-b border-stone-200 text-left text-stone-500"><th className="p-2">Boleta</th><th>Fecha</th><th>Cliente</th><th className="text-right">Total</th><th className="p-2">Estado</th></tr></thead>
          <tbody>
            {boletas.map((b) => (
              <tr key={b.id} className="border-b border-stone-100">
                <td className="p-2 font-medium">{b.serie}-{b.numero}{b.env === "beta" && <span className="ml-1 text-xs text-amber-700">prueba</span>}</td>
                <td>{b.issue_date}</td><td>{b.customer_name}</td><td className="text-right">{soles(b.total)}</td>
                <td className="p-2"><Badge s={b.status} />{b.sunat_message && <span className="block text-xs text-stone-500">{b.sunat_message}</span>}</td>
              </tr>
            ))}
            {!boletas.length && <tr><td colSpan={5} className="p-3 text-stone-500">Todavía no hay boletas.</td></tr>}
          </tbody>
        </table>
      </div>
      {summaries.length > 0 && (
        <details className="text-sm"><summary className="cursor-pointer text-stone-600">Resúmenes enviados</summary>
          <ul className="mt-2 space-y-1">{summaries.map((s) => <li key={s.id}>{s.file_name} · <Badge s={s.status} /> {s.ticket ? `ticket ${s.ticket}` : ""} {s.sunat_message ?? ""}</li>)}</ul>
        </details>
      )}
    </section>
  );
}

export function PaySettings({ initial }: { initial: { bank: string; yapeNumber: string; yapeQr: string; plinQr: string } }) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const uploadQr = async (kind: "yape" | "plin", file?: File) => {
    if (!file) return;
    const db = createClient();
    const path = `qr-${kind}-${Date.now()}.${(file.name.split(".").pop() || "png").toLowerCase()}`;
    const { error } = await db.storage.from("shop").upload(path, file, { contentType: file.type });
    if (error) return setMsg(`No se pudo subir: ${error.message}`);
    setV((cur) => ({ ...cur, [kind === "yape" ? "yapeQr" : "plinQr"]: path }));
    setMsg("QR subido. Presiona Guardar.");
  };
  const save = () => start(async () => {
    const r = await savePaySettings({ pay_bank: v.bank, pay_yape_number: v.yapeNumber, pay_yape_qr: v.yapeQr, pay_plin_qr: v.plinQr });
    setMsg(r.error ?? "Guardado.");
    router.refresh();
  });
  return (
    <section className={`${card} space-y-3`}>
      <h2 className="text-lg font-semibold">Cómo cobrar</h2>
      <p className="text-sm text-stone-500">Lo que ve el cliente al pagar. El QR de Yape/Plin se descarga desde la app (Mi QR) y se sube aquí. Para tarjetas: un lector o Tap to Pay en iPhone (SumUp); al ver aprobado, confirma en la Caja.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm">Número Yape / Plin<input className={input} value={v.yapeNumber} onChange={(e) => setV({ ...v, yapeNumber: e.target.value })} placeholder="969 552 538" /></label>
        <div className="flex gap-4 text-sm">
          <label className="flex-1">QR Yape {v.yapeQr ? "✓" : ""}<input type="file" accept="image/*" className="block text-xs" onChange={(e) => uploadQr("yape", e.target.files?.[0])} /></label>
          <label className="flex-1">QR Plin {v.plinQr ? "✓" : ""}<input type="file" accept="image/*" className="block text-xs" onChange={(e) => uploadQr("plin", e.target.files?.[0])} /></label>
        </div>
        <label className="text-sm sm:col-span-2">Cuenta para transferencias<textarea className="w-full rounded-lg border border-stone-300 p-3 text-sm" rows={3} value={v.bank} onChange={(e) => setV({ ...v, bank: e.target.value })} placeholder={"BCP Soles 123-4567890-0-12\nCCI 002-123-004567890012-34\nTitular: ..."} /></label>
      </div>
      <div className="flex items-center gap-3"><button disabled={pending} onClick={save} className="rounded-lg bg-brand-600 px-4 py-2 text-sm text-white">Guardar</button>{msg && <span className="text-sm text-stone-600">{msg}</span>}</div>
    </section>
  );
}

type Saved = Record<string, { ruc: string; business_name: string; trade_name: string | null; address: string | null; ubigeo: string | null; district: string | null; serie: string; tax_mode: string; sol_user: string | null; has_password: boolean; has_cert: boolean }>;

/** The .p12 certificate is opened here in the browser with its password; only the PEM goes to the server. */
function p12ToPem(buf: ArrayBuffer, password: string) {
  const der = forge.util.createBuffer(new Uint8Array(buf) as unknown as string);
  const p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(der), password);
  const keyBag = p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag]?.[0]
    ?? p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag]?.[0];
  const certBag = p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag]?.[0];
  if (!keyBag?.key || !certBag?.cert) throw new Error("El archivo no tiene clave y certificado.");
  return { key_pem: forge.pki.privateKeyToPem(keyBag.key), cert_pem: forge.pki.certificateToPem(certBag.cert) };
}

export function SunatSettings({ env, saved }: { env: "beta" | "prod"; saved: Saved }) {
  const router = useRouter();
  const [which, setWhich] = useState<"beta" | "prod">(env);
  const cur = saved[which];
  const [f, setF] = useState<Record<string, string>>({});
  const [cert, setCert] = useState<{ key_pem: string; cert_pem: string } | null>(null);
  const [p12, setP12] = useState<File | null>(null);
  const [p12pass, setP12pass] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const val = (k: string, d = "") => f[`${which}.${k}`] ?? (cur as Record<string, unknown> | undefined)?.[k] as string ?? d;
  const set = (k: string, v: string) => setF({ ...f, [`${which}.${k}`]: v });
  const readCert = async () => {
    if (!p12) return;
    try { setCert(p12ToPem(await p12.arrayBuffer(), p12pass)); setMsg("Certificado leído. Presiona Guardar."); }
    catch (e) { setMsg(`No se pudo abrir el certificado: ${(e as Error).message}. Revisa la contraseña.`); }
  };
  const save = (activate?: "beta" | "prod") => start(async () => {
    const fields: Record<string, string> = {
      ruc: val("ruc"), business_name: val("business_name"), trade_name: val("trade_name", "Tudela Draws"), address: val("address"),
      ubigeo: val("ubigeo", "150122"), district: val("district", "MIRAFLORES"), serie: val("serie", "B001"), tax_mode: val("tax_mode", "gravado"),
      sol_user: val("sol_user"), sol_password: f[`${which}.sol_password`] ?? "", ...(cert ?? {}),
    };
    if (activate) fields.active_env = activate;
    const r = await saveSunatSettings(which, fields);
    setMsg(r?.error ?? (activate ? `Guardado. Ahora se usa ${activate === "prod" ? "SUNAT real" : "el modo prueba"}.` : "Guardado."));
    setCert(null);
    router.refresh();
  });
  return (
    <section className={`${card} space-y-3`}>
      <h2 className="text-lg font-semibold">Configuración SUNAT (boletas)</h2>
      <p className="text-sm text-stone-500">
        Para emitir boletas reales: 1) en SUNAT SOL pide el Certificado Digital Tributario (gratis) en Empresas › Comprobantes de pago,
        2) date de alta como emisor en SEE - Del Contribuyente, 3) crea un usuario SOL secundario para el envío, 4) llena esto en &quot;SUNAT real&quot; y actívalo.
        Mientras tanto todo funciona en modo prueba (MODDATOS) con un certificado de prueba.
      </p>
      <div className="flex gap-2">
        {(["beta", "prod"] as const).map((e) => <button key={e} onClick={() => setWhich(e)} className={`rounded-full px-3 py-1 text-sm ${which === e ? "bg-brand-600 text-white" : "bg-white ring-1 ring-stone-200"}`}>{e === "beta" ? "Modo prueba" : "SUNAT real"}{env === e ? " (activo)" : ""}</button>)}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm">RUC<input className={input} value={val("ruc")} onChange={(e) => set("ruc", e.target.value.replace(/\D/g, "").slice(0, 11))} /></label>
        <label className="text-sm">Razón social (como en SUNAT)<input className={input} value={val("business_name")} onChange={(e) => set("business_name", e.target.value)} /></label>
        <label className="text-sm">Nombre comercial<input className={input} value={val("trade_name", "Tudela Draws")} onChange={(e) => set("trade_name", e.target.value)} /></label>
        <label className="text-sm">Dirección fiscal<input className={input} value={val("address")} onChange={(e) => set("address", e.target.value)} /></label>
        <label className="text-sm">Distrito<input className={input} value={val("district", "MIRAFLORES")} onChange={(e) => set("district", e.target.value.toUpperCase())} /></label>
        <label className="text-sm">Ubigeo<input className={input} value={val("ubigeo", "150122")} onChange={(e) => set("ubigeo", e.target.value.replace(/\D/g, "").slice(0, 6))} /></label>
        <label className="text-sm">Serie<input className={input} value={val("serie", "B001")} onChange={(e) => set("serie", e.target.value.toUpperCase().slice(0, 4))} /></label>
        <label className="text-sm">IGV<select className={input} value={val("tax_mode", "gravado")} onChange={(e) => set("tax_mode", e.target.value)}><option value="gravado">Precios incluyen IGV 18% (gravado)</option><option value="exonerado">Sin IGV (exonerado)</option></select></label>
        {which === "prod" && <>
          <label className="text-sm">Usuario SOL secundario<input className={input} value={val("sol_user")} onChange={(e) => set("sol_user", e.target.value.toUpperCase())} /></label>
          <label className="text-sm">Clave SOL {cur?.has_password ? "(guardada)" : ""}<input type="password" className={input} value={f[`${which}.sol_password`] ?? ""} onChange={(e) => set("sol_password", e.target.value)} /></label>
        </>}
        <div className="text-sm sm:col-span-2">
          Certificado digital (.p12 / .pfx) {cur?.has_cert ? "✓ guardado" : "— falta"}
          <div className="mt-1 flex flex-wrap gap-2">
            <input type="file" accept=".p12,.pfx" onChange={(e) => setP12(e.target.files?.[0] ?? null)} className="text-xs" />
            <input type="password" placeholder="Contraseña del certificado" className={`${input} w-56`} value={p12pass} onChange={(e) => setP12pass(e.target.value)} />
            <button onClick={readCert} disabled={!p12} className="rounded-lg bg-stone-900 px-3 text-sm text-white disabled:opacity-40">Leer certificado</button>
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button disabled={pending} onClick={() => save()} className="rounded-lg bg-brand-600 px-4 py-2 text-sm text-white">Guardar</button>
        {env !== which && <button disabled={pending} onClick={() => save(which)} className="rounded-lg bg-white px-4 py-2 text-sm ring-1 ring-stone-300">Guardar y usar {which === "prod" ? "SUNAT real" : "modo prueba"}</button>}
        {msg && <span className="text-sm text-stone-600">{msg}</span>}
      </div>
    </section>
  );
}
