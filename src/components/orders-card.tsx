"use client";

import { useEffect, useState, useTransition } from "react";
import { ChevronDown, ChevronRight, FileSpreadsheet, RotateCcw, ShoppingCart } from "lucide-react";
import { cancelOrder, confirmOrder } from "@/app/actions/orders";
import { comparePrice, itemHistory, UNIT_LABEL, type OrderLine, type OrderRow } from "@/lib/orders";
import { splitHold } from "@/lib/order-holds";
import { NewOrder, orderDraftKey } from "@/components/new-order";
import { closeDraft, readDraft } from "@/lib/drafts";
import { useBackClose } from "@/components/use-back-close";
import { Badge } from "@/components/ui";
import { HeldOrder, HoldForm } from "@/components/order-hold";

const money = (n: number) => `S/ ${n.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const qtyFmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 1 });

const money2 = (n: number) => `S/ ${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * One order's lines the way reps read them (joe, 14 Dec): item code, product, cases, the price and
 * whether it was the Regular or the Promotion price, and the line total. Imported invoices carry no
 * Regular/Promotion mark, so no tag shows for them.
 */
export function OrderLines({ lines, total, lang }: { lines: OrderLine[]; total: number | null; lang: "en" | "it" }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const unitL = (u: string | null) => (u ? (UNIT_LABEL[u]?.[lang] ?? u) : "");
  return (
    <div className="overflow-x-auto rounded-lg border border-line bg-white">
      <table className="w-full text-xs">
        <thead className="bg-stone-50 text-left text-muted"><tr>
          <th className="px-2 py-1.5">{L("Item", "Artículo")}</th><th className="px-2 py-1.5 text-right">{L("Qty", "Cant.")}</th>
          <th className="px-2 py-1.5 text-right">{L("Price", "Precio")}</th><th className="px-2 py-1.5 text-right">{L("Total", "Total")}</th>
        </tr></thead>
        <tbody className="divide-y divide-line">
          {lines.map((l, i) => (
            <tr key={i}>
              <td className="px-2 py-1.5"><span className="block">{l.description}</span>{(l.sku || l.pack) && <span className="text-muted">{[l.sku, l.pack].filter(Boolean).join(" · ")}</span>}</td>
              <td className="tabular whitespace-nowrap px-2 py-1.5 text-right font-medium">{qtyFmt(l.qty)} {unitL(l.unit)}</td>
              <td className="tabular whitespace-nowrap px-2 py-1.5 text-right">
                {l.unit_price != null ? `${money2(l.unit_price)}${l.price_unit === "lb" ? "/lb" : ""}` : <span className="text-muted">–</span>}
                {l.price_type && <span className={`ml-1 inline-block rounded px-1 text-[10px] font-semibold ${l.price_type === "promo" ? "bg-amber-100 text-amber-900" : "bg-stone-100 text-stone-600"}`}>{l.price_type === "promo" ? "Promo" : L("Regular", "Normal")}</span>}
              </td>
              <td className="tabular whitespace-nowrap px-2 py-1.5 text-right">{l.amount != null ? money2(l.amount) : ""}</td>
            </tr>
          ))}
        </tbody>
        {total != null && <tfoot><tr className="border-t border-line font-semibold"><td className="px-2 py-1.5" colSpan={3}>{L("Order total", "Total del pedido")}</td><td className="tabular px-2 py-1.5 text-right">{money2(total)}</td></tr></tfoot>}
      </table>
    </div>
  );
}

/** "Orders" on the account page: what they buy (last date per item) and every order/invoice, plus New order. */
export function OrdersCard({ companyId, account, orders, ready, canOrder, people, shipTo, lang, meId, manager, listPrices = {}, listLabel = null }: {
  companyId: string; account: string; orders: OrderRow[]; ready: boolean; canOrder: boolean;
  people: { id: string; name: string; email?: string | null }[]; shipTo: string; lang: "en" | "it"; meId: string; manager: boolean;
  /** today's list price per SKU (upper case) in this account's price column, with its unit */
  listPrices?: Record<string, { price: number | null; unit: string }>;
  /** the account's price column, e.g. "Distributor FOB" (null: no price list on file, nothing compared) */
  listLabel?: string | null;
}) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [tab, setTab] = useState<"items" | "orders">("items");
  const [composing, setComposing] = useState<false | "new" | "reorder">(false);
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [msg, setMsg] = useState("");
  // Unsent order kept across Back / reload; Back closes the form instead of leaving the account.
  const closeOrder = () => { closeDraft(orderDraftKey(companyId)); setComposing(false); };
  useEffect(() => { if (canOrder && readDraft(orderDraftKey(companyId))?.open) setComposing("new"); }, [canOrder, companyId]);
  useBackClose(!!composing, closeOrder);
  // From an "Order on hold" alert (?order=<id>): open that order in the Orders tab.
  useEffect(() => { const id = new URLSearchParams(window.location.search).get("order"); if (id && orders.some((o) => o.id === id)) { setTab("orders"); setOpen(id); } }, [orders]);
  const [pending, start] = useTransition();
  const fmt = (d: string | null) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString(lang === "it" ? "es-PE" : "en-US", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "");
  const unit = (u: string | null) => (u ? (UNIT_LABEL[u]?.[lang] ?? u) : "");
  if (!ready) return <p className="text-sm text-muted">{L("Order history switches on once the database update (crm-import/20-orders.sql) is run.", "El historial de pedidos se activa después de actualizar la base de datos (orders).")}</p>;

  const items = itemHistory(orders);
  const last = orders.find((o) => o.kind !== "year_total" && o.status !== "cancelled" && o.status !== "draft");
  const shownItems = all ? items : items.slice(0, 12);
  const shownOrders = all ? orders : orders.slice(0, 10);
  const statusLabel: Record<string, string> = { draft: L("not sent", "no enviado"), sent: L("sent to CS", "enviado al equipo"), confirmed: L("confirmed", "confirmado"), invoiced: L("invoiced", "facturado"), cancelled: L("cancelled", "anulado"), held: L("on hold", "en espera") };
  const buyerOf = (o: OrderRow) => { const p = people.find((x) => x.id === o.contact_id); return p ? { name: p.name, email: p.email ?? null } : null; };
  const held = orders.filter((o) => o.status === "held" && o.hold);

  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        {canOrder && !composing && <button type="button" onClick={() => setComposing("new")} className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-700"><ShoppingCart size={14} /> {L("New order", "Nuevo pedido")}</button>}
      </div>
      {composing && <NewOrder companyId={companyId} account={account} people={people} shipTo={shipTo} lang={lang} repeat={last?.lines} autoRepeat={composing === "reorder"} onClose={closeOrder} />}

      {held.length > 0 && !composing && held.map((o) => (
        <div key={`h-${o.id}`} className="space-y-1">
          <p className="text-xs font-semibold">{[fmt(o.order_date), o.reference, o.po_number && `PO ${o.po_number}`].filter(Boolean).join(" · ")}</p>
          <HeldOrder o={o} account={account} buyer={buyerOf(o)} rep={o.created_by_name ?? ""} lang={lang} canAct={o.created_by === meId || manager} manager={manager} onMsg={setMsg} />
        </div>
      ))}
      {last && !composing && (
        <div className="space-y-1.5 rounded-xl border border-brand-100 bg-brand-50/50 p-2.5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <p className="font-semibold">{L("Last order", "Último pedido")}: {fmt(last.order_date)}</p>
            <span className="text-xs text-muted">{[last.reference, last.po_number && `PO ${last.po_number}`, last.created_by_name && L(`by ${last.created_by_name}`, `de ${last.created_by_name}`)].filter(Boolean).join(" · ")}</span>
            <div className="ml-auto flex items-center gap-3">
              {last.kind === "order" && last.source === "crm" && <a href={`/api/orders/${last.id}/xlsx`} className="inline-flex items-center gap-1 text-xs font-medium text-brand-700"><FileSpreadsheet size={13} /> Excel</a>}
              {canOrder && <button type="button" onClick={() => setComposing("reorder")} className="inline-flex items-center gap-1 rounded-lg border border-brand-600 bg-white px-2.5 py-1 text-xs font-medium text-brand-700 hover:bg-brand-50"><RotateCcw size={13} /> {L("Reorder", "Volver a pedir")}</button>}
            </div>
          </div>
          <OrderLines lines={last.lines} total={last.total} lang={lang} />
          {canOrder && <p className="text-[11px] text-muted">{L("Reorder starts a new order with these items and cases at today's catalog prices.", "Volver a pedir abre un nuevo pedido con estos artículos y cantidades a los precios de catálogo de hoy.")}</p>}
        </div>
      )}

      {orders.length === 0 ? <p className="text-muted">{L("No orders on file yet. Orders sent from here are kept, and a manager can load past sales (Team page → Orders).", "Ningún pedido registrado. Los pedidos enviados desde aquí quedan guardados, y un encargado puede subir las ventas pasadas (página Equipo → Pedidos).")}</p> : (
        <>
          <div className="flex gap-1.5">
            {(["items", "orders"] as const).map((k) => <button key={k} type="button" onClick={() => setTab(k)} className={`rounded-full border px-3 py-1 text-xs font-medium ${tab === k ? "border-brand-600 bg-brand-600 text-white" : "border-line bg-white"}`}>{k === "items" ? L(`Recently ordered (${items.length})`, `Pedidos recientes (${items.length})`) : L(`Orders (${orders.length})`, `Pedidos (${orders.length})`)}</button>)}
          </div>
          {tab === "items" ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted"><tr><th className="py-1 pr-2">{L("Product", "Producto")}</th><th className="py-1 pr-2">{L("Last ordered", "Último pedido")}</th><th className="py-1 pr-2 text-right">{L("Last qty", "Última cant.")}</th>{listLabel && <th className="py-1 pr-2 text-right" title={listLabel}>{L("List today", "Lista hoy")}</th>}<th className="py-1 text-right">{L("Year total", "Total del año")}</th></tr></thead>
                <tbody className="divide-y divide-line">
                  {shownItems.map((h) => (
                    <tr key={h.key}>
                      <td className="py-1.5 pr-2"><span className="block max-w-[18rem] truncate">{h.description}</span>{h.sku && <span className="text-xs text-muted">{h.sku}</span>}</td>
                      <td className="py-1.5 pr-2 text-xs">{h.lastDate ? fmt(h.lastDate) : <span className="text-muted">–</span>}{h.times > 1 && <span className="text-muted"> · {L(`${h.times} orders`, `${h.times} pedidos`)}</span>}</td>
                      <td className="tabular py-1.5 pr-2 text-right text-xs">{h.lastQty != null ? `${qtyFmt(h.lastQty)} ${unit(h.lastUnit)}` : ""}{h.lastPrice != null && <span className="block text-muted">{money(h.lastPrice)}</span>}</td>
                      {listLabel && <td className="tabular py-1.5 pr-2 text-right text-xs">{(() => {
                        const lp = h.sku ? listPrices[h.sku.trim().toUpperCase()] : undefined;
                        const c = lp ? comparePrice(h, lp.price, lp.unit) : null;
                        if (!c) return <span className="text-muted">–</span>;
                        const per = c.unit === "lb" ? "/lb" : L("/cs", "/und.");
                        return (<>
                          <span className="block">{money2(c.today)}{per}</span>
                          <span className={`block ${c.changePct > 0 ? "text-amber-700" : c.changePct < 0 ? "text-emerald-700" : "text-muted"}`} title={L(`Paid ${money2(c.paid)}${per} last time`, `Pagó ${money2(c.paid)}${per} la última vez`)}>
                            {L("paid", "pagado")} {money2(c.paid)} · {c.changePct > 0 ? "+" : ""}{c.changePct}%
                          </span>
                        </>);
                      })()}</td>}
                      <td className="tabular py-1.5 text-right text-xs">{h.yearLbs != null ? `${qtyFmt(h.yearLbs)} lb` : ""}{h.yearLabel && <span className="block text-muted">{h.yearLabel}</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {listLabel && <p className="mt-1 text-[11px] text-muted">{L(`List today = their price list (${listLabel}) in the catalog today, next to what they paid on the last invoice. Discounts and fees agreed with the client are not included.`, `Lista hoy = su lista de precios (${listLabel}) en el catálogo de hoy, junto a lo pagado en la última factura. Descuentos acordados con el cliente no están incluidos.`)}</p>}
            </div>
          ) : (
            <ul className="divide-y divide-line">
              {shownOrders.map((o) => (
                <li key={o.id} className="py-1.5">
                  <button type="button" onClick={() => setOpen(open === o.id ? null : o.id)} className="flex w-full items-center gap-2 text-left">
                    {open === o.id ? <ChevronDown size={14} className="shrink-0 text-stone-400" /> : <ChevronRight size={14} className="shrink-0 text-stone-400" />}
                    <span className="min-w-0 flex-1 truncate">{o.kind === "year_total" ? L(`${o.order_date.slice(0, 4)} full year`, `Año ${o.order_date.slice(0, 4)}`) : fmt(o.order_date)}{o.reference && o.kind !== "year_total" ? ` · ${o.reference}` : ""}{o.po_number ? ` · PO ${o.po_number}` : ""}{o.ship_to ? ` · ${o.ship_to}` : ""}</span>
                    <span className="shrink-0 text-xs text-muted">{L(`${o.lines.length} items`, `${o.lines.length} productos`)}{o.total != null ? ` · ${money(o.total)}` : ""}</span>
                    {o.kind === "order" && <Badge tone={o.status === "cancelled" ? "neutral" : o.status === "draft" || o.status === "held" ? "amber" : "green"}>{statusLabel[o.status] ?? o.status}</Badge>}
                  </button>
                  {open === o.id && (
                    <div className="ml-6 mt-1.5 space-y-1 text-xs">
                      <OrderLines lines={o.lines} total={o.kind === "year_total" ? null : o.total} lang={lang} />
                      <p className="text-muted">{[o.created_by_name && L(`By ${o.created_by_name}`, `De ${o.created_by_name}`), o.sent_to && L(`to ${o.sent_to.split(",").map((x) => x.trim()).join(", ")}`, `a ${o.sent_to.split(",").map((x) => x.trim()).join(", ")}`), o.delivery_date && L(`delivery ${fmt(o.delivery_date)}`, `entrega ${fmt(o.delivery_date)}`), o.source?.startsWith("import:") && L(`from ${o.source.slice(7)}`, `de ${o.source.slice(7)}`)].filter(Boolean).join(" · ")}</p>
                      {o.kind === "order" && o.source === "crm" && o.status !== "cancelled" && o.status !== "draft" && <DeskLine o={o} lang={lang} />}
                      {o.status === "held" && o.hold && !composing && <p className="font-medium text-amber-800">{L("On hold: see the box at the top of this card.", "En espera: ve el recuadro de arriba.")}</p>}
                      {o.status === "held" && (!o.hold || composing) && <HeldOrder o={o} account={account} buyer={buyerOf(o)} rep={o.created_by_name ?? ""} lang={lang} canAct={o.created_by === meId || manager} manager={manager} onMsg={setMsg} />}
                      {o.notes && <p className="whitespace-pre-line text-stone-600">{o.notes}</p>}
                      {o.kind === "order" && o.source === "crm" && <a href={`/api/orders/${o.id}/xlsx`} className="mr-3 font-medium text-brand-700 underline">{L("Excel sales order", "Pedido en Excel")}</a>}
                      {o.kind === "order" && o.source === "crm" && manager && (o.status === "sent" || o.status === "confirmed") && <HoldForm o={o} lang={lang} onDone={setMsg} />}
                      {o.kind === "order" && o.status === "sent" && (o.created_by === meId || manager) && (
                        <button type="button" disabled={pending} onClick={() => start(async () => { const r = await confirmOrder(o.id); setMsg(r.error ?? L("Marked confirmed by customer service.", "Marcado como confirmado por el equipo de pedidos.")); })} className="mr-3 font-medium text-emerald-700 underline">{L("Customer service confirmed", "Confirmado por el equipo de pedidos")}</button>
                      )}
                      {o.kind === "order" && o.status !== "cancelled" && (o.created_by === meId || manager) && (
                        <button type="button" disabled={pending} onClick={() => start(async () => { const r = await cancelOrder(o.id); setMsg(r.error ?? L("Marked cancelled. Tell customer service too.", "Marcado como anulado. Avisa también al equipo de pedidos.")); })} className="text-red-700 underline">{L("Mark cancelled", "Marcar como anulado")}</button>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          {(tab === "items" ? items.length > 12 : orders.length > 10) && <button type="button" onClick={() => setAll((x) => !x)} className="text-xs font-medium text-brand-700">{all ? L("Show fewer", "Mostrar menos") : L("Show all", "Mostrar todo")}</button>}
          {msg && <p className="text-xs text-muted">{msg}</p>}
        </>
      )}
    </div>
  );
}

/** What the order desk made of a CRM order (it checks every order a rep sends, then writes the result here). */
function DeskLine({ o, lang }: { o: OrderRow; lang: "en" | "it" }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  if (!o.desk_status) return <p className="text-muted">{L("Order desk: received, being checked (within the hour on weekdays).", "Pedidos: recibido, en revisión (dentro de una hora en días hábiles).")}</p>;
  if (o.desk_status === "ready") return <p className="text-emerald-700">{L("Order desk: all checks passed, ready for customer service to enter.", "Pedidos: todos los controles pasados, listo para procesar.")}</p>;
  const why = o.desk?.reasons ?? [];
  const askCustomer = o.desk_status === "held" && o.status === "held" && !!o.hold && splitHold(o.hold, { lines: o.lines, shipTo: o.ship_to }).ask.length > 0;
  return (
    <div className="text-amber-800">
      <p>{askCustomer ? L("Order desk: needs an answer from the customer (see the box at the top).", "Pedidos: se necesita una respuesta del cliente (ve el recuadro de arriba).") : L("Order desk: customer service checks this order by hand first.", "Pedidos: el equipo revisa primero este pedido.")}</p>
      {why.length > 0 && (
        <details className="mt-0.5 text-stone-600">
          <summary className="cursor-pointer">{L(`What the desk checked (${why.length})`, `Qué revisó el equipo de pedidos (${why.length})`)}</summary>
          <ul className="ml-4 list-disc">{why.map((r, i) => <li key={i}>{r}</li>)}</ul>
        </details>
      )}
    </div>
  );
}
