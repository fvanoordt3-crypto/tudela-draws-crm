"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Minus, Plus, ShoppingBag, ArrowLeft, Check, Loader2 } from "lucide-react";
import { createStoreOrder, createWebOrder, confirmPayment, type CheckoutInput } from "@/app/actions/shop";
import { QrImage } from "./qr-image";
import { feeFor, zoneOf, zonesWith } from "@/lib/delivery";

/**
 * One checkout, two places:
 * - "store": the iPad in the store or at a feria. Bruno taps the products, hands the iPad to the customer
 *   for their details, shows the Yape/Plin QR (or charges the card on the reader), then presses "Confirmar pago".
 * - "web": the public link (/tienda) a customer opens from Instagram or WhatsApp; they pay and upload the voucher.
 */
export type ShopProduct = { id: string; sku: string | null; name: string; category: string | null; price: number; pack: string | null; stock: number; image: string | null; sold_out_message: string | null };
export type PayInfo = { bank: string | null; yapeQr: string | null; plinQr: string | null; yapeNumber: string | null; deliveryPcts: string | null };
type Line = { product: ShopProduct; qty: number; variant: string };
type Method = "yape" | "plin" | "tarjeta" | "transferencia" | "efectivo";

const soles = (n: number) => `S/ ${n.toFixed(2)}`;
const SIZES = ["S", "M", "L", "XL"];
const needsSize = (p: ShopProduct) => /polo/i.test(`${p.category} ${p.name}`);
const METHODS: { key: Method; label: string; store: boolean; web: boolean }[] = [
  { key: "yape", label: "Yape", store: true, web: true },
  { key: "plin", label: "Plin", store: true, web: true },
  { key: "tarjeta", label: "Tarjeta", store: true, web: false },
  { key: "transferencia", label: "Transferencia", store: true, web: true },
  { key: "efectivo", label: "Efectivo", store: true, web: false },
];

export function CheckoutFlow({ mode, products, pay }: { mode: "store" | "web"; products: ShopProduct[]; pay: PayInfo }) {
  const router = useRouter();
  const [step, setStep] = useState<"pick" | "customer" | "pay" | "done">("pick");
  const [cart, setCart] = useState<Line[]>([]);
  const [cat, setCat] = useState<string>("Todo");
  const [c, setC] = useState({ name: "", email: "", doc_number: "", phone: "", district: "", address: "", delivery: "delivery" as "delivery" | "pickup" });
  const [method, setMethod] = useState<Method | null>(null);
  const [order, setOrder] = useState<{ id: string; token: string; total: number; number: number } | null>(null);
  const [done, setDone] = useState<{ token: string; boleta: string | null; note: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const cats = useMemo(() => ["Todo", ...Array.from(new Set(products.map((p) => p.category || "Otros")))], [products]);
  const shown = products.filter((p) => cat === "Todo" || (p.category || "Otros") === cat);
  const itemsTotal = cart.reduce((s, l) => s + l.qty * l.product.price, 0);
  const zone = mode === "web" && c.delivery === "delivery" ? zoneOf(c.district, zonesWith(pay.deliveryPcts)) : null;
  const fee = mode === "web" && c.delivery === "delivery" ? feeFor(itemsTotal, zone) ?? 0 : 0;
  const total = itemsTotal + fee;
  const inCart = (id: string) => cart.filter((l) => l.product.id === id).reduce((s, l) => s + l.qty, 0);

  const add = (p: ShopProduct) => {
    if (inCart(p.id) >= p.stock) return;
    setCart((cur) => {
      const variant = needsSize(p) ? "M" : "";
      const i = cur.findIndex((l) => l.product.id === p.id && l.variant === variant);
      if (i >= 0) return cur.map((l, j) => (j === i ? { ...l, qty: l.qty + 1 } : l));
      return [...cur, { product: p, qty: 1, variant }];
    });
  };
  const change = (i: number, d: number) => setCart((cur) => cur.flatMap((l, j) => {
    if (j !== i) return [l];
    const qty = l.qty + d;
    if (qty <= 0) return [];
    if (d > 0 && inCart(l.product.id) >= l.product.stock) return [l];
    return [{ ...l, qty }];
  }));
  const setVariant = (i: number, v: string) => setCart((cur) => cur.map((l, j) => (j === i ? { ...l, variant: v } : l)));

  const input = (): CheckoutInput => ({
    name: c.name, email: c.email, doc_type: c.doc_number ? "1" : "0", doc_number: c.doc_number, phone: c.phone,
    district: c.district, address: c.address, delivery: mode === "store" ? "pickup" : c.delivery, payment_method: method ?? undefined,
    lines: cart.map((l) => ({ product_id: l.product.id, qty: l.qty, variant: l.variant || undefined })),
  });

  const customerProblem = () => {
    if (c.name.trim().length < 2) return "Escribe tu nombre completo.";
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c.email.trim())) return "Escribe un correo válido: ahí llega tu boleta.";
    if (c.doc_number && !/^\d{8}$/.test(c.doc_number)) return "El DNI tiene 8 dígitos.";
    if (total > 700 && !c.doc_number) return "Para compras de más de S/ 700 la boleta necesita tu DNI.";
    if (mode === "web" && c.delivery === "delivery" && (!c.district.trim() || !c.address.trim())) return "Escribe tu distrito y dirección para el delivery.";
    return null;
  };

  const toPay = (m: Method) => {
    setMethod(m);
    setError(null);
    start(async () => {
      if (mode === "web") {
        const r = await createWebOrder({ ...input(), payment_method: m });
        if (!r?.token) return setError(r?.error ?? "No se pudo crear el pedido.");
        router.push(`/pedido/${r.token}`);
        return;
      }
      if (order) return setStep("pay");
      const r = await createStoreOrder({ ...input(), payment_method: m });
      if (!("token" in r) || !r.token) return setError(("error" in r && r.error) || "No se pudo crear el pedido.");
      setOrder({ id: r.id, token: r.token, total: r.total, number: r.number });
      setStep("pay");
    });
  };

  const confirm = () => start(async () => {
    if (!order) return;
    const r = (await confirmPayment(order.id, method ?? undefined)) as { error?: string; ok?: boolean; token?: string; boleta?: string | null; note?: string | null };
    if (!r.ok || !r.token) return setError(r.error ?? "No se pudo confirmar.");
    setDone({ token: r.token, boleta: r.boleta ?? null, note: r.note ?? null });
    setStep("done");
  });

  const reset = () => { setCart([]); setC({ name: "", email: "", doc_number: "", phone: "", district: "", address: "", delivery: "delivery" }); setMethod(null); setOrder(null); setDone(null); setError(null); setStep("pick"); };

  const big = "h-14 rounded-2xl px-6 text-lg font-semibold";
  const field = "h-14 w-full rounded-xl border border-stone-300 bg-white px-4 text-lg outline-none focus:border-brand-600";

  return (
    <div className="mx-auto max-w-5xl px-4 pb-40 pt-4">
      {error && <p className="mb-3 rounded-xl bg-red-50 px-4 py-3 text-red-700">{error}</p>}

      {step === "pick" && (
        <>
          <div className="mb-4 flex gap-2 overflow-x-auto">
            {cats.map((k) => (
              <button key={k} onClick={() => setCat(k)} className={`whitespace-nowrap rounded-full px-4 py-2 text-base ${cat === k ? "bg-brand-600 text-white" : "bg-white text-stone-700 ring-1 ring-stone-200"}`}>{k}</button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {shown.map((p) => {
              const out = p.stock - inCart(p.id) <= 0;
              return (
                <button key={p.id} onClick={() => add(p)} disabled={out} className={`relative overflow-hidden rounded-2xl bg-white text-left ring-1 ring-stone-200 transition active:scale-[0.98] ${out ? "opacity-50" : "hover:ring-brand-500"}`}>
                  {p.image?.startsWith("/") ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={p.image} alt="" className="aspect-square w-full object-cover" />
                  ) : (
                    <div className="flex aspect-square w-full items-center justify-center bg-brand-50 text-3xl font-bold text-brand-700">{p.name.split(" ").slice(1, 3).map((w) => w[0]).join("")}</div>
                  )}
                  <div className="p-3">
                    <p className="line-clamp-2 text-sm font-medium text-stone-900">{p.name}</p>
                    <p className="mt-1 text-base font-semibold text-brand-700">{soles(p.price)}</p>
                    <p className="text-xs text-stone-500">{out ? (p.sold_out_message || "Agotado") : `${p.stock - inCart(p.id)} disponibles`}</p>
                  </div>
                  {inCart(p.id) > 0 && <span className="absolute right-2 top-2 rounded-full bg-brand-600 px-2.5 py-1 text-sm font-bold text-white">{inCart(p.id)}</span>}
                </button>
              );
            })}
          </div>
        </>
      )}

      {step !== "pick" && step !== "done" && (
        <button onClick={() => setStep(step === "pay" ? "customer" : "pick")} className="mb-4 inline-flex items-center gap-1 text-stone-600"><ArrowLeft className="h-5 w-5" /> Atrás</button>
      )}

      {(step === "customer" || step === "pay") && (
        <div className="mb-6 rounded-2xl bg-white p-4 ring-1 ring-stone-200">
          {cart.map((l, i) => (
            <div key={i} className="flex items-center gap-3 border-b border-stone-100 py-2 last:border-0">
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{l.product.name}</p>
                {needsSize(l.product) && step === "customer" ? (
                  <div className="mt-1 flex gap-1">{SIZES.map((s) => <button key={s} onClick={() => setVariant(i, s)} className={`h-9 w-10 rounded-lg text-sm ${l.variant === s ? "bg-brand-600 text-white" : "bg-stone-100"}`}>{s}</button>)}</div>
                ) : l.variant ? <p className="text-sm text-stone-500">Talla {l.variant}</p> : null}
              </div>
              {step === "customer" && !order ? (
                <div className="flex items-center gap-2">
                  <button onClick={() => change(i, -1)} className="h-10 w-10 rounded-full bg-stone-100"><Minus className="mx-auto h-4 w-4" /></button>
                  <span className="w-6 text-center text-lg">{l.qty}</span>
                  <button onClick={() => change(i, 1)} className="h-10 w-10 rounded-full bg-stone-100"><Plus className="mx-auto h-4 w-4" /></button>
                </div>
              ) : <span className="text-stone-600">x{l.qty}</span>}
              <span className="w-24 text-right font-medium">{soles(l.qty * l.product.price)}</span>
            </div>
          ))}
          {fee > 0 && <div className="flex justify-between pt-2 text-stone-600"><span>Delivery ({zone?.name})</span><span>{soles(fee)}</span></div>}
          <div className="flex justify-between pt-3 text-xl font-bold"><span>Total</span><span>{soles(order?.total ?? total)}</span></div>
        </div>
      )}

      {step === "customer" && (
        <div className="space-y-3">
          <h2 className="text-xl font-semibold">{mode === "store" ? "Tus datos para la boleta" : "Tus datos"}</h2>
          <input className={field} placeholder="Nombre y apellido" value={c.name} onChange={(e) => setC({ ...c, name: e.target.value })} autoComplete="name" />
          <input className={field} placeholder="Correo (te llega la boleta)" type="email" inputMode="email" value={c.email} onChange={(e) => setC({ ...c, email: e.target.value })} autoComplete="email" />
          <div className="grid grid-cols-2 gap-3">
            <input className={field} placeholder={total > 700 ? "DNI (obligatorio)" : "DNI (opcional)"} inputMode="numeric" maxLength={8} value={c.doc_number} onChange={(e) => setC({ ...c, doc_number: e.target.value.replace(/\D/g, "") })} />
            <input className={field} placeholder="Celular" inputMode="tel" value={c.phone} onChange={(e) => setC({ ...c, phone: e.target.value })} autoComplete="tel" />
          </div>
          {mode === "web" && (
            <>
              <div className="flex gap-2">
                {(["delivery", "pickup"] as const).map((d) => (
                  <button key={d} onClick={() => setC({ ...c, delivery: d })} className={`flex-1 ${big} ${c.delivery === d ? "bg-brand-600 text-white" : "bg-white ring-1 ring-stone-200"}`}>{d === "delivery" ? "Delivery" : "Recojo en tienda"}</button>
                ))}
              </div>
              {c.delivery === "delivery" && (
                <>
                  <input className={field} placeholder="Distrito" value={c.district} onChange={(e) => setC({ ...c, district: e.target.value })} />
                  <input className={field} placeholder="Dirección" value={c.address} onChange={(e) => setC({ ...c, address: e.target.value })} autoComplete="street-address" />
                  {c.district && !zone && <p className="text-sm text-stone-600">Fuera de Lima el envío se cotiza aparte (Olva / Shalom); te escribimos por WhatsApp.</p>}
                </>
              )}
            </>
          )}
          <h2 className="pt-4 text-xl font-semibold">¿Cómo pagas?</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {METHODS.filter((m) => (mode === "store" ? m.store : m.web)).map((m) => (
              <button key={m.key} disabled={pending} onClick={() => { const p = customerProblem(); if (p) return setError(p); toPay(m.key); }} className={`${big} bg-white ring-1 ring-stone-200 hover:ring-brand-500 disabled:opacity-50`}>
                {pending && method === m.key ? <Loader2 className="mx-auto h-5 w-5 animate-spin" /> : m.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {step === "pay" && order && method && (
        <div className="space-y-4 text-center">
          <p className="text-lg text-stone-600">Pedido #{order.number}</p>
          <p className="text-5xl font-bold">{soles(order.total)}</p>
          {(method === "yape" || method === "plin") && (
            (method === "yape" ? pay.yapeQr : pay.plinQr)
              // eslint-disable-next-line @next/next/no-img-element
              ? <img src={(method === "yape" ? pay.yapeQr : pay.plinQr)!} alt={`QR de ${method}`} className="mx-auto w-72 max-w-full rounded-2xl bg-white p-3 ring-1 ring-stone-200" />
              : <p className="rounded-xl bg-amber-50 p-4 text-amber-800">Falta subir el QR de {method === "yape" ? "Yape" : "Plin"} en Pedidos › Cómo cobrar.{pay.yapeNumber ? ` Número: ${pay.yapeNumber}` : ""}</p>
          )}
          {(method === "yape" || method === "plin") && <p className="text-lg">Escanea el QR con {method === "yape" ? "Yape" : "Plin"} y paga <b>{soles(order.total)}</b>.</p>}
          {method === "tarjeta" && <p className="text-lg">Cobra <b>{soles(order.total)}</b> en el lector de tarjetas o con Tap to Pay, y cuando salga aprobado confirma aquí.</p>}
          {method === "transferencia" && <p className="whitespace-pre-line rounded-xl bg-white p-4 text-lg ring-1 ring-stone-200">{pay.bank || "Falta escribir la cuenta bancaria en Pedidos › Cómo cobrar."}</p>}
          {method === "efectivo" && <p className="text-lg">Recibe <b>{soles(order.total)}</b> en efectivo y confirma.</p>}
          <button onClick={confirm} disabled={pending} className={`${big} w-full bg-brand-600 text-white disabled:opacity-60`}>
            {pending ? <Loader2 className="mx-auto h-6 w-6 animate-spin" /> : "Confirmar pago recibido"}
          </button>
          <p className="text-sm text-stone-500">Solo Bruno o María Pía confirman, cuando ven el pago en su app.</p>
        </div>
      )}

      {step === "done" && done && (
        <div className="space-y-4 text-center">
          <Check className="mx-auto h-16 w-16 rounded-full bg-green-100 p-3 text-green-700" />
          <p className="text-3xl font-bold">¡Gracias por tu compra!</p>
          {done.boleta && <p className="text-lg">Boleta {done.boleta}</p>}
          <p className="text-stone-600">Escanea para ver tu boleta:</p>
          <QrImage text={`${typeof window !== "undefined" ? window.location.origin : ""}/pedido/${done.token}`} className="mx-auto w-56" />
          {done.note && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800">{done.note}</p>}
          <button onClick={reset} className={`${big} bg-brand-600 text-white`}>Nueva venta</button>
        </div>
      )}

      {step === "pick" && cart.length > 0 && (
        <div className="fixed inset-x-0 bottom-0 border-t border-stone-200 bg-white/95 p-4 backdrop-blur">
          <div className="mx-auto flex max-w-5xl items-center gap-4">
            <ShoppingBag className="h-6 w-6 text-brand-700" />
            <span className="text-lg">{cart.reduce((s, l) => s + l.qty, 0)} producto(s) · <b>{soles(itemsTotal)}</b></span>
            <button onClick={() => { setError(null); setStep("customer"); }} className={`ml-auto ${big} bg-brand-600 text-white`}>{mode === "store" ? "Cobrar" : "Continuar"}</button>
          </div>
        </div>
      )}
    </div>
  );
}
