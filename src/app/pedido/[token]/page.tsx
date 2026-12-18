import type { Metadata } from "next";
import { anonDb } from "@/lib/booking.server";
import { loadShop } from "@/lib/shop.server";
import { qrText } from "@/lib/boleta";
import { QrImage } from "@/components/shop/qr-image";
import { VoucherUpload, PrintButton } from "./parts";

// The customer's page for one order (secret link): how to pay, upload the voucher, and later the boleta.
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Tu pedido · Tudela Draws", robots: { index: false, follow: false } };

type Line = { name: string; variant: string | null; qty: number; unit_price: number; amount: number };
type Order = { number: number; status: string; name: string; email: string | null; total: number; items_total: number; delivery_fee: number; delivery: string; district: string | null; payment_method: string | null; has_voucher: boolean; lines: Line[]; boleta: { serie: string; numero: number } | null };
type Boleta = { serie: string; numero: number; issue_date: string; env: string; customer_name: string; doc_type: string; doc_number: string | null; gravada: number; igv: number; total: number; hash: string | null; status: string; ruc: string; business_name: string; trade_name: string | null; address: string | null; tax_mode: string; lines: Line[]; delivery_fee: number };
const soles = (n: number) => `S/ ${Number(n).toFixed(2)}`;
const DOC: Record<string, string> = { "1": "DNI", "4": "C.E.", "7": "Pasaporte", "0": "Sin documento" };

export default async function PedidoPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const db = anonDb();
  const { data } = await db.rpc("shop_order", { p_token: token });
  const o = data as Order | null;
  if (!o) return <main className="mx-auto max-w-md px-4 py-16 text-center text-stone-600">No encontramos este pedido.</main>;

  if (o.boleta) {
    const { data: b0 } = await db.rpc("shop_boleta", { p_token: token });
    const b = b0 as Boleta | null;
    if (b) {
      const qr = qrText({ ruc: b.ruc, serie: b.serie, numero: b.numero, igv: Number(b.igv), total: Number(b.total), issue_date: b.issue_date, doc_type: b.doc_type, doc_number: b.doc_number, hash: b.hash });
      return (
        <main className="mx-auto max-w-xl bg-white px-6 py-8 text-sm text-stone-800 print:px-0">
          {b.env === "beta" && <p className="mb-4 rounded-lg bg-amber-100 p-2 text-center text-xs font-semibold text-amber-900">MODO PRUEBA SUNAT: este documento no tiene valor tributario.</p>}
          <div className="flex items-start justify-between gap-4">
            <div>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/brand/logo-black.png" alt="Tudela Draws" className="mb-2 h-10 w-auto" />
              <p className="font-semibold">{b.business_name}</p>
              {b.trade_name && <p>{b.trade_name}</p>}
              {b.address && <p className="text-stone-600">{b.address}</p>}
            </div>
            <div className="rounded-lg border-2 border-stone-800 px-4 py-2 text-center">
              <p className="font-semibold">RUC {b.ruc}</p>
              <p className="font-bold">BOLETA DE VENTA ELECTRÓNICA</p>
              <p className="font-semibold">{b.serie}-{String(b.numero).padStart(8, "0")}</p>
            </div>
          </div>
          <div className="mt-6 grid grid-cols-2 gap-2">
            <p><span className="text-stone-500">Fecha de emisión:</span> {b.issue_date.split("-").reverse().join("/")}</p>
            <p><span className="text-stone-500">Moneda:</span> Soles</p>
            <p className="col-span-2"><span className="text-stone-500">Cliente:</span> {b.customer_name}</p>
            <p className="col-span-2"><span className="text-stone-500">{DOC[b.doc_type] ?? "Documento"}:</span> {b.doc_number || "-"}</p>
          </div>
          <table className="mt-6 w-full">
            <thead><tr className="border-b border-stone-300 text-left"><th className="py-1">Cant.</th><th>Descripción</th><th className="text-right">P. unit.</th><th className="text-right">Importe</th></tr></thead>
            <tbody>
              {b.lines.map((l, i) => <tr key={i} className="border-b border-stone-100"><td className="py-1">{l.qty}</td><td>{l.name}{l.variant ? ` (${l.variant})` : ""}</td><td className="text-right">{soles(l.unit_price)}</td><td className="text-right">{soles(l.amount)}</td></tr>)}
              {Number(b.delivery_fee) > 0 && <tr className="border-b border-stone-100"><td className="py-1">1</td><td>Servicio de delivery</td><td className="text-right">{soles(b.delivery_fee)}</td><td className="text-right">{soles(b.delivery_fee)}</td></tr>}
            </tbody>
          </table>
          <div className="ml-auto mt-4 w-60 space-y-1">
            <p className="flex justify-between"><span>{b.tax_mode === "gravado" ? "Op. gravada" : "Op. exonerada"}</span><span>{soles(b.gravada)}</span></p>
            <p className="flex justify-between"><span>IGV 18%</span><span>{soles(b.igv)}</span></p>
            <p className="flex justify-between text-base font-bold"><span>Total</span><span>{soles(b.total)}</span></p>
          </div>
          <div className="mt-6 flex items-center gap-4">
            <QrImage text={qr} className="w-28" />
            <p className="text-xs text-stone-500">Representación impresa de la Boleta de Venta Electrónica. {b.hash ? `Código hash: ${b.hash}` : ""}<br />Consulte su validez en www.sunat.gob.pe</p>
          </div>
          <div className="mt-6 print:hidden"><PrintButton /></div>
        </main>
      );
    }
  }

  const { pay } = await loadShop(db);
  const method = o.payment_method;
  return (
    <main className="mx-auto max-w-md space-y-4 px-4 py-8">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/logo-black.png" alt="Tudela Draws" className="h-10 w-auto" />
      <h1 className="text-2xl font-semibold">Pedido #{o.number}</h1>
      <div className="rounded-2xl bg-white p-4 ring-1 ring-stone-200">
        {o.lines.map((l, i) => <p key={i} className="flex justify-between py-1"><span>{l.qty} × {l.name}{l.variant ? ` (${l.variant})` : ""}</span><span>{soles(l.amount)}</span></p>)}
        {Number(o.delivery_fee) > 0 && <p className="flex justify-between py-1 text-stone-600"><span>Delivery</span><span>{soles(o.delivery_fee)}</span></p>}
        <p className="flex justify-between pt-2 text-lg font-bold"><span>Total</span><span>{soles(o.total)}</span></p>
      </div>
      {o.status === "cancelled" && <p className="rounded-xl bg-stone-100 p-4">Este pedido fue anulado. Escríbenos si quieres retomarlo.</p>}
      {o.status === "paid" && <p className="rounded-xl bg-green-50 p-4 text-green-800">¡Pago recibido! Tu boleta llegará a {o.email}.</p>}
      {(o.status === "pending_payment" || o.status === "voucher_sent") && (
        <>
          {(method === "yape" || method === "plin") && ((method === "yape" ? pay.yapeQr : pay.plinQr)
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={(method === "yape" ? pay.yapeQr : pay.plinQr)!} alt="QR" className="mx-auto w-64 rounded-2xl bg-white p-3 ring-1 ring-stone-200" />
            : pay.yapeNumber ? <p className="text-center text-lg">{method === "yape" ? "Yape" : "Plin"} al <b>{pay.yapeNumber}</b></p> : null)}
          {(method === "yape" || method === "plin") && <p className="text-center">Paga <b>{soles(o.total)}</b> con {method === "yape" ? "Yape" : "Plin"} y sube la captura aquí abajo.</p>}
          {method === "transferencia" && <p className="whitespace-pre-line rounded-xl bg-white p-4 ring-1 ring-stone-200">{pay.bank || "Te enviamos la cuenta por WhatsApp."}</p>}
          {o.status === "voucher_sent"
            ? <p className="rounded-xl bg-brand-50 p-4 text-brand-700">Recibimos tu comprobante. Apenas confirmemos el pago te llega la boleta al correo.</p>
            : <VoucherUpload token={token} />}
        </>
      )}
    </main>
  );
}
