"use client";

import { CloseX } from "@/components/modal";
import { useEffect, useMemo, useState } from "react";
import clsx from "clsx";
import { Eye, Paperclip, X } from "lucide-react";
import { quoteProducts } from "@/app/actions/catalog";
import { Button, Input, Select } from "@/components/ui";
import { ClientSuggest } from "@/components/client-suggest";
import { fuzzyScore } from "@/lib/fuzzy";
import { priceUnit, priceValue, usd2, type Product } from "@/lib/catalog";
import { compareByFormatThenSku } from "@/lib/catalog-format";
import { BUYER_LABEL, SHORT_PRICE_LABEL, parsePrice, quoteColumns, type Buyer, type PriceColumn } from "@/lib/price-list";
import { uploadAttachment } from "@/lib/attachment-upload";
import type { Attachment } from "@/lib/email-attachments";
import type { ProposedPrices } from "@/lib/price-sheet";

type Which = "fob" | "delivered" | "both";
const WHICH_LABEL: Record<Which, { en: string; it: string }> = {
  fob: { en: "FOB pick-up", it: "Recojo" },
  delivered: { en: "Delivered", it: "Delivery" },
  both: { en: "Both", it: "Ambos" },
};
const num = (v: number | null) => (v == null ? "" : v.toFixed(2));

/**
 * A price list made on the spot inside the email: pick products from the catalog, propose a price per line
 * (starts from the catalog price), and attach it as a clean PDF. Status, notes, promos and the other prices
 * never go on it, and proposed prices stay on this PDF only: the catalog doesn't change.
 */
export function PriceListMaker({ lang, customer, onAttach, onClose }: { lang: "en" | "it"; customer: string; onAttach: (a: Attachment) => void; onClose: () => void }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [data, setData] = useState<{ products: Product[]; rep: { name: string; email: string } } | null>(null);
  const [failed, setFailed] = useState(false);
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [proposed, setProposed] = useState<Record<string, Partial<Record<PriceColumn, string>>>>({});
  const [buyer, setBuyer] = useState<Buyer>("distributor");
  const [which, setWhich] = useState<Which>("both");
  const [forName, setForName] = useState(customer);
  const [pdfLang, setPdfLang] = useState<"en" | "it">("en");
  const [busy, setBusy] = useState<"" | "attach" | "preview">("");
  const [msg, setMsg] = useState("");
  useEffect(() => { quoteProducts().then(setData).catch(() => setFailed(true)); }, []);

  const byId = useMemo(() => new Map((data?.products ?? []).map((p) => [p.id, p])), [data]);
  const cols = quoteColumns(buyer, which);
  const shown = useMemo(() => {
    const all = data?.products ?? [];
    if (!q.trim()) return [...all].sort(compareByFormatThenSku).slice(0, 30);
    return all
      .map((p) => ({ p, s: fuzzyScore(q, `${p.sku ?? ""} ${p.name} ${p.brand ?? ""} ${p.category ?? ""}`) }))
      .filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 30).map((x) => x.p);
  }, [data, q]);
  const chosen = picked.map((id) => byId.get(id)).filter((p): p is Product => !!p);

  const toggle = (id: string) => setPicked((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const valueOf = (p: Product, c: PriceColumn) => proposed[p.id]?.[c] ?? num(priceValue(p[c]));
  const setValue = (id: string, c: PriceColumn, v: string) => setProposed((s) => ({ ...s, [id]: { ...s[id], [c]: v } }));

  const build = async () => {
    const { buildPriceSheet, sheetFileName } = await import("@/lib/price-sheet");
    const prices: ProposedPrices = {};
    for (const p of chosen) prices[p.id] = Object.fromEntries(cols.map((c) => [c, parsePrice(valueOf(p, c))]));
    const who = forName.trim() || undefined;
    const blob = await buildPriceSheet(chosen, { column: cols, proposed: prices, lang: pdfLang, customer: who, rep: data?.rep });
    return { blob, name: sheetFileName(cols, who) };
  };
  const run = async (kind: "attach" | "preview") => {
    if (!chosen.length) return;
    setBusy(kind); setMsg("");
    try {
      const { blob, name } = await build();
      if (kind === "preview") {
        // A download works on every phone and browser (a new tab after a wait gets blocked as a pop-up).
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob); a.download = name;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
        return;
      }
      const r = await uploadAttachment(new File([blob], name, { type: "application/pdf" }), name, lang);
      if ("error" in r) { setMsg(r.error); return; }
      onAttach(r);
    } catch {
      setMsg(L("Couldn't make the PDF. Try again.", "No se creó el PDF. Intenta de nuevo."));
    } finally {
      setBusy("");
    }
  };

  const chip = (on: boolean) => clsx("rounded-full px-2.5 py-1 text-xs font-medium", on ? "bg-brand-600 text-white" : "bg-white text-stone-700 shadow-sm hover:text-brand-700");
  return (
    <div className="space-y-2 rounded-xl border border-brand-100 bg-white p-3 text-sm">
      <div className="flex items-start justify-between gap-2">
        <p className="font-semibold">{L("Price list for this email", "Lista de precios para este correo")}</p>
        <CloseX small onClick={onClose} />
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-xs text-muted">{L("Prices for", "Precios para")}</span>
        {(["distributor", "retail"] as Buyer[]).map((b) => <button key={b} type="button" onClick={() => setBuyer(b)} className={chip(buyer === b)}>{BUYER_LABEL[b][lang]}</button>)}
        <span className="ml-2 text-xs text-muted">{L("Show", "Mostrar")}</span>
        {(["fob", "delivered", "both"] as Which[]).map((w) => <button key={w} type="button" onClick={() => setWhich(w)} className={chip(which === w)}>{WHICH_LABEL[w][lang]}</button>)}
      </div>
      <div className="flex flex-wrap gap-2">
        <ClientSuggest lang={lang} value={forName} onChange={setForName} onPick={() => {}} placeholder={L("Prepared for (type a name: CRM suggests)", "Preparado para (escribe un nombre: el CRM sugiere)")} className="min-w-0 flex-1" />
        <Select value={pdfLang} onChange={(e) => setPdfLang(e.target.value as "en" | "it")} aria-label={L("Language of the price list", "Idioma de la lista")} className="w-auto py-1.5 text-sm">
          <option value="en">English</option>
          <option value="it">Español</option>
        </Select>
      </div>

      {chosen.length > 0 && (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {chosen.map((p) => {
            const unit = priceUnit(p) === "case" ? L("case", "unidad") : priceUnit(p);
            return (
              <li key={p.id} className="flex flex-wrap items-center gap-2 px-2 py-1.5">
                <span className="min-w-0 flex-1"><span className="block truncate font-medium">{p.name}</span><span className="block truncate text-xs text-muted">{[p.sku, p.pack_size].filter(Boolean).join(" · ")}</span></span>
                {cols.map((c) => {
                  const cat = priceValue(p[c]);
                  const mine = parsePrice(valueOf(p, c));
                  const below = cat != null && mine != null && mine < cat;
                  return (
                    <label key={c} className="text-[11px] text-muted">
                      <span className="block">{SHORT_PRICE_LABEL[c][lang]} /{unit}</span>
                      <span className="flex items-center gap-0.5"><span>S/</span><input inputMode="decimal" value={valueOf(p, c)} onChange={(e) => setValue(p.id, c, e.target.value)} placeholder={L("on request", "a pedido")} className={clsx("w-20 rounded border px-1.5 py-1 text-right text-sm text-ink", below ? "border-amber-500 bg-amber-50" : "border-line")} /></span>
                      {mine != null && cat != null && mine !== cat && <span className={clsx("block", below && "text-amber-800")}>{L("catalog", "catálogo")} {usd2(cat)}</span>}
                    </label>
                  );
                })}
                <button type="button" onClick={() => toggle(p.id)} aria-label={L("Remove", "Quitar")} className="text-muted hover:text-ink"><X size={14} /></button>
              </li>
            );
          })}
        </ul>
      )}

      <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={L("Add products: search name or item #", "Agregar productos: busca nombre o código")} />
      {failed ? <p className="text-xs text-red-700">{L("Couldn't load the catalog. Try again.", "Catálogo no cargado. Intenta de nuevo.")}</p>
        : data === null ? <p className="text-xs text-muted">{L("Loading the catalog…", "Cargando el catálogo…")}</p>
        : (
          <ul className="max-h-52 divide-y divide-line overflow-y-auto rounded-lg border border-line">
            {shown.map((p) => (
              <li key={p.id}>
                <label className="flex cursor-pointer items-center gap-2 px-2 py-1.5 hover:bg-stone-50">
                  <input type="checkbox" checked={picked.includes(p.id)} onChange={() => toggle(p.id)} />
                  <span className="min-w-0 flex-1"><span className="block truncate">{p.name}</span><span className="block truncate text-xs text-muted">{[p.sku, p.pack_size, p.case_net_lb ? `${Number(p.case_net_lb)} lb` : null].filter(Boolean).join(" · ")}</span></span>
                </label>
              </li>
            ))}
            {!shown.length && <li className="px-2 py-1.5 text-xs text-muted">{L("Nothing found.", "Sin resultados.")}</li>}
          </ul>
        )}

      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={!!busy || !chosen.length} onClick={() => run("attach")}><Paperclip size={14} /> {busy === "attach" ? L("Making PDF…", "Creando el PDF…") : L(`Attach price list (${chosen.length})`, `Adjuntar lista de precios (${chosen.length})`)}</Button>
        <Button size="sm" variant="ghost" disabled={!!busy || !chosen.length} onClick={() => run("preview")}><Eye size={14} /> {L("Preview", "Vista previa")}</Button>
      </div>
      <p className="text-[11px] text-muted">{L("The client sees item #, description, pack, weight and your prices. Status, notes, promos and the other prices stay internal. Your proposed prices go on this PDF only; the catalog doesn't change.", "El cliente ve código, descripción, presentación y tus precios. Estado, notas, promos y otros precios quedan internos. Los precios propuestos van solo en este PDF; el catálogo no cambia.")}</p>
      {msg && <p className="text-xs text-amber-800">{msg}</p>}
    </div>
  );
}
