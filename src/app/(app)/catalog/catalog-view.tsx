"use client";

import { LOW_STOCK } from "@/lib/business";

import { DateInput } from "@/components/date-input";
import { ClearFilters } from "@/components/clear-filters";
import { useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { CheckSquare, ChevronDown, Download, Mail, FileDown, FileText, Image as ImageIcon, Pencil, Plus, Search, Square, Trash2, Upload, X } from "lucide-react";
import { archiveProduct, deleteFile, importProducts, registerFile, saveProduct } from "@/app/actions/catalog";
import { Button, Input, Label, Select, Textarea } from "@/components/ui";
import { Modal } from "@/components/modal";
import { ClientSuggest } from "@/components/client-suggest";
import { uploadAttachment } from "@/lib/attachment-upload";
import { PENDING_PRICE_LIST_KEY, type ClientHit, type PendingPriceList } from "@/lib/price-list-client";
import { createClient } from "@/lib/supabase/client";
import { parseMoney, priceUnit, priceValue, promoText, rowsToProducts, usd2, type Product } from "@/lib/catalog";
import { readSheet } from "@/lib/read-sheet";
import type { Lang } from "@/lib/i18n";
import { fuzzyScore, suggest } from "@/lib/fuzzy";
import { PRICE_COLUMN_LABEL, priceRuleFor, type PriceColumn } from "@/lib/price-list";
import { missingCsv, missingSpecSheets, specSheetName, specSheetsByProduct, unmatchedSpecSheets } from "@/lib/spec-sheets";
import { hasSpec } from "@/lib/spec-sheet-pdf";
import { MAX_ATTACHMENTS, safeFileName, type Attachment } from "@/lib/email-attachments";
import { openQuickEmail } from "@/components/quick-email";
import { BRAND_LABEL, BRAND_LINES, FORMAT_LABEL, FORMATS, PRE_SLICED, brandLineOf, compareByFormatThenSku, compareSku, formatOf, matchesFormat, type BrandLine, type ProductFormat } from "@/lib/catalog-format";

const PRICE_COLUMNS: PriceColumn[] = ["price", "dist_delivered", "retail_fob", "retail_delivered"];

export interface PriceCustomer { id: string; name: string; price_list: string; mine: boolean }

export interface SalesFile {
  id: string;
  name: string;
  kind: string;
  path: string;
  size_bytes: number | null;
  mime: string | null;
  created_at: string;
  url: string | null;
  /** link that saves the file instead of opening it */
  downloadUrl?: string | null;
}

const KINDS: Record<string, { en: string; it: string }> = {
  catalog: { en: "Catalog", it: "Catálogo" },
  price_list: { en: "Price list", it: "Lista de precios" },
  spec_sheet: { en: "Spec sheet", it: "Ficha técnica" },
  photo: { en: "Photo", it: "Fotos" },
  presentation: { en: "Presentation", it: "Presentación" },
  other: { en: "Other", it: "Otro" },
};


export function CatalogView({ products, files, manager, admin, lang, initialQuery = "", customers = [], initialCustomer = "", rep }: { products: Product[]; files: SalesFile[]; manager: boolean; admin: boolean; lang: Lang; initialQuery?: string; customers?: PriceCustomer[]; initialCustomer?: string; rep?: { name: string; email: string } }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [q, setQ] = useState(initialQuery);
  const [forId, setForIdRaw] = useState(initialCustomer);
  const customer = customers.find((c) => c.id === forId) ?? null;
  const rule = customer ? priceRuleFor(customer.price_list) : null;
  // Which price list is on screen: "" = all four. Picking a customer switches to theirs.
  const [priceView, setPriceView] = useState<PriceColumn | "">(() => (rule?.column ?? ""));
  const setForId = (id: string) => {
    setForIdRaw(id);
    const c = customers.find((x) => x.id === id);
    setPriceView(c ? priceRuleFor(c.price_list).column ?? "" : "");
  };
  const column: PriceColumn = priceView || "price";
  const [line, setLine] = useState<BrandLine | "">("");
  const [fmt, setFmt] = useState<ProductFormat | "">("");
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const togglePick = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const [open, setOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState<Product | "new" | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [tab, setTab] = useState<"products" | "files">("products");
  const [minP, setMinP] = useState("");
  const [maxP, setMaxP] = useState("");
  const [flag, setFlag] = useState<"" | "new" | "promo">("");
  const [sort, setSort] = useState<"" | "sku" | "price_asc" | "price_desc" | "name">("");
  const extraFilters = !!(minP || maxP || flag || sort);

  // Spec sheets reach their product through the item code in the file name (lib/spec-sheets.ts).
  const sheets = useMemo(() => specSheetsByProduct(products, files), [products, files]);
  const visible = products.filter((p) => p.active || showArchived);
  const lines = useMemo(() => BRAND_LINES.filter((b) => visible.some((p) => brandLineOf(p) === b)), [visible]);
  const inLine = useMemo(() => visible.filter((p) => !line || brandLineOf(p) === line), [visible, line]);
  // Format chips: Bulk, Pre-sliced (one chip for all tray kinds), Chubs, Strips; only those this brand has.
  const mainFormats = useMemo(() => {
    const has = (f: ProductFormat) => inLine.some((p) => (f === "pre_sliced" ? PRE_SLICED.includes(formatOf(p)) : formatOf(p) === f));
    return ["", ...(["bulk", "pre_sliced", "chub", "strips"] as const).filter(has)] as (ProductFormat | "")[];
  }, [inLine]);
  // Forgiving search: typos, missing letters and short item numbers ("pr4") still find the product.
  const list = useMemo(() => {
    const lo = Number(minP) || 0, hi = Number(maxP) || 0;
    const inCat = inLine.filter((p) => {
      if (!matchesFormat(p, fmt)) return false;
      if (flag === "new" && p.status !== "new") return false;
      if (flag === "promo" && !p.promo) return false;
      if (lo || hi) {
        const v = priceValue(p[column]);
        if (v == null || (lo && v < lo) || (hi && v > hi)) return false;
      }
      return true;
    });
    const byPrice = (dir: 1 | -1) => (a: Product, b: Product) => ((priceValue(a[column]) ?? Infinity * dir) - (priceValue(b[column]) ?? Infinity * dir)) * dir;
    // Default: bulk, small tray, large tray, food service, chubs, strips; by item code inside each.
    if (!q.trim()) return sort === "price_asc" ? [...inCat].sort(byPrice(1)) : sort === "price_desc" ? [...inCat].sort(byPrice(-1)) : sort === "name" ? [...inCat].sort((a, b) => a.name.localeCompare(b.name)) : sort === "sku" ? [...inCat].sort(compareSku) : [...inCat].sort(compareByFormatThenSku);
    return inCat
      .map((p) => ({ p, score: fuzzyScore(q, [p.sku, p.name, p.brand, p.category, p.upc, p.gtin, p.pack_size].filter(Boolean).join(" ")) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((x) => x.p);
  }, [inLine, fmt, q, flag, minP, maxP, sort, column]);
  const hints = list.length === 0 && q.trim() ? suggest(q, visible.map((p) => p.name)) : [];

  return (
    <div className={clsx("space-y-4", picking && "pb-40")}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{L("Catalog", "Catálogo")}</h1>
          <p className="text-sm text-muted">{L("Products, prices and the sales folder, on any phone.", "Productos, precios y material de ventas, en cualquier celular.")}</p>
        </div>
        {tab === "products" && (
          <div className="flex flex-wrap gap-2">
            <Button variant={picking ? "primary" : "secondary"} onClick={() => { setPicking(!picking); if (picking) setPicked(new Set()); }} title={L("Tick products and download a price list for a client", "Selecciona productos y descarga una lista de precios para el cliente")}>
              <FileDown size={15} /> {picking ? L("Done choosing", "Terminar selección") : L("Make a price list", "Crear una lista de precios")}
            </Button>
            {admin && <PriceListUpload lang={lang} />}
            {admin && <Button onClick={() => setEditing("new")}><Plus size={16} /> {L("Product", "Producto")}</Button>}
          </div>
        )}
        {manager && tab === "files" && <FileUpload lang={lang} products={products} />}
      </div>

      <div className="flex gap-1 rounded-xl bg-stone-100 p-1 text-sm sm:w-fit">
        {(["products", "files"] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)} className={clsx("flex-1 rounded-lg px-4 py-1.5 sm:flex-none", tab === t ? "bg-white font-medium shadow-sm" : "text-muted")}>
            {t === "products" ? L(`Products (${products.filter((p) => p.active).length})`, `Productos (${products.filter((p) => p.active).length})`) : L(`Sales folder (${files.length})`, `Material de ventas (${files.length})`)}
          </button>
        ))}
      </div>

      {tab === "products" ? (
        <>
          <div className="sticky top-[62px] z-20 -mx-4 space-y-2 bg-canvas/95 px-4 py-2 backdrop-blur sm:mx-0 sm:px-0">
            <div className="relative">
              <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={L("Search name, SKU, UPC…", "Buscar nombre, código, diseño…")} className="pl-9 pr-9" inputMode="search" />
              {q && <button onClick={() => setQ("")} className="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400" aria-label="Clear"><X size={16} /></button>}
            </div>
            {customers.length > 0 && (
              <div className="flex items-center gap-2 text-sm">
                <span className="shrink-0 text-xs text-muted">{L("Prices for", "Precios para")}</span>
                <Select value={forId} onChange={(e) => setForId(e.target.value)} className="min-w-0 flex-1 py-1.5 text-sm sm:max-w-xs" aria-label={L("Prices for customer", "Precios por cliente")}>
                  <option value="">{L("All price lists", "Todas las listas")}</option>
                  {customers.some((c) => c.mine) && <optgroup label={L("My customers", "Mis clientes")}>{customers.filter((c) => c.mine).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>}
                  <optgroup label={L("All customers", "Todos los clientes")}>{customers.filter((c) => !c.mine).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>
                </Select>
              </div>
            )}
            {customer && rule && (
              <p className={clsx("rounded-xl px-3 py-2 text-xs", rule.special || !rule.column ? "bg-amber-50 text-amber-900" : "bg-brand-50 text-brand-700")}>
                {customer.name}: <b>{customer.price_list}</b>.{" "}
                {rule.special
                  ? L(`Customer-specific price sheet: check it before quoting.${rule.column ? ` Nearest list column: ${PRICE_COLUMN_LABEL[rule.column].en}.` : ""}`, `Lista de precios especial para el cliente: revísala antes de cotizar.${rule.column ? ` Columna más cercana: ${PRICE_COLUMN_LABEL[rule.column].it}.` : ""}`)
                  : rule.column ? L(`Showing ${PRICE_COLUMN_LABEL[rule.column].en} prices.`, `Precios ${PRICE_COLUMN_LABEL[rule.column].it}.`) : L("Price list not set: ask your manager.", "Lista de precios no definida: pregunta al encargado.")}
              </p>
            )}
            {lines.length > 1 && (
              <div className="flex gap-1.5 overflow-x-auto pb-1" role="group" aria-label={L("Product type", "Tipo de producto")}>
                {(["", ...lines] as const).map((b) => (
                  <button key={b || "all"} type="button" onClick={() => setLine(b)} className={clsx("shrink-0 rounded-full border px-3 py-1 text-xs", line === b ? "border-brand-600 bg-brand-600 text-white" : "border-line bg-white text-stone-700")}>
                    {b ? L(BRAND_LABEL[b].en, BRAND_LABEL[b].it) : L("All products", "Todos")}
                  </button>
                ))}
              </div>
            )}
            {mainFormats.length > 1 && <div className="flex gap-1.5 overflow-x-auto pb-1" role="group" aria-label={L("Format", "Tipo")}>
              {mainFormats.map((key) => {
                const on = key === "pre_sliced" ? PRE_SLICED.includes(fmt as ProductFormat) : fmt === key;
                return (
                  <button key={key || "all"} type="button" onClick={() => setFmt(key)} className={clsx("shrink-0 rounded-full border px-3 py-1 text-xs", on ? "border-brand-600 bg-brand-600 text-white" : "border-line bg-white text-stone-700")}>
                    {key ? L(FORMAT_LABEL[key].en, FORMAT_LABEL[key].it) : L("All formats", "Todos los tipos")}
                  </button>
                );
              })}
            </div>}
            {PRE_SLICED.includes(fmt as ProductFormat) && (
              <div className="flex gap-1.5 overflow-x-auto pb-1 pl-3 text-xs" role="group" aria-label={L("Pre-sliced", "Variantes")}>
                {(["pre_sliced", "small_tray", "large_tray", "food_service"] as const).map((f) => (
                  <button key={f} type="button" onClick={() => setFmt(f)} className={clsx("shrink-0 rounded-full border px-2.5 py-1", fmt === f ? "border-brand-600 bg-brand-50 font-medium text-brand-700" : "border-line bg-white text-stone-700")}>
                    {f === "pre_sliced" ? L("All pre-sliced", "Todas las variantes") : L(FORMAT_LABEL[f].en, FORMAT_LABEL[f].it)}
                  </button>
                ))}
              </div>
            )}
            <div className="flex gap-1.5 overflow-x-auto pb-1 text-xs" role="group" aria-label={L("Price list", "Lista de precios")}>
              <span className="shrink-0 self-center text-muted">{L("Price list", "Lista de precios")}</span>
              {(["", ...PRICE_COLUMNS] as const).map((c) => (
                <button key={c || "all"} type="button" onClick={() => setPriceView(c)} className={clsx("shrink-0 rounded-full border px-2.5 py-1", priceView === c ? "border-brand-600 bg-brand-50 font-medium text-brand-700" : "border-line bg-white text-stone-700")}>
                  {c ? L(PRICE_COLUMN_LABEL[c].en, PRICE_COLUMN_LABEL[c].it) : L("All", "Todos")}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {([["new", L("New items", "Novedades")], ["promo", L("On promo", "En promoción")]] as const).map(([v, label]) => (
                <button key={v} type="button" onClick={() => setFlag(flag === v ? "" : v)} className={clsx("shrink-0 rounded-full border px-2.5 py-1", flag === v ? "border-brand-600 bg-brand-50 font-medium text-brand-700" : "border-line bg-white text-stone-700")}>{label}</button>
              ))}
              <span className="mx-0.5 h-4 w-px bg-line" />
              <span className="inline-flex shrink-0 items-center gap-1.5">
                <span className="text-muted">{L(SHORT[column].en, SHORT[column].it)} $</span>
              <input value={minP} onChange={(e) => setMinP(e.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" placeholder={L("min", "mín")} aria-label={L("Minimum price", "Precio mínimo")} className="w-16 rounded-lg border border-line bg-white px-2 py-1" />
              <span className="text-muted">–</span>
              <input value={maxP} onChange={(e) => setMaxP(e.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" placeholder={L("max", "máx")} aria-label={L("Maximum price", "Precio máximo")} className="w-16 rounded-lg border border-line bg-white px-2 py-1" />
              </span>
              <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label={L("Sort", "Ordenar")} className="rounded-lg border border-line bg-white px-2 py-1">
                <option value="">{L("Sort: format, then item #", "Ordenar: tipo, luego código")}</option>
                <option value="sku">{L("Item # A–Z", "Código A–Z")}</option>
                <option value="price_asc">{L("Price: low to high", "Precio: menor primero")}</option>
                <option value="price_desc">{L("Price: high to low", "Precio: mayor primero")}</option>
                <option value="name">{L("Name A–Z", "Nombre A–Z")}</option>
              </select>
              {(extraFilters || line || fmt || priceView || q || forId || showArchived) && <ClearFilters lang={lang} onClick={() => { setQ(""); setForIdRaw(""); setLine(""); setFmt(""); setPriceView(""); setFlag(""); setMinP(""); setMaxP(""); setSort(""); setShowArchived(false); }} />}
              <span className="ml-auto tabular text-muted">{list.length} {L("products", "productos")}</span>
            </div>
          </div>

          {products.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-line bg-white p-8 text-center text-sm text-muted">
              {admin ? L("No products yet. Upload your price list (Excel or CSV) or add products one by one.", "Ningún producto. Sube la lista de precios (Excel o CSV) o agrega los productos uno por uno.") : L("The catalog is empty. Ask your manager to upload the price list.", "El catálogo está vacío. Pide a tu encargado que suba la lista de precios.")}
            </div>
          ) : list.length === 0 ? (
            <div className="py-8 text-center text-sm text-muted">
              <p>{L("No products match.", "No se encontró ningún producto.")}</p>
              {hints.length > 0 && (
                <p className="mt-2 flex flex-wrap items-center justify-center gap-1.5">
                  {L("Did you mean", "Quizás buscabas")}
                  {hints.map((h) => <button key={h} onClick={() => setQ(h)} className="rounded-full border border-line bg-white px-3 py-1 text-xs text-stone-700">{h}</button>)}
                </p>
              )}
            </div>
          ) : (
            <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-white">
              {list.map((p) => {
                const isOpen = open === p.id;
                return (
                  <li key={p.id} className={clsx(!p.active && "opacity-60", picking && picked.has(p.id) && "bg-brand-50/60")}>
                    <div className="flex items-center">
                    {picking && (
                      <button type="button" onClick={() => togglePick(p.id)} className="shrink-0 py-3 pl-4 text-brand-700" aria-pressed={picked.has(p.id)} aria-label={L(`Add ${p.name} to the price list`, `Agregar ${p.name} a la lista`)}>
                        {picked.has(p.id) ? <CheckSquare size={22} /> : <Square size={22} className="text-stone-400" />}
                      </button>
                    )}
                    <button onClick={() => (picking ? togglePick(p.id) : setOpen(isOpen ? null : p.id))} className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-left hover:bg-stone-50/60">
                      {p.image_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={p.image_url} alt="" loading="lazy" className="h-12 w-12 shrink-0 rounded-lg border border-line bg-white object-contain" />
                      ) : (
                        <span aria-hidden className="flex h-12 w-12 shrink-0 select-none items-center justify-center rounded-lg border border-brand-100 bg-brand-50 font-serif text-lg font-semibold text-brand-600">TD</span>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="font-medium leading-snug">{p.name}{p.stock != null && (p.stock <= 0
                          ? <span className="ml-2 rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-700">{L("Sold out", "Agotado")}</span>
                          : p.stock <= LOW_STOCK ? <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">{L(`${p.stock} left`, `Quedan ${p.stock}`)}</span> : null)}</p>
                        <p className="truncate text-xs text-muted">{[p.sku, L(BRAND_LABEL[brandLineOf(p)].en, BRAND_LABEL[brandLineOf(p)].it), p.pack_size].filter(Boolean).join(" · ")}</p>
                        {(p.status === "new" || p.promo || sheets.has(p.id) || hasSpec(p)) && (
                          <p className="mt-0.5 flex flex-wrap gap-1 text-[11px]">
                            {p.status === "new" && <span className="rounded bg-sky-50 px-1.5 text-sky-800">{L("New", "Nuevo")}</span>}
                            {(sheets.has(p.id) || hasSpec(p)) && <span className="rounded bg-stone-100 px-1.5 text-stone-700">{L("Spec sheet", "Ficha técnica")}</span>}
                            {p.promo && <span className="rounded bg-emerald-50 px-1.5 text-emerald-800">{promoText(p)}</span>}
                          </p>
                        )}
                      </div>
                      <div className="text-right">
                        <p className="tabular text-base font-semibold">{usd2(priceValue(p[column]))}</p>
                        <p className="text-[11px] text-muted">{L(SHORT[column].en, SHORT[column].it)}{` / ${unitFor(p)}`}</p>
                      </div>
                      {!picking && <ChevronDown size={16} className={clsx("shrink-0 text-stone-400 transition", isOpen && "rotate-180")} />}
                    </button>
                    </div>
                    {isOpen && !picking && (
                      <div className="space-y-2 bg-stone-50/60 px-4 pb-4 pt-1 text-sm">
                        {p.image_url && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={p.image_url} alt={p.name} loading="lazy" className="max-h-64 w-full rounded-xl border border-line bg-white object-contain" />
                        )}
                        {priceView ? (
                          <p className="rounded-xl border border-brand-600 bg-white px-3 py-2">
                            <span className="text-xs text-muted">{L(PRICE_COLUMN_LABEL[priceView].en, PRICE_COLUMN_LABEL[priceView].it)}</span>{" "}
                            <span className="tabular text-base font-semibold">{usd2(priceValue(p[priceView]))}</span>
                            {priceValue(p[priceView]) != null && <span className="text-xs text-muted"> / {unitFor(p)}</span>}
                          </p>
                        ) : (
                          <PriceGrid p={p} L={L} highlight={customer ? rule?.column ?? null : null} />
                        )}
                        <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 sm:grid-cols-4">
                          {p.retail_price != null && <Info label={L("Suggested shelf price", "Precio de venta al público")} value={usd2(p.retail_price)} />}
                          {p.unit_cost != null && <Info label={L("Production cost", "Costo de producción")} value={usd2(p.unit_cost)} />}
                          {p.unit_cost != null && p.retail_price != null && <Info label={L("Profit per unit", "Utilidad por unidad")} value={usd2(p.retail_price - p.unit_cost)} />}
                          {p.stock != null && <Info label={L("In stock", "En stock")} value={String(p.stock)} />}
                          {p.stock != null && p.stock <= 0 && p.sold_out_message && <Info label={L("Sold-out message", "Mensaje de agotado")} value={p.sold_out_message} />}
                          <Info label={L("Item #", "Código")} value={p.sku} />
                          <Info label={L("Unit weight", "Peso unitario")} value={p.unit_weight ?? null} />
                          <Info label={L("Units / case", "Unidades / caja")} value={p.units_per_case != null ? String(p.units_per_case) : null} />
                          <Info label={L("Cases / pallet", "Cajas / pallet")} value={p.cases_per_pallet != null ? String(p.cases_per_pallet) : null} />
                          <Info label={L("Case weight", "Peso de la caja")} value={p.case_net_lb != null ? `${Number(p.case_net_lb)} lb` : null} />
                          <Info label={L("Design", "Diseño")} value={p.brand ?? null} />
                          <Info label={L("Product type", "Tipo de producto")} value={L(BRAND_LABEL[brandLineOf(p)].en, BRAND_LABEL[brandLineOf(p)].it)} />
                          <Info label={L("Origin", "Origen")} value={p.origin ?? null} />
                          <Info label={L("Status", "Estado")} value={p.status ? L(STATUS[p.status].en, STATUS[p.status].it) : null} />
                          {!p.unit_weight && <Info label={L("Variant", "Variante")} value={p.pack_size} />}
                        </dl>
                        {p.promo && <p className="text-xs font-medium text-emerald-800">{promoText(p)}</p>}
                        {p.description && <p className="text-stone-700">{p.description}</p>}
                        {p.notes && <p className="text-xs text-muted">{p.notes}</p>}
                        <SpecSheetRow product={p} sheet={sheets.get(p.id)?.[0] ?? null} manager={manager} lang={lang} />
                        {admin && (
                          <div className="flex gap-2 pt-1">
                            <Button size="sm" variant="secondary" onClick={() => setEditing(p)}><Pencil size={13} /> {L("Edit", "Editar")}</Button>
                            <ArchiveButton product={p} lang={lang} />
                          </div>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {picking && (
            <PriceSheetBar
              lang={lang}
              products={products.filter((p) => picked.has(p.id))}
              column={priceView || null}
              customer={customer?.name ?? ""}
              rep={rep}
              onClear={() => setPicked(new Set())}
              onClose={() => { setPicking(false); setPicked(new Set()); }}
              onSelectShown={() => setPicked((s) => new Set([...s, ...list.map((p) => p.id)]))}
              specSheets={products.filter((p) => picked.has(p.id)).map((p) => sheets.get(p.id)?.[0]).filter((f): f is SalesFile => !!f)}
              specFromMaster={products.filter((p) => picked.has(p.id) && !sheets.has(p.id) && hasSpec(p))}
            />
          )}
          {admin && products.some((p) => !p.active) && (
            <label className="flex items-center gap-2 text-xs text-muted"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> {L("Show discontinued products", "Mostrar productos fuera de catálogo")}</label>
          )}
        </>
      ) : (
        <>
          {manager && <SpecCoverage products={products} files={files} sheets={sheets} lang={lang} />}
          <FileList files={files} manager={manager} lang={lang} />
        </>
      )}

      {editing && admin && <ProductForm product={editing === "new" ? null : editing} lang={lang} onClose={() => setEditing(null)} />}
    </div>
  );
}

function Info({ label, value }: { label: string; value: string | null }) {
  return (
    <div>
      <dt className="text-[11px] text-muted">{label}</dt>
      <dd className="tabular">{value || "—"}</dd>
    </div>
  );
}

function ArchiveButton({ product, lang }: { product: Product; lang: Lang }) {
  const [pending, start] = useTransition();
  return (
    <Button size="sm" variant="ghost" disabled={pending} onClick={() => start(() => archiveProduct(product.id, !product.active))}>
      {product.active ? (lang === "it" ? "Fuera de catálogo" : "Discontinue") : lang === "it" ? "Volver al catálogo" : "Restore"}
    </Button>
  );
}

const PRICE_INPUTS = ["price", "dist_delivered", "retail_fob", "retail_delivered", "retail_price"] as const;

function ProductForm({ product: p, lang, onClose }: { product: Product | null; lang: Lang; onClose: () => void }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();
  const [photo, setPhoto] = useState<File | null>(null);
  // Second step when a price changes: list old -> new and ask for an explicit yes.
  const [confirm, setConfirm] = useState<{ form: FormData; changes: { label: string; from: string; to: string }[] } | null>(null);
  const label: Record<(typeof PRICE_INPUTS)[number], string> = {
    price: L("Distributor FOB", "Mayorista (recojo)"),
    dist_delivered: L("Distributor delivered", "Mayorista (delivery)"),
    retail_fob: L("Retail FOB", "Tienda (recojo)"),
    retail_delivered: L("Retail delivered", "Tienda (delivery)"),
    retail_price: L("Suggested shelf price", "Precio de venta al público"),
  };
  const save = (f: FormData) => start(async () => {
    if (photo && !f.get("image_path")) {
      // The photo goes straight from the browser to storage; the product keeps its path.
      const ext = (photo.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "");
      const path = `products/${Date.now()}-${(p?.sku || "foto").replace(/[^\w-]+/g, "-")}.${ext}`;
      const { error } = await createClient().storage.from("sales-files").upload(path, photo, { contentType: photo.type || undefined });
      if (error) { setErr(L(`Photo not uploaded: ${error.message}`, `No se subió la foto: ${error.message}`)); return; }
      f.set("image_path", path);
    }
    const r = await saveProduct(p?.id ?? null, f);
    if (r.confirmPrices) { setErr(L("Prices changed: confirm below.", "Precios cambiados: confirma abajo.")); return; }
    if (r.error) setErr(r.error);
    else onClose();
  });
  const submit = (f: FormData) => {
    setErr("");
    if (p) {
      const changes = PRICE_INPUTS.flatMap((k) => {
        const before = p[k] == null ? null : Number(p[k]);
        const after = parseMoney(f.get(k));
        return before === after ? [] : [{ label: label[k], from: usd2(before), to: usd2(after) }];
      });
      if (changes.length) { setConfirm({ form: f, changes }); return; }
    }
    save(f);
  };
  if (confirm) {
    return (
      <Modal onClose={() => setConfirm(null)} className="max-w-md">
        <h2 className="mb-2 text-base font-semibold">{L("Change the price for everyone?", "¿Cambiar el precio para todos?")}</h2>
        <p className="mb-3 text-sm text-muted">{L(`${p?.name}: every Account Executive and every price list made from now on will use the new price.`, `${p?.name}: todos los vendedores y todas las listas usarán el nuevo precio desde ahora.`)}</p>
        <ul className="mb-4 space-y-1 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm">
          {confirm.changes.map((c) => <li key={c.label} className="flex justify-between gap-3"><span>{c.label}</span><span className="tabular"><s className="text-muted">{c.from}</s> → <b>{c.to}</b></span></li>)}
        </ul>
        {err && <p className="mb-2 text-sm text-red-700">{err}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={() => setConfirm(null)}>{L("Go back", "Volver")}</Button>
          <Button disabled={pending} onClick={() => { const f = confirm.form; f.set("confirm_prices", "yes"); save(f); }}>{pending ? "…" : L("Yes, change the price", "Sí, cambiar el precio")}</Button>
        </div>
      </Modal>
    );
  }
  return (
    <Modal onClose={onClose} className="max-w-lg">
      <h2 className="mb-4 text-base font-semibold">{p ? L("Edit product", "Editar producto") : L("New product", "Nuevo producto")}</h2>
      <form
        action={submit}
        className="grid grid-cols-2 gap-3"
      >
        <label className="col-span-2"><Label>{L("Product name", "Nombre del producto")}</Label><Input name="name" defaultValue={p?.name ?? ""} required autoFocus /></label>
        <label><Label>SKU</Label><Input name="sku" defaultValue={p?.sku ?? ""} /></label>
        <label><Label>{L("Category", "Categoría")}</Label><Input name="category" defaultValue={p?.category ?? ""} placeholder="Toallas" /></label>
        <label><Label hint={L("optional", "opcional")}>{L("Design", "Diseño")}</Label><Input name="brand" defaultValue={p?.brand ?? ""} placeholder="Golden Panic" /></label>
        <label><Label>{L("Distributor FOB $ (they pick up)", "Mayorista recojo S/")}</Label><Input name="price" inputMode="decimal" defaultValue={p?.price ?? ""} /></label>
        <label><Label>{L("Distributor delivered $", "Mayorista delivery S/")}</Label><Input name="dist_delivered" inputMode="decimal" defaultValue={p?.dist_delivered ?? ""} /></label>
        <label><Label>{L("Retail FOB $ (they pick up)", "Tienda recojo S/")}</Label><Input name="retail_fob" inputMode="decimal" defaultValue={p?.retail_fob ?? ""} /></label>
        <label><Label>{L("Retail delivered $", "Tienda delivery S/")}</Label><Input name="retail_delivered" inputMode="decimal" defaultValue={p?.retail_delivered ?? ""} /></label>
        <label><Label hint={L("optional", "opcional")}>{L("Suggested shelf price $", "Precio al público S/")}</Label><Input name="retail_price" inputMode="decimal" defaultValue={p?.retail_price ?? ""} /></label>
        <label><Label hint={L("for profit", "para la utilidad")}>{L("Production cost S/", "Costo de producción S/")}</Label><Input name="unit_cost" inputMode="decimal" defaultValue={p?.unit_cost ?? ""} /></label>
        <label><Label hint={L("empty = not counted", "vacío = no se cuenta")}>{L("Units in stock", "Unidades en stock")}</Label><Input name="stock" inputMode="numeric" defaultValue={p?.stock ?? ""} /></label>
        <label className="col-span-2"><Label hint={L("shown when stock is 0", "se muestra cuando el stock es 0")}>{L("Sold-out message", "Mensaje de agotado")}</Label><Input name="sold_out_message" defaultValue={p?.sold_out_message ?? ""} placeholder="Esta ola ya se fue 🌊 Escríbenos para el próximo drop." /></label>
        <fieldset className="col-span-2 grid grid-cols-2 gap-3 rounded-xl border border-amber-300 bg-amber-50/60 p-3">
          <legend className="px-1 text-xs font-semibold text-amber-900">{L("Promotion (optional)", "Promoción (opcional)")}</legend>
          <p className="col-span-2 -mt-1 text-xs text-amber-900">{L("Account Executives can choose this price on a sales order only between these dates. Leave a price empty if that price list has no promotion.", "Los vendedores pueden elegir este precio en un pedido solo entre estas fechas. Deja vacío un precio si esa lista no tiene promoción.")}</p>
          <label><Label>{L("Promo distributor FOB $", "Promo mayorista recojo S/")}</Label><Input name="promo_price" inputMode="decimal" defaultValue={p?.promo_price ?? ""} /></label>
          <label><Label>{L("Promo distributor delivered $", "Promo mayorista delivery S/")}</Label><Input name="promo_dist_delivered" inputMode="decimal" defaultValue={p?.promo_dist_delivered ?? ""} /></label>
          <label><Label>{L("Promo retail FOB $", "Promo tienda recojo S/")}</Label><Input name="promo_retail_fob" inputMode="decimal" defaultValue={p?.promo_retail_fob ?? ""} /></label>
          <label><Label>{L("Promo retail delivered $", "Promo tienda delivery S/")}</Label><Input name="promo_retail_delivered" inputMode="decimal" defaultValue={p?.promo_retail_delivered ?? ""} /></label>
          <label><Label>{L("Starts", "Inicio")}</Label><DateInput name="promo_start" defaultValue={p?.promo_start ?? ""} lang={lang} /></label>
          <label><Label>{L("Ends", "Fin")}</Label><DateInput name="promo_end" defaultValue={p?.promo_end ?? ""} lang={lang} /></label>
        </fieldset>
        <label><Label hint={L("optional", "opcional")}>{L("Variant", "Variante")}</Label><Input name="pack_size" defaultValue={p?.pack_size ?? ""} placeholder={L("Plush, 160 x 90 cm", "Felpa, 160 x 90 cm")} /></label>
        <label><Label>{L("Priced per", "Precio por")}</Label><Input name="unit" defaultValue={p?.unit ?? ""} placeholder={L("unit", "unidad")} /></label>
        <PhotoPicker lang={lang} current={p?.image_url ?? null} onPick={setPhoto} />
        <label className="col-span-2"><Label hint={L("optional", "opcional")}>{L("Description", "Descripción")}</Label><Textarea name="description" rows={2} defaultValue={p?.description ?? ""} /></label>
        <label className="col-span-2"><Label hint={L("optional", "opcional")}>{L("Notes for AEs", "Notas para vendedores")}</Label><Input name="notes" defaultValue={p?.notes ?? ""} /></label>
        {err && <p className="col-span-2 text-sm text-red-700">{err}</p>}
        <div className="col-span-2 flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>{L("Cancel", "Cancelar")}</Button>
          <Button disabled={pending}>{pending ? "…" : L("Save", "Guardar")}</Button>
        </div>
      </form>
    </Modal>
  );
}

function PriceListUpload({ lang }: { lang: Lang }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const input = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState("");
  const [pending, start] = useTransition();
  const onFile = (file: File) => start(async () => {
    setMsg("");
    try {
      const sheet = await readSheet(file);
      const rows = rowsToProducts(sheet.headers, sheet.rows);
      if (!rows.length) { setMsg(L("No products found. The file needs a column with the product name.", "No se encontró ningún producto. Se necesita una columna con el nombre del producto.")); return; }
      // Second confirmation: a price list upload changes prices for every rep.
      if (!window.confirm(L(`This file has ${rows.length} products. Prices of matching products change for everyone right away. Continue?`, `El archivo tiene ${rows.length} productos. Los precios de los productos que coinciden cambian al instante para todos. ¿Continuar?`))) return;
      const r = await importProducts(rows);
      setMsg(r.error ?? L(`${r.created} added, ${r.updated} updated.`, `${r.created} agregados, ${r.updated} actualizados.`));
    } catch {
      setMsg(L("Couldn't read that file. Use .xlsx or .csv.", "Archivo no legible. Usa .xlsx o .csv."));
    } finally {
      if (input.current) input.current.value = "";
    }
  });
  return (
    <div className="relative">
      <input ref={input} type="file" accept=".xlsx,.csv" className="hidden" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
      <Button variant="secondary" disabled={pending} onClick={() => input.current?.click()} title={L("Upload price list (Excel or CSV)", "Subir lista de precios (Excel o CSV)")}>
        <Upload size={15} /> {pending ? "…" : L("Price list", "Lista de precios")}
      </Button>
      {msg && <p className="absolute right-0 top-full z-30 mt-1 w-64 max-w-[calc(100vw-2rem)] rounded-lg border border-line bg-white p-2 text-xs shadow">{msg}</p>}
    </div>
  );
}

function FileUpload({ lang, products }: { lang: Lang; products: Product[] }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState("catalog");
  const [msg, setMsg] = useState("");
  const [pending, start] = useTransition();
  const onFiles = (list: FileList) => start(async () => {
    setMsg("");
    const supabase = createClient();
    let ok = 0;
    const noCode: string[] = [];
    for (const file of Array.from(list)) {
      const safe = file.name.normalize("NFD").replace(/[^\w.-]+/g, "-");
      const path = `${kind}/${Date.now()}-${safe}`;
      const { error } = await supabase.storage.from("sales-files").upload(path, file, { contentType: file.type || undefined });
      if (error) { setMsg(error.message); continue; }
      const r = await registerFile(file.name.replace(/\.[^.]+$/, ""), kind, path, file.size, file.type);
      if (r.error) setMsg(r.error); else ok++;
      if (!r.error && kind === "spec_sheet" && unmatchedSpecSheets(products, [{ id: path, name: file.name, path, kind }]).length) noCode.push(file.name);
    }
    if (ok) { setMsg(L(`${ok} file(s) added.`, `${ok} archivos agregados.`) + (noCode.length ? " " + L(`No item code in: ${noCode.join(", ")}. Put the item # in the name (e.g. "PR0004 Parma.pdf") so it shows on the product.`, `Sin código en: ${noCode.join(", ")}. Pon el código en el nombre (ej. "TOA-001 Golden Panic.pdf") para que aparezca en el producto.`) : "")); router.refresh(); }
    if (input.current) input.current.value = "";
  });
  return (
    <div className="flex items-center gap-2">
      <Select value={kind} onChange={(e) => setKind(e.target.value)} className="w-auto">
        {Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v[lang]}</option>)}
      </Select>
      <input ref={input} type="file" multiple className="hidden" onChange={(e) => e.target.files?.length && onFiles(e.target.files)} />
      <Button disabled={pending} onClick={() => input.current?.click()}><Upload size={15} /> {pending ? L("Uploading…", "Cargando…") : L("Add files", "Agregar archivo")}</Button>
      {msg && <span className="text-xs text-muted">{msg}</span>}
    </div>
  );
}

function FileList({ files, manager, lang }: { files: SalesFile[]; manager: boolean; lang: Lang }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [pending, start] = useTransition();
  if (!files.length) {
    return <div className="rounded-2xl border border-dashed border-line bg-white p-8 text-center text-sm text-muted">{manager ? L("No files yet. Add the catalog, price lists and spec sheets so Account Executives have them on the road.", "Ningún archivo. Agrega catálogo, listas de precios y fichas para los vendedores.") : L("No files yet.", "Ningún archivo.")}</div>;
  }
  const groups = Object.keys(KINDS).map((k) => ({ k, items: files.filter((f) => f.kind === k) })).filter((g) => g.items.length);
  return (
    <div className="space-y-4">
      {groups.map((g) => (
        <section key={g.k}>
          <h2 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted">{KINDS[g.k][lang]}</h2>
          <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-white">
            {g.items.map((f) => (
              <li key={f.id} className="flex items-center gap-3 px-4 py-3">
                {f.mime?.startsWith("image/") ? <ImageIcon size={18} className="shrink-0 text-stone-400" /> : <FileText size={18} className="shrink-0 text-stone-400" />}
                <a href={f.url ?? "#"} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1">
                  <p className="truncate font-medium hover:text-brand-700">{f.name}</p>
                  <p className="text-xs text-muted">{f.size_bytes ? `${(f.size_bytes / 1048576).toFixed(1)} MB · ` : ""}{new Date(f.created_at).toLocaleDateString(lang === "it" ? "es-PE" : "en-US", { month: "short", day: "numeric", year: "numeric" })}</p>
                </a>
                <a href={f.downloadUrl ?? f.url ?? "#"} download={f.name} className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-line px-2.5 py-1.5 text-xs font-medium hover:bg-stone-50" aria-label={L(`Download ${f.name}`, `Descargar ${f.name}`)} title={L("Download", "Descargar")}><Download size={14} /><span className="hidden sm:inline">{L("Download", "Descargar")}</span></a>
                <a href={f.url ?? "#"} target="_blank" rel="noopener noreferrer" className="shrink-0 rounded-lg border border-line px-3 py-1.5 text-xs font-medium hover:bg-stone-50">{L("Open", "Abrir")}</a>
                {manager && <button disabled={pending} onClick={() => confirm(L(`Delete "${f.name}" for everyone?`, `¿Eliminar "${f.name}" para todos?`)) && start(() => deleteFile(f.id))} className="shrink-0 text-stone-400 hover:text-red-700" aria-label="Delete"><Trash2 size={15} /></button>}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** The four prices the team quotes: who buys (distributor or store) x who moves the goods. */
const SHORT: Record<PriceColumn, { en: string; it: string }> = {
  price: { en: "Dist. FOB", it: "May. recojo" },
  dist_delivered: { en: "Dist. del.", it: "May. delivery" },
  retail_fob: { en: "Retail FOB", it: "Tienda (recojo)" },
  retail_delivered: { en: "Retail del.", it: "Tienda deliv." },
};
const STATUS = { active: { en: "Active", it: "Activo" }, new: { en: "New", it: "Nuevo" }, not_active: { en: "Not active", it: "No activo" } };

/** Per case for pre-sliced (all four prices), per lb for bulk and catch weight. */
function unitFor(p: Product) {
  const u = priceUnit(p);
  return u === "case" ? "cs" : u;
}

function PriceGrid({ p, L, highlight = null }: { p: Product; L: (en: string, it: string) => string; highlight?: PriceColumn | null }) {
  const cell = (v: number | null, col: PriceColumn) => <td className={clsx("tabular px-2 py-1.5 text-right font-semibold", highlight === col && "bg-brand-50 text-brand-700 ring-1 ring-inset ring-brand-600")}>{usd2(priceValue(v))}{priceValue(v) != null && <span className="ml-0.5 text-[10px] font-normal text-muted">/{unitFor(p)}</span>}</td>;
  return (
    <table className="w-full overflow-hidden rounded-xl border border-line bg-white text-sm">
      <thead className="bg-stone-50 text-xs text-muted">
        <tr><th className="px-2 py-1.5 text-left font-medium" />
          <th className="px-2 py-1.5 text-right font-medium">{L("FOB (they pick up)", "Recojo (recogen)")}</th>
          <th className="px-2 py-1.5 text-right font-medium">{L("Delivered (we deliver)", "Delivery (entregamos)")}</th></tr>
      </thead>
      <tbody className="divide-y divide-line">
        <tr><th className="px-2 py-1.5 text-left font-medium">{L("Distributor", "Mayorista")}</th>{cell(p.price, "price")}{cell(p.dist_delivered, "dist_delivered")}</tr>
        <tr><th className="px-2 py-1.5 text-left font-medium">{L("Retail", "Tienda")}</th>{cell(p.retail_fob, "retail_fob")}{cell(p.retail_delivered, "retail_delivered")}</tr>
      </tbody>
    </table>
  );
}

/** Bottom bar while choosing products: pick the one price the client gets, then download the PDF. */
/** Product photo: shows the current one and lets an admin choose a new picture (JPG, PNG or WEBP, up to 5 MB). */
function PhotoPicker({ lang, current, onPick }: { lang: Lang; current: string | null; onPick: (f: File | null) => void }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [preview, setPreview] = useState<string | null>(current);
  const [msg, setMsg] = useState("");
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="col-span-2 flex items-center gap-3 rounded-xl border border-line p-3">
      {preview ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={preview} alt="" className="h-16 w-16 shrink-0 rounded-lg border border-line bg-white object-cover" />
      ) : (
        <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-lg border border-dashed border-line text-stone-400"><ImageIcon size={22} /></span>
      )}
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{L("Product photo", "Foto del producto")}</p>
        <p className="text-xs text-muted">{msg || L("JPG, PNG or WEBP, up to 5 MB.", "JPG, PNG o WEBP, hasta 5 MB.")}</p>
      </div>
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => {
        const f = e.target.files?.[0] ?? null;
        if (f && f.size > 5 * 1024 * 1024) { setMsg(L("That photo is over 5 MB.", "Esa foto pesa más de 5 MB.")); onPick(null); return; }
        setMsg(""); onPick(f);
        if (f) setPreview(URL.createObjectURL(f));
      }} />
      <Button type="button" variant="secondary" onClick={() => input.current?.click()}><Upload size={15} /> {preview ? L("Change", "Cambiar") : L("Add photo", "Subir foto")}</Button>
    </div>
  );
}

function PriceSheetBar({ lang, products, column, customer, rep, onClear, onClose, onSelectShown, specSheets = [], specFromMaster = [] }: { lang: Lang; products: Product[]; column: PriceColumn | null; customer: string; rep?: { name: string; email: string }; onClear: () => void; onClose: () => void; onSelectShown: () => void; /** newest spec sheet of each chosen product that has one */ specSheets?: SalesFile[]; /** chosen products with no file but item master facts: their sheet is made here */ specFromMaster?: Product[] }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [col, setCol] = useState<PriceColumn | "">(column ?? "");
  const router = useRouter();
  const [forName, setForName] = useState(customer);
  // The CRM contact picked in "For", if any: lets the PDF go straight into an email to them.
  const [person, setPerson] = useState<ClientHit | null>(null);
  const [sheetLang, setSheetLang] = useState<Lang>(lang);
  const [busy, setBusy] = useState<"" | "pdf" | "email" | "specs">("");
  const [err, setErr] = useState("");
  // Follow the price list filter / customer picker when they change.
  const [seen, setSeen] = useState({ column, customer });
  if (seen.column !== column || seen.customer !== customer) {
    setSeen({ column, customer });
    if (column) setCol(column);
    setForName(customer);
    setPerson(null);
  }
  const makePdf = async () => {
    const { buildPriceSheet, sheetFileName } = await import("@/lib/price-sheet");
    const who = forName.trim() || undefined;
    const blob = await buildPriceSheet(products, { column: col as PriceColumn, lang: sheetLang, customer: who, rep });
    return { blob, name: sheetFileName(col as PriceColumn, who) };
  };
  const download = async () => {
    if (!col || !products.length) return;
    setBusy("pdf"); setErr("");
    try {
      const { blob, name } = await makePdf();
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
    } catch {
      setErr(L("Couldn't make the PDF. Try again.", "No se creó el PDF. Intenta de nuevo."));
    } finally {
      setBusy("");
    }
  };
  /** Make the PDF, put it in the rep's attachments and open the contact's email with it attached. */
  const emailIt = async () => {
    if (!col || !products.length || !person?.email) return;
    setBusy("email"); setErr("");
    try {
      const { blob, name } = await makePdf();
      const up = await uploadAttachment(new File([blob], name, { type: "application/pdf" }), name, lang);
      if ("error" in up) { setErr(up.error); return; }
      const pending: PendingPriceList = { contactId: person.id, attachment: up, at: Date.now() };
      sessionStorage.setItem(PENDING_PRICE_LIST_KEY, JSON.stringify(pending));
      router.push(`/contacts/${person.id}?compose=pricelist`);
    } catch {
      setErr(L("Couldn't make the PDF. Try again.", "No se creó el PDF. Intenta de nuevo."));
    } finally {
      setBusy("");
    }
  };
  const specCount = Math.min(specSheets.length + specFromMaster.length, MAX_ATTACHMENTS);
  /** Quality's files as they are; the others made from the item master. Never prices. */
  const emailSpecs = async () => {
    setBusy("specs"); setErr("");
    try {
      const files = specSheets.slice(0, MAX_ATTACHMENTS).map(asAttachment);
      for (const p of specFromMaster.slice(0, MAX_ATTACHMENTS - files.length)) {
        const r = await masterSpecAttachment(p, lang);
        if ("error" in r) { setErr(r.error); return; }
        files.push(r);
      }
      openQuickEmail(person?.email ? [{ email: person.email, contactId: person.id, name: person.name }] : undefined, files);
    } catch {
      setErr(L("Couldn't make the spec sheets. Try again.", "No se crearon las fichas. Intenta de nuevo."));
    } finally {
      setBusy("");
    }
  };
  const first = person?.name.split(/\s+/)[0] ?? "";
  return (
    <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-white/95 px-4 py-3 shadow-[0_-4px_16px_rgba(0,0,0,0.06)] backdrop-blur" style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}>
      <button type="button" onClick={onClose} className="absolute right-3 top-2 flex items-center gap-1 rounded-full border border-line bg-white px-3 py-1 text-xs font-medium text-stone-700 shadow-sm hover:bg-stone-50" aria-label={L("Close the price list", "Cerrar la lista de precios")}>
        <X size={14} /> {L("Close", "Cerrar")}
      </button>
      <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-2 pr-24 text-sm">
        <span className="font-medium">{L(`${products.length} chosen`, `${products.length} elegidos`)}</span>
        <button type="button" onClick={onSelectShown} className="text-xs text-brand-700 underline">{L("Add all shown", "Agregar todos los visibles")}</button>
        {products.length > 0 && <button type="button" onClick={onClear} className="text-xs text-muted underline">{L("Clear", "Quitar")}</button>}
        <Select value={col} onChange={(e) => setCol(e.target.value as PriceColumn | "")} aria-label={L("Price for the client", "Precio para el cliente")} className={clsx("w-auto py-1.5 text-sm", !col && "border-amber-500")}>
          <option value="">{L("Which price? (pick one)", "¿Qué precio? (elige uno)")}</option>
          {PRICE_COLUMNS.map((c) => <option key={c} value={c}>{L(PRICE_COLUMN_LABEL[c].en, PRICE_COLUMN_LABEL[c].it)}</option>)}
        </Select>
        <ClientSuggest lang={lang} drop="up" value={forName} onChange={(v) => { setForName(v); setPerson(null); }} onPick={(h) => setPerson(h.kind === "contact" ? h : null)}
          placeholder={L("For (type a name: CRM suggests)", "Para (escribe un nombre: el CRM sugiere)")} className="w-56" />
        <Select value={sheetLang} onChange={(e) => setSheetLang(e.target.value as Lang)} aria-label={L("Language of the price list", "Idioma de la lista")} className="w-auto py-1.5 text-sm">
          <option value="en">English</option>
          <option value="it">Español</option>
        </Select>
        <div className="ml-auto flex flex-wrap gap-2">
          {specCount > 0 && (
            <Button variant="secondary" disabled={!!busy} onClick={emailSpecs}
              title={L("Spec sheets only, no prices", "Solo fichas técnicas, sin precios")}>
              <FileText size={15} /> {busy === "specs" ? L("Preparing…", "Preparando…") : L(`Email spec sheets (${specCount})`, `Enviar fichas técnicas (${specCount})`)}
            </Button>
          )}
          {person && (
            <Button variant="secondary" disabled={!!busy || !col || !products.length || !person.email} onClick={emailIt}
              title={person.email ? person.email : L("No email on this contact yet", "Este contacto no tiene correo")}>
              <Mail size={15} /> {busy === "email" ? L("Preparing email…", "Preparando el correo…") : L(`Email to ${first}`, `Enviar a ${first}`)}
            </Button>
          )}
          <Button disabled={!!busy || !col || !products.length} onClick={download}>
            <Download size={15} /> {busy === "pdf" ? L("Making PDF…", "Creando el PDF…") : L("Download PDF", "Descargar PDF")}
          </Button>
        </div>
        <p className="w-full text-[11px] text-muted">
          {!products.length ? L("Tick the products for this client.", "Selecciona los productos para este cliente.") : !col ? L("Pick the one price this client gets.", "Elige el único precio para este cliente.") : person && !person.email ? L(`${person.name} has no email in the CRM yet. Download the PDF, or add the email on their page.`, `${person.name} aún no tiene correo en el CRM. Descarga el PDF o agrega el correo en su ficha.`) : person ? L(`One page with logo, photos, product facts and only this price. "Email to ${first}" opens the email with the PDF already attached.`, `Logo, fotos, datos del producto y solo este precio. "Enviar a ${first}" abre el correo con el PDF ya adjunto.`) : L("One page with logo, photos, product facts and only this price. Status and the other prices stay internal. Pick a contact in \"For\" to email it from here, or attach the PDF to your email.", "Logo, fotos, datos del producto y solo este precio. El estado y otros precios quedan internos. Elige un contacto en \"Para\" para enviarlo desde aquí, o adjunta el PDF a tu correo.")}
          {err && <span className="ml-2 text-red-700">{err}</span>}
        </p>
      </div>
    </div>
  );
}

/** The item-master spec sheet of a product, made in the browser and put in the rep's attachments. */
async function masterSpecAttachment(p: Product, lang: Lang): Promise<Attachment | { error: string }> {
  const { buildSpecSheet, specFileName } = await import("@/lib/spec-sheet-pdf");
  const blob = await buildSpecSheet(p, "en");
  const name = specFileName(p);
  return uploadAttachment(new File([blob], name, { type: "application/pdf" }), name, lang);
}

/** A sales-folder file as an email attachment (a download button in the email). */
function asAttachment(f: SalesFile): Attachment {
  return { name: f.name, path: f.path, ...(f.size_bytes ? { size: f.size_bytes } : {}), ...(f.mime ? { mime: f.mime } : {}) };
}

/**
 * The product's spec sheet (quality department: photo, description, item #, case size and weight,
 * allergens, nutrition). Open, download, or put it in an email on its own: never any prices on it.
 * Managers add or replace it here; it is stored in the sales folder named "<item #> - <product> - spec sheet".
 */
function SpecSheetRow({ product: p, sheet, manager, lang }: { product: Product; sheet: SalesFile | null; manager: boolean; lang: Lang }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState("");
  const [pending, start] = useTransition();
  const upload = (file: File) => start(async () => {
    setMsg("");
    if (file.size > 20 * 1024 * 1024) { setMsg(L("That file is over 20 MB. Save a smaller PDF and try again.", "El archivo pasa de 20 MB. Guarda un PDF más liviano e intenta de nuevo.")); return; }
    const path = `spec_sheet/${Date.now()}-${safeFileName(file.name)}`;
    const { error } = await createClient().storage.from("sales-files").upload(path, file, { contentType: file.type || undefined });
    if (input.current) input.current.value = "";
    if (error) { setMsg(error.message); return; }
    const r = await registerFile(specSheetName(p), "spec_sheet", path, file.size, file.type || "application/pdf");
    if (r.error) { setMsg(r.error); return; }
    // Replace = the old file goes, so the email picker never offers an outdated sheet.
    if (sheet) await deleteFile(sheet.id);
    router.refresh();
  });
  const fromMaster = !sheet && hasSpec(p);
  const [making, setMaking] = useState<"" | "open" | "email">("");
  /** No file from quality: make the sheet from the item master (always the current facts). */
  const makeSheet = async (how: "open" | "email") => {
    setMaking(how); setMsg("");
    try {
      if (how === "email") {
        const r = await masterSpecAttachment(p, lang);
        if ("error" in r) { setMsg(r.error); return; }
        openQuickEmail(undefined, [r]);
        return;
      }
      const { buildSpecSheet, specFileName } = await import("@/lib/spec-sheet-pdf");
      const blob = await buildSpecSheet(p, "en");
      // A download works on every phone and browser (a new tab after a wait gets blocked as a pop-up).
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob); a.download = specFileName(p);
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
    } catch {
      setMsg(L("Couldn't make the spec sheet. Try again.", "No se creó la ficha. Intenta de nuevo."));
    } finally {
      setMaking("");
    }
  };
  if (!sheet && !fromMaster && !manager) return <p className="text-xs text-muted">{L("No spec sheet for this item yet.", "Aún no hay ficha técnica para este artículo.")}</p>;
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-white px-3 py-2">
      <FileText size={16} className="shrink-0 text-brand-600" />
      <span className="mr-auto text-sm font-medium">
        {sheet || fromMaster ? L("Spec sheet", "Ficha técnica") : L("No spec sheet yet", "Sin ficha técnica")}
        {fromMaster && <span className="block text-[11px] font-normal text-muted">{L("From the operations item master, always current. No prices.", "Desde el maestro de artículos, siempre actualizado. Sin precios.")}</span>}
      </span>
      {fromMaster && (
        <>
          <button type="button" disabled={!!making} onClick={() => makeSheet("open")} className="inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1.5 text-xs font-medium hover:bg-stone-50 disabled:opacity-50"><Download size={13} /> {making === "open" ? L("Making…", "Creando…") : L("Download", "Descargar")}</button>
          <button type="button" disabled={!!making} onClick={() => makeSheet("email")} className="inline-flex items-center gap-1 rounded-lg border border-brand-100 px-2.5 py-1.5 text-xs font-medium text-brand-700 hover:bg-brand-50 disabled:opacity-50" title={L("Only the spec sheet goes, no prices", "Sale solo la ficha, sin precios")}><Mail size={13} /> {making === "email" ? L("Preparing…", "Preparando…") : L("Email it", "Enviar")}</button>
        </>
      )}
      {sheet && (
        <>
          <a href={sheet.url ?? "#"} target="_blank" rel="noopener noreferrer" className="rounded-lg border border-line px-2.5 py-1.5 text-xs font-medium hover:bg-stone-50">{L("Open", "Abrir")}</a>
          <a href={sheet.downloadUrl ?? sheet.url ?? "#"} download={sheet.name} className="inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1.5 text-xs font-medium hover:bg-stone-50"><Download size={13} /> {L("Download", "Descargar")}</a>
          <button type="button" onClick={() => openQuickEmail(undefined, [asAttachment(sheet)])} className="inline-flex items-center gap-1 rounded-lg border border-brand-100 px-2.5 py-1.5 text-xs font-medium text-brand-700 hover:bg-brand-50" title={L("Only the spec sheet goes, no prices", "Sale solo la ficha, sin precios")}><Mail size={13} /> {L("Email it", "Enviar")}</button>
        </>
      )}
      {manager && (
        <>
          <button type="button" disabled={pending} onClick={() => input.current?.click()} className="inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1.5 text-xs font-medium hover:bg-stone-50 disabled:opacity-50"><Upload size={13} /> {pending ? L("Uploading…", "Cargando…") : sheet ? L("Replace", "Reemplazar") : fromMaster ? L("Use quality's file", "Usar archivo de calidad") : L("Add spec sheet", "Agregar ficha")}</button>
          <input ref={input} type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xlsx,.xls" className="hidden" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
        </>
      )}
      {msg && <p className="w-full text-xs text-red-700">{msg}</p>}
    </div>
  );
}

/** Managers: how many active products have a spec sheet, and the list of those still missing one. */
function SpecCoverage({ products, files, sheets, lang }: { products: Product[]; files: SalesFile[]; sheets: Map<string, SalesFile[]>; lang: Lang }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const active = products.filter((p) => p.active);
  // A product is covered by quality's file or by item master facts (the sheet is made from them).
  const covered = new Map<string, unknown[]>(sheets);
  for (const p of active) if (!covered.has(p.id) && hasSpec(p)) covered.set(p.id, [p.spec]);
  const missing = missingSpecSheets(active, covered);
  const fromMaster = active.filter((p) => !sheets.has(p.id) && hasSpec(p)).length;
  const synced = active.map((p) => p.spec?.synced_at).filter((d): d is string => !!d).sort().pop();
  const stray = unmatchedSpecSheets(products, files);
  const download = () => {
    const blob = new Blob(["\ufeff" + missingCsv(missing)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `spec-sheets-missing-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
  };
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2 rounded-2xl border border-line bg-white px-4 py-3 text-sm">
      <FileText size={16} className="text-brand-600" />
      <span className="mr-auto">
        <b>{L(`Spec sheets: ${active.length - missing.length} of ${active.length} products`, `Fichas técnicas: ${active.length - missing.length} de ${active.length} productos`)}</b>
        <span className="block text-xs text-muted">{L(`${active.length - missing.length - fromMaster} from quality's files, ${fromMaster} made from the item master${synced ? ` (synced from the company folder ${new Date(synced).toLocaleDateString("en-US", { month: "short", day: "numeric" })})` : ""}.`, `${active.length - missing.length - fromMaster} desde archivos, ${fromMaster} desde el maestro de artículos${synced ? ` (sincronizado desde la carpeta de la empresa el ${new Date(synced).toLocaleDateString("es-PE", { month: "short", day: "numeric" })})` : ""}.`)}</span>
        <span className="block text-xs text-muted">{L("Add files as \"Spec sheet\" with the item # in the name (e.g. \"PR0004 Parma.pdf\"): each lands on its product by itself. Or add one from the product.", "Agrega los archivos como \"Ficha técnica\" con el código en el nombre (ej. \"TOA-001 Golden Panic.pdf\"): cada uno va solo a su producto. O desde la ficha del producto.")}</span>
        {stray.length > 0 && <span className="block text-xs text-amber-800">{L(`No item code in the name, so not on any product: ${stray.map((f) => f.name).join(", ")}`, `Sin código en el nombre, así que en ningún producto: ${stray.map((f) => f.name).join(", ")}`)}</span>}
      </span>
      {missing.length > 0 && <Button size="sm" variant="secondary" onClick={download}><Download size={13} /> {L(`Missing list (${missing.length})`, `Lista de faltantes (${missing.length})`)}</Button>}
    </div>
  );
}
