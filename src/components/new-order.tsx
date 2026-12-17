"use client";

import { AddressSearch } from "@/components/address-search";
import { addrFromHit } from "@/lib/place";
import { DateInput } from "@/components/date-input";
import { useEffect, useMemo, useState, useTransition } from "react";
import { AlertTriangle, Eye, FileSpreadsheet, Minus, Plus, Search, Send, Tag, Trash2, X } from "lucide-react";
import { orderProducts, orderSheetPreview, orderStart, orderWarnings, sendOrder, type OrderProduct, type OrderStart } from "@/app/actions/orders";
import type { OrderWarning } from "@/lib/order-checks";
import { addressProblems, formatAddress, toAddr, lineLbs, orderEmail, PAYMENT_TERMS, validateOrder, type Addr, type DraftLine, type OrderLine } from "@/lib/orders";
import type { Promo } from "@/lib/promo";
import { PRICE_COLUMN_LABEL, type PriceColumn } from "@/lib/price-list";
import { Button, Input, Select, Textarea } from "@/components/ui";
import { AddressQuestion } from "@/components/address-offer";
import { offerReason } from "@/lib/address-offer";
import { clearDraft, readDraft, writeDraft } from "@/lib/drafts";
import { DEFAULT_RULES, FULFILLMENT_LABEL, moqWarnings, type Fulfillment } from "@/lib/moq";

/** Where an unsent sales order for this account is kept (lib/drafts.ts), so Back or a reload never loses it. */
export const orderDraftKey = (companyId: string) => `order:${companyId}`;
type OrderDraft = { lines: FormLine[]; contact: string; po: string; delivery: string; bill: Addr | null; shipSame: boolean; ship: Addr; terms: string; notes: string; fulfillment?: Fulfillment | null };

const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const money = (n: number) => `S/ ${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const num = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 1 });
const EMPTY: Addr = { street: "", city: "", state: "", zip: "" };
const usShort = (iso: string) => { const [, m, d] = iso.split("-"); return `${Number(m)}/${Number(d)}`; };
/** A line on the form: the draft line plus the two prices the rep can choose between. */
type FormLine = DraftLine & { regular: number | null; promo: Promo | null };
const lineFrom = (p: OrderProduct, qty = ""): FormLine => ({ product_id: p.id, sku: p.sku, description: p.name, pack: p.pack, qty, unit: "case", unit_price: p.price, price_type: "regular", price_unit: p.price_unit, case_lb: p.case_lb, per_pallet: p.per_pallet, bulk: p.bulk, regular: p.price, promo: p.promo });

const numOrNull = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const strOrNull = (v: unknown) => (typeof v === "string" ? v : null);
/**
 * A kept draft, checked piece by piece. A draft saved by an older version of the app (or a broken
 * one) never crashes the form: unknown pieces are dropped, missing ones get their empty value.
 */
export function cleanOrderDraft(v: unknown): OrderDraft | null {
  if (!v || typeof v !== "object") return null;
  const d = v as Record<string, unknown>;
  const lines: FormLine[] = (Array.isArray(d.lines) ? d.lines : []).flatMap((x): FormLine[] => {
    if (!x || typeof x !== "object") return [];
    const l = x as Record<string, unknown>;
    const description = strOrNull(l.description) ?? strOrNull(l.sku);
    if (!description) return [];
    const promo = l.promo && typeof l.promo === "object" && numOrNull((l.promo as Record<string, unknown>).price) != null ? (l.promo as Promo) : null;
    const up = l.unit_price;
    return [{
      product_id: strOrNull(l.product_id), sku: strOrNull(l.sku), description, pack: strOrNull(l.pack),
      qty: typeof l.qty === "number" || typeof l.qty === "string" ? String(l.qty) : "", unit: "case",
      unit_price: typeof up === "number" || typeof up === "string" ? up : null,
      price_type: l.price_type === "promo" && promo ? "promo" : "regular", price_unit: strOrNull(l.price_unit),
      case_lb: numOrNull(l.case_lb), per_pallet: numOrNull(l.per_pallet), bulk: l.bulk === true, regular: numOrNull(l.regular), promo,
    }];
  });
  const s = (k: string) => strOrNull(d[k]) ?? "";
  return { lines, contact: s("contact"), po: s("po"), delivery: s("delivery"), bill: d.bill ? toAddr(d.bill) : null, shipSame: d.shipSame !== false, ship: { ...toAddr(d.ship), name: toAddr(d.ship).name ?? "" }, terms: s("terms"), notes: s("notes"), fulfillment: d.fulfillment === "pickup" || d.fulfillment === "delivery" ? d.fulfillment : null };
}

/** "Store 12, 9 Oak Ave, Newark, NJ 07102" back into parts, for "use the last ship-to". */
function parseAddr(s: string): Addr {
  const parts = s.split(",").map((x) => x.trim()).filter(Boolean);
  const last = parts.pop() ?? "";
  const m = last.match(/^([A-Za-z]{2})\s+(\d{5}(?:-\d{4})?)$/);
  const city = parts.pop() ?? "";
  const street = parts.pop() ?? "";
  return { name: parts.join(", "), street, city, state: m ? m[1].toUpperCase() : "", zip: m ? m[2] : "" };
}

/**
 * The sales order a rep sends to customer service (Renee, 11 Dec; joe, 14 Dec): products at the
 * account's own prices, bill-to and ship-to addresses (the account's address is saved the first
 * time it is typed), customer PO, terms, delivery date, buyer and rep. Preview and print it like a
 * standard sales order, then send it; it is saved on the account's order history with an SO number.
 */
export function NewOrder({ companyId, lang, repeat, autoRepeat, onClose, dealId, contactId, onSent }: {
  companyId: string; lang: "en" | "it";
  /** kept for the account page; the form loads the account itself */
  account?: string; people?: { id: string; name: string }[]; shipTo?: string;
  /** lines of the last order, for "Start from their last order" */
  repeat?: OrderLine[];
  /** "Reorder" on the last order: start the form with its lines (today's catalog prices) */
  autoRepeat?: boolean;
  /** sent from a deal: the deal becomes Won */
  dealId?: string | null;
  /** the buyer to preselect */
  contactId?: string | null;
  onSent?: (dealWon: boolean) => void;
  onClose: () => void;
}) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [kept] = useState(() => cleanOrderDraft(readDraft<unknown>(orderDraftKey(companyId))?.data));
  const [info, setInfo] = useState<OrderStart | null>(null);
  const [cat, setCat] = useState<{ products: OrderProduct[]; column: PriceColumn; special: boolean; priceList: string | null } | null>(null);
  const [lines, setLines] = useState<FormLine[]>([]);
  const [find, setFind] = useState("");
  const [contact, setContact] = useState(contactId ?? "");
  const [po, setPo] = useState("");
  const [delivery, setDelivery] = useState("");
  const [bill, setBill] = useState<Addr>(EMPTY);
  const [shipSame, setShipSame] = useState(true);
  const [ship, setShip] = useState<Addr>({ ...EMPTY, name: "" });
  // "Save as this company's address?" answer for the bill-to typed on this order (joe, 14 Dec).
  const [addrChoice, setAddrChoice] = useState<{ for: string; save: boolean } | null>(null);
  const [addrNudge, setAddrNudge] = useState(false);
  const [terms, setTerms] = useState("");
  const [notes, setNotes] = useState("");
  // Delivered or customer pickup: starts from the account's price list (FOB = pickup), the rep can change it.
  const [fulfillment, setFulfillment] = useState<Fulfillment | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [result, setResult] = useState<{ ok: boolean; text: string; mailto?: string } | null>(null);
  const [preview, setPreview] = useState(false);
  // The order desk's checks (lead time, minimum, unusual quantity…): shown before sending, never blocking.
  const [warnings, setWarnings] = useState<OrderWarning[] | null>(null);
  const [checked, setChecked] = useState(false);
  const [pending, start] = useTransition();
  // Put back an unsent order for this account (the rep pressed Back, Close or the page reloaded).
  useEffect(() => {
    if (!kept) return;
    setLines(kept.lines); setContact((c) => kept.contact || c); setPo(kept.po); setDelivery(kept.delivery);
    if (kept.bill) setBill(kept.bill);
    setShipSame(kept.shipSame); setShip(kept.ship); setTerms(kept.terms); setNotes(kept.notes);
    if (kept.fulfillment) setFulfillment(kept.fulfillment);
  }, [kept]);
  useEffect(() => {
    const touched = !result?.ok && (lines.length > 0 || !!po.trim() || !!notes.trim() || !!delivery || !shipSame);
    writeDraft<OrderDraft>(orderDraftKey(companyId), touched ? { lines, contact, po, delivery, bill: info ? bill : kept?.bill ?? null, shipSame, ship, terms, notes, fulfillment } : null);
  }, [companyId, lines, contact, po, delivery, bill, shipSame, ship, terms, notes, fulfillment, info, kept, result]);

  // Any change to the order means the checks must run again.
  useEffect(() => { setWarnings(null); setChecked(false); }, [lines, po, delivery, contact, terms, bill, ship, shipSame]);
  useEffect(() => {
    orderStart(companyId).then((r) => {
      if (!r) return;
      r = { ...r, address: toAddr(r.address) };
      setInfo(r); if (!kept?.bill) setBill(r.address);
      setFulfillment((f) => f ?? r.fulfillment ?? "delivery");
      setContact((c) => c || (r.people.length === 1 ? r.people[0].id : ""));
    }).catch(() => {});
    orderProducts(companyId).then(setCat).catch(() => setCat({ products: [], column: "price", special: false, priceList: null }));
  }, [companyId]); // eslint-disable-line react-hooks/exhaustive-deps

  const account = info?.account ?? "";
  const people = info?.people ?? [];
  const buyer = people.find((p) => p.id === contact) ?? null;
  const billText = formatAddress(bill);
  const askAddr = !!info && addressProblems(bill, { en: "", it: "" }).length === 0 && !!offerReason(info.address.street ? info.address : null, bill);
  const choice = addrChoice && addrChoice.for === billText ? addrChoice : null;
  const saveAddr = askAddr && !!choice?.save;

  const hits = useMemo(() => {
    const words = fold(find).split(/\s+/).filter(Boolean);
    if (!cat || !words.length) return [];
    return cat.products.filter((p) => { const hay = fold([p.sku, p.name, p.brand, p.format, p.pack].filter(Boolean).join(" ")); return words.every((w) => hay.includes(w)); }).slice(0, 8);
  }, [find, cat]);

  const add = (p: OrderProduct) => {
    setLines((ls) => ls.some((l) => l.product_id === p.id) ? ls : [...ls, lineFrom(p)]);
    setFind("");
  };
  /** Their last order again, at today's catalog prices (Regular). Items no longer in the catalog are left out. */
  const sameAsLast = () => {
    if (!repeat?.length) return;
    const bySku = new Map((cat?.products ?? []).filter((p) => p.sku).map((p) => [p.sku!.toUpperCase(), p]));
    const byId = new Map((cat?.products ?? []).map((p) => [p.id, p]));
    const out: FormLine[] = [];
    let missing = 0;
    for (const l of repeat) {
      const p = (l.product_id && byId.get(l.product_id)) || (l.sku ? bySku.get(l.sku.toUpperCase()) : undefined);
      if (!p || out.some((x) => x.product_id === p.id)) { if (!p) missing++; continue; }
      const nl = lineFrom(p, l.unit === "case" && Number.isInteger(l.qty) ? String(l.qty) : "");
      // Promotion again only if it was a promotion last time and one is still running today.
      out.push(l.price_type === "promo" && p.promo ? { ...nl, price_type: "promo", unit_price: p.promo.price } : nl);
    }
    setLines(out);
    if (missing) setProblems([L(`${missing} item${missing > 1 ? "s" : ""} from the last order ${missing > 1 ? "are" : "is"} no longer in the catalog and ${missing > 1 ? "were" : "was"} left out.`, `${missing} artículo${missing > 1 ? "s" : ""} del último pedido ya no ${missing > 1 ? "están" : "está"} en el catálogo.`)]);
  };
  const [autoDone, setAutoDone] = useState(false);
  useEffect(() => {
    if (autoRepeat && !autoDone && cat && !lines.length) { setAutoDone(true); sameAsLast(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRepeat, autoDone, cat]);
  const set = (i: number, patch: Partial<FormLine>) => setLines((ls) => ls.map((l, k) => (k === i ? { ...l, ...patch } : l)));
  /** Regular or Promotion: the only price choice a rep has (Renee, 14 Dec 2026). */
  const setType = (i: number, t: "regular" | "promo") => setLines((ls) => ls.map((l, k) => (k === i ? { ...l, price_type: t, unit_price: t === "promo" && l.promo ? l.promo.price : l.regular } : l)));
  const step = (i: number, d: number) => setLines((ls) => ls.map((l, k) => (k === i ? { ...l, qty: String(Math.max(0, (parseInt(String(l.qty), 10) || 0) + d) || "") } : l)));
  const draft = { company_id: companyId, contact_id: contact || null, deal_id: dealId ?? null, po_number: po, delivery_date: delivery, bill_address: bill, ship_address: shipSame ? null : ship, payment_terms: terms, notes, fulfillment: fulfillment ?? "delivery", lines };
  const today = new Date().toLocaleDateString("en-CA");
  const maxDay = new Date(Date.now() + 180 * 86400000).toLocaleDateString("en-CA");
  const rules = info?.rules ?? DEFAULT_RULES;
  const check = validateOrder(draft, today, rules);
  // Under the minimum order: warnings only, the rep can still send (joe, 14 Dec 2026).
  const moqWarns = moqWarnings(lines.map((l) => ({ description: l.description, sku: l.sku, qty: Number(l.qty) || 0, bulk: !!l.bulk, per_pallet: l.per_pallet })), fulfillment ?? "delivery", rules);
  const live = lines.map((l) => {
    const q = Number(l.qty); const p = l.unit_price === "" || l.unit_price == null ? null : Number(l.unit_price);
    const lb = q > 0 ? lineLbs({ qty: q, unit: "case", case_lb: l.case_lb, per_pallet: l.per_pallet }) : null;
    const amount = q > 0 && p != null && Number.isFinite(p) ? (l.price_unit === "lb" ? (lb != null ? p * lb : null) : q * p) : null;
    return { q, p, lbs: lb, amount };
  });
  const total = live.reduce((a, x) => a + (x.amount ?? 0), 0);
  const estimated = lines.some((l, i) => l.price_unit === "lb" && live[i].amount != null);
  const cases = live.reduce((a, x) => a + (x.q > 0 ? x.q : 0), 0);
  const lbs = live.reduce((a, x) => a + (x.lbs ?? 0), 0);
  const mail = check.ok && info ? orderEmail(check.order, { account, customerCode: info.customerCode, priceList: cat?.priceList ?? null, contact: buyer?.name ?? null, contactEmail: buyer?.email ?? null, contactPhone: buyer?.phone ?? null, rep: info.me.name, repEmail: info.me.email, date: today, orderNo: null }) : null;

  /** The Excel file customer service will receive (before sending it has no SO number yet). */
  const [xlsBusy, setXlsBusy] = useState(false);
  const downloadExcel = async () => {
    setXlsBusy(true);
    try {
      const r = await orderSheetPreview(draft);
      if (!r.ok) { setProblems(r.problems.map((p) => p[lang])); return; }
      const bin = atob(r.base64); const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const url = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      const a = document.createElement("a"); a.href = url; a.download = r.name; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } finally { setXlsBusy(false); }
  };

  const send = () => start(async () => {
    setResult(null);
    if (!check.ok) { setProblems(check.problems.map((p) => p[lang])); return; }
    setProblems([]);
    if (askAddr && !choice) { setAddrNudge(true); setProblems([L("First answer: save this address on the account? (Bill to)", "Primero responde: ¿guardar esta dirección en el cliente? (Facturar a)")]); return; } // answer "Save as this company's address?" first
    const r = await sendOrder(draft, { saveAddress: saveAddr, checked: checked && !!warnings?.length });
    if (!r.ok && r.warnings) { setWarnings(r.warnings); setChecked(false); return; }
    if (!r.ok) { if (r.problems) setProblems(r.problems.map((p) => p[lang])); else setResult({ ok: false, text: r.error ?? L("Could not send.", "No se pudo enviar.") }); return; }
    const won = r.dealCreated ? L(" It is counted as a Won deal for you.", " Cuenta como negocio Ganado para ti.") : r.dealWon ? L(" The deal is now Won.", " El negocio ahora está Ganado.") : "";
    const saved = saveAddr ? L(" The address is saved on the account.", " La dirección quedó guardada en el cliente.") : "";
    onSent?.(r.dealWon);
    clearDraft(orderDraftKey(companyId));
    if (r.sent === "mailbox") { setResult({ ok: true, text: L(`Order ${r.orderNo} sent to customer service (${r.to}) from ${r.from}, with the Excel sales order attached. Your copy is in your Sent folder, and it is saved on this account.${saved}${won}`, `Pedido ${r.orderNo} enviado al equipo de pedidos (${r.to}) desde ${r.from}, con el pedido en Excel adjunto. Tu copia está en enviados, y quedó guardado en el cliente.${saved}${won}`) }); setLines([]); setPreview(false); return; }
    // No connected mailbox: download the Excel, then open the email app; the rep attaches the file.
    const a = document.createElement("a"); a.href = `/api/orders/${r.orderId}/xlsx`; a.download = ""; a.click();
    setTimeout(() => { window.location.href = r.mailto; }, 600);
    setResult({ ok: true, text: L(`Order ${r.orderNo} saved on this account. The Excel file is downloading and your email app opens addressed to ${r.to}: attach the Excel and press Send.${saved}${won}`, `Pedido ${r.orderNo} guardado en el cliente. El archivo Excel se está descargando y tu app de correo se abre para ${r.to}: adjunta el Excel y presiona Enviar.${saved}${won}`), mailto: r.mailto });
    setLines([]); setPreview(false);
  });

  const addrFields = (a: Addr, setA: (x: Addr) => void, withName: boolean) => (
    <div className="grid grid-cols-6 gap-2">
      {withName && <Input value={a.name ?? ""} onChange={(e) => setA({ ...a, name: e.target.value })} placeholder={L("Location name (e.g. Store 12, Warehouse)", "Nombre del local (ej. Tienda Miraflores, Almacén)")} className="col-span-6" />}
      <AddressSearch value={a.street} onChange={(v) => setA({ ...a, street: v })} onPick={(h) => setA(addrFromHit({ ...a }, h))} placeholder={L("Start typing the address…", "Empieza a escribir la dirección…")} lang={lang} className="col-span-6" />
      <Input value={a.city} onChange={(e) => setA({ ...a, city: e.target.value })} placeholder={L("City", "Ciudad")} autoComplete="address-level2" className="col-span-3" />
      <Input value={a.state} onChange={(e) => setA({ ...a, state: e.target.value.toUpperCase().slice(0, 2) })} placeholder={L("State", "Estado")} aria-label={L("State (2 letters)", "Departamento")} autoComplete="address-level1" className="col-span-1 px-2 uppercase" />
      <Input value={a.zip} onChange={(e) => setA({ ...a, zip: e.target.value.replace(/[^\d-]/g, "").slice(0, 10) })} placeholder="ZIP" inputMode="numeric" autoComplete="postal-code" className="col-span-2" />
    </div>
  );

  return (
    <div className="space-y-3 rounded-xl border border-brand-100 bg-brand-50 p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="pr-8 font-medium">{L("Sales order for customer service", "Pedido para el equipo de pedidos")}{account ? `: ${account}` : ""}{info?.customerCode ? <span className="font-normal text-muted"> ({info.customerCode})</span> : null}</p>
        {cat && <p className="text-xs text-muted">{L("Prices", "Precios")}: {PRICE_COLUMN_LABEL[cat.column][lang]}{cat.special ? L(" · this account has its own price sheet: customer service applies it", " · lista especial: la aplica el equipo de pedidos") : ""}</p>}
      </div>

      <div className="relative">
        <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
        <Input value={find} onChange={(e) => setFind(e.target.value)} placeholder={cat ? L("Add a product: name or item code…", "Agrega un producto: nombre o código…") : L("Loading the catalog…", "Cargando el catálogo…")} className="pl-9" disabled={!cat} />
        {hits.length > 0 && (
          <ul className="absolute z-20 mt-1 max-h-72 w-full overflow-auto rounded-lg border border-line bg-white shadow-lg">
            {hits.map((p) => (
              <li key={p.id}><button type="button" onClick={() => add(p)} className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-stone-50">
                <span className="min-w-0"><span className="block truncate">{p.name}</span><span className="text-xs text-muted">{[p.sku, p.pack, p.brand].filter(Boolean).join(" · ")}</span></span>
                <span className="tabular shrink-0 text-right text-xs">{p.price != null ? `${money(p.price)}/${p.price_unit === "lb" ? "lb" : "cs"}` : "–"}{p.promo && <span className="flex items-center justify-end gap-0.5 text-amber-700"><Tag size={10} />{money(p.promo.price)}</span>}</span>
              </button></li>
            ))}
          </ul>
        )}
      </div>
      {repeat?.length && !lines.length ? <button type="button" onClick={sameAsLast} disabled={!cat} className="text-xs font-medium text-brand-700 underline">{L("Start from their last order", "Empezar con su último pedido")}</button> : null}

      {lines.length > 0 && (
        <div className="rounded-lg border border-line bg-white">
          <ul className="divide-y divide-line">
            {lines.map((l, i) => {
              const { lbs: lw, amount } = live[i];
              const per = l.price_unit === "lb" ? "lb" : L("case", "und.");
              const priceBtn = (t: "regular" | "promo", label: string, v: number) => (
                <button type="button" onClick={() => setType(i, t)} aria-pressed={l.price_type === t}
                  className={`flex min-w-0 flex-1 flex-col items-start rounded-md border px-2 py-1 text-left leading-tight sm:flex-none ${l.price_type === t ? (t === "promo" ? "border-amber-500 bg-amber-50 text-amber-900 ring-1 ring-amber-500" : "border-brand-600 bg-brand-50 text-brand-800 ring-1 ring-brand-600") : "border-line bg-white text-stone-600 hover:bg-stone-50"}`}>
                  <span className="text-[10px] font-medium uppercase tracking-wide">{label}</span>
                  <span className="tabular whitespace-nowrap text-sm font-semibold">{money(v)}<span className="text-[10px] font-normal">/{per}</span></span>
                </button>
              );
              return (
                <li key={`${l.product_id ?? l.description}-${i}`} className="space-y-2 px-2.5 py-2">
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="leading-snug">{l.description}</p>
                      <p className="text-xs text-muted">{[l.sku, l.pack, lw != null ? `${num(lw)} lb` : null].filter(Boolean).join(" · ")}</p>
                    </div>
                    <button type="button" onClick={() => setLines((ls) => ls.filter((_, k) => k !== i))} aria-label={L("Remove", "Quitar")} className="-m-1 p-2 text-stone-400 hover:text-red-700"><Trash2 size={15} /></button>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex items-center rounded-lg border border-line bg-white" role="group" aria-label={L("Cases", "Unidades")}>
                      <button type="button" onClick={() => step(i, -1)} aria-label={L("One case less", "Una unidad menos")} className="grid h-9 w-9 place-items-center text-stone-500 hover:text-stone-900"><Minus size={14} /></button>
                      <input inputMode="numeric" pattern="[0-9]*" value={String(l.qty)} onChange={(e) => set(i, { qty: e.target.value.replace(/\D/g, "").slice(0, 5) })} aria-label={L("Cases", "Unidades")} autoFocus={i === lines.length - 1 && !l.qty}
                        className="tabular h-9 w-14 border-x border-line text-center text-base font-semibold outline-none focus:bg-brand-50" placeholder="0" />
                      <button type="button" onClick={() => step(i, 1)} aria-label={L("One case more", "Una unidad más")} className="grid h-9 w-9 place-items-center text-stone-500 hover:text-stone-900"><Plus size={14} /></button>
                    </div>
                    <span className="text-xs text-muted">{L("cases", "unidades")}</span>
                    {(() => { const q = Number(l.qty) || 0; const min = l.bulk ? rules.bulkMin : rules.moq; return q > 0 && q < min ? <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-900"><AlertTriangle size={11} />{L(`Under minimum (${min})`, `Bajo el mínimo (${min})`)}</span> : l.bulk ? <span className="text-[11px] text-muted">{L("Bulk", "Por mayor")}{l.per_pallet ? ` · ${l.per_pallet} ${L("cs/pallet", "und./caja")}` : ""}</span> : null; })()}
                    <div className="ml-auto text-right">
                      <span className="tabular font-semibold">{amount != null ? `${l.price_unit === "lb" ? "≈ " : ""}${money(amount)}` : ""}</span>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    {l.regular != null ? priceBtn("regular", L("Regular", "Normal"), l.regular) : <span className="text-xs text-muted">{L("No list price on file: customer service prices it.", "Sin precio en lista: lo pone el equipo de pedidos.")}</span>}
                    {l.promo && l.regular != null && priceBtn("promo", `${L("Promotion", "Promoción")}${l.promo.until ? ` · ${L("to", "hasta el")} ${usShort(l.promo.until)}` : ""}`, l.promo.price)}
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="tabular flex flex-wrap justify-end gap-x-4 border-t border-line px-2.5 py-2 text-right">
            {cases > 0 && <span className="text-muted">{num(cases)} {L("cases", "unidades")}</span>}
            {lbs > 0 && <span className="text-muted">{num(lbs)} lb</span>}
            {total > 0 && <span className="font-semibold">{L("Total", "Total")} {estimated ? "≈ " : ""}{money(total)}</span>}
          </p>
          {estimated && <p className="px-2.5 pb-2 text-right text-[11px] text-muted">{L("≈ items priced per lb: estimated from the case weight, billed on actual weight.", "≈ precio estimado: se confirma al facturar.")}</p>}
        </div>
      )}
      {!lines.length && <p className="flex items-center gap-1 text-xs text-muted"><Plus size={12} /> {L("Search above to add products. Quantities are in cases; prices come from this account's price list.", "Busca arriba para agregar productos. Cantidad en unidades; los precios vienen de la lista del cliente.")}</p>}

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="text-xs text-muted">{L("Buyer", "Comprador")}
          <Select value={contact} onChange={(e) => setContact(e.target.value)}><option value="">{L("(not set)", "(no indicado)")}</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>
          {buyer && (buyer.email || buyer.phone) && <span className="mt-0.5 block truncate">{[buyer.email, buyer.phone].filter(Boolean).join(" · ")}</span>}
        </label>
        <label className="text-xs text-muted">{L("Customer PO # (optional, if the buyer gave one)", "N.º de orden de compra del cliente (opcional)")}<Input value={po} onChange={(e) => setPo(e.target.value)} placeholder={L("The buyer's own order number", "El número de orden del comprador")} /></label>
        <label className="text-xs text-muted">{L("Requested delivery date (optional)", "Fecha de entrega solicitada (opcional)")}<DateInput future max={maxDay} value={delivery} onChange={setDelivery} lang={lang} label={L("Requested delivery date", "Fecha de entrega solicitada")} placeholder={L("Pick the delivery day", "Elige el día de entrega")} pastWarning={L("A delivery can't be in the past. Pick today or a later day.", "Una entrega no puede ser en el pasado. Elige hoy o un día futuro.")} /></label>
        <label className="text-xs text-muted">{L("Payment terms", "Condiciones de pago")}
          <Select value={terms} onChange={(e) => setTerms(e.target.value)}>{PAYMENT_TERMS.map((t) => <option key={t} value={t}>{t || L("Account's usual terms", "Condiciones habituales del cliente")}</option>)}</Select>
        </label>
      </div>

      <div className="space-y-1.5 rounded-lg border border-line bg-white p-2.5">
        <p className="text-xs font-medium">{L("Bill to", "Facturar a")}: {account}</p>
        {info && !info.hasAddress && <p className="flex items-start gap-1.5 rounded-md bg-amber-50 px-2 py-1.5 text-xs text-amber-900"><AlertTriangle size={13} className="mt-0.5 shrink-0" />{L("This account has no full address on file. Type it here; you'll be asked whether to keep it on the account.", "Este cliente no tiene una dirección completa. Escríbela aquí: te preguntaremos si guardarla en el cliente.")}</p>}
        {addrFields(bill, setBill, false)}
        {askAddr && !choice && (
          <div className={addrNudge ? "rounded-lg ring-2 ring-amber-400" : undefined}>
            <AddressQuestion name={account} current={info?.address.street ? formatAddress(info.address) : null} next={billText} lang={lang}
              onYes={() => { setAddrChoice({ for: billText, save: true }); setAddrNudge(false); }} onOnce={() => { setAddrChoice({ for: billText, save: false }); setAddrNudge(false); }} />
          </div>
        )}
        {askAddr && choice && (
          <p className="text-xs text-muted">
            {choice.save ? L("This address will be saved on the account when you send.", "Esta dirección se guardará en el cliente al enviar.") : L("This address is used on this order only.", "Esta dirección vale solo para este pedido.")}{" "}
            <button type="button" onClick={() => setAddrChoice(null)} className="text-brand-700 underline">{L("Change", "Cambiar")}</button>
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-white p-2.5 text-xs">
        <span className="font-medium">{L("How it ships", "Cómo sale")}</span>
        <div className="flex rounded-lg border border-line" role="radiogroup" aria-label={L("How it ships", "Cómo sale")}>
          {(["delivery", "pickup"] as Fulfillment[]).map((f) => (
            <button key={f} type="button" role="radio" aria-checked={fulfillment === f} onClick={() => setFulfillment(f)}
              className={`px-3 py-1.5 font-medium first:rounded-l-lg last:rounded-r-lg ${fulfillment === f ? "bg-brand-600 text-white" : "bg-white text-stone-600 hover:bg-stone-50"}`}>{FULFILLMENT_LABEL[f][lang]}</button>
          ))}
        </div>
        <span className="text-muted">{fulfillment === "pickup" ? L("Bulk: no full pallet needed.", "Por mayor: no requiere caja completa.") : L("Bulk delivered: a full pallet (mixed is fine).", "Por mayor con delivery: caja completa (puede ser mixta).")}</span>
      </div>
      <div className="space-y-1.5 rounded-lg border border-line bg-white p-2.5">
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <span className="font-medium">{L("Ship to", "Enviar a")}</span>
          <label className="flex items-center gap-1.5"><input type="radio" name={`ship-${companyId}`} className="accent-brand-600" checked={shipSame} onChange={() => setShipSame(true)} />{L("Same as bill to", "Igual que facturación")}</label>
          <label className="flex items-center gap-1.5"><input type="radio" name={`ship-${companyId}`} className="accent-brand-600" checked={!shipSame} onChange={() => setShipSame(false)} />{L("Another address", "Otra dirección")}</label>
          {info?.lastShipTo && <button type="button" onClick={() => { setShipSame(false); setShip(parseAddr(info.lastShipTo!)); }} className="text-brand-700 underline">{L("Use last ship-to", "Usar el último envío")}</button>}
        </div>
        {!shipSame && addrFields(ship, setShip, true)}
      </div>
      <label className="block text-xs text-muted">{L("Notes for customer service (delivery window, dock hours, pickup…)", "Notas para el equipo de pedidos (horarios de entrega, recojo…)")}<Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>

      {moqWarns.length > 0 && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900" role="status">
          <p className="flex items-center gap-1.5 font-semibold"><AlertTriangle size={13} className="shrink-0" />{L(`Below the minimum order (${rules.moq} cases per item; bulk ${rules.bulkMin}+)`, `Bajo el pedido mínimo (${rules.moq} unidades por artículo; por mayor ${rules.bulkMin}+)`)}</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">{moqWarns.map((w) => <li key={w.en}>{w[lang]}</li>)}</ul>
          <p className="mt-1 text-amber-800">{L("You can still send it: customer service will see this warning on the order.", "Igual puedes enviarlo: el equipo de pedidos verá el aviso en el pedido.")}</p>
        </div>
      )}
      {problems.length > 0 && <ul className="list-disc space-y-0.5 rounded-lg bg-red-50 py-2 pl-6 pr-3 text-xs text-red-800">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
      {warnings && warnings.length > 0 && (
        <div className="space-y-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <p className="font-medium">{L("Check before you send", "Revisa antes de enviar")}</p>
          <ul className="list-disc space-y-0.5 pl-4">{warnings.map((w) => <li key={w.kind + (w.line ?? "")}>{w[lang]}</li>)}</ul>
          <label className="flex items-center gap-1.5 font-medium"><input type="checkbox" className="accent-brand-600" checked={checked} onChange={(e) => setChecked(e.target.checked)} />{L("Checked. Send anyway (customer service sees these notes).", "Revisado. Enviar igual (el equipo ve estas notas).")}</label>
        </div>
      )}
      {warnings && warnings.length === 0 && preview && <p className="text-xs text-emerald-700">{L("No warnings: this order passes the order desk checks.", "Ningún aviso: el pedido pasa los controles.")}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={pending || !lines.length || !info || (!!warnings?.length && !checked)} onClick={send}><Send size={14} /> {pending ? L("Sending…", "Enviando…") : dealId ? L("Send to customer service and mark Won", "Enviar al equipo de pedidos y marcar Ganado") : L("Send to customer service", "Enviar al equipo de pedidos")}</Button>
        <Button size="sm" variant="secondary" disabled={!lines.length} onClick={() => { if (!check.ok) setProblems(check.problems.map((p) => p[lang])); else { setProblems([]); if (!preview) orderWarnings(draft).then((r) => { if (r.ok) setWarnings(r.warnings); }).catch(() => {}); setPreview((x) => !x); } }}><Eye size={14} /> {preview ? L("Hide preview", "Ocultar vista previa") : L("Preview", "Vista previa")}</Button>
        <Button size="sm" variant="secondary" className="border-stone-300 text-stone-800" onClick={onClose}><X size={14} strokeWidth={2.25} /> {L("Close", "Cerrar")}</Button>
      </div>
      {preview && mail && (
        <div className="overflow-hidden rounded-lg border border-line bg-white">
          <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2 text-xs">
            <p className="min-w-0 truncate"><b className="font-medium">{L("Subject", "Asunto")}:</b> {mail.subject}</p>
            <button type="button" onClick={downloadExcel} disabled={xlsBusy} className="inline-flex shrink-0 items-center gap-1 font-medium text-brand-700"><FileSpreadsheet size={13} /> {xlsBusy ? "…" : L("Excel file", "Archivo Excel")}</button>
          </div>
          <iframe title={L("Order preview", "Vista previa del pedido")} sandbox="" className="h-[28rem] w-full" srcDoc={mail.html} />
        </div>
      )}
      {result && <p className={result.ok ? "text-xs text-emerald-700" : "text-xs text-red-700"}>{result.text}{result.mailto && <> <a href={result.mailto} className="underline">{L("Open again", "Abrir de nuevo")}</a></>}</p>}
    </div>
  );
}
