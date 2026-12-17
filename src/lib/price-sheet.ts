/**
 * A rep's own price list for a client: the products they ticked, with photo and product facts,
 * and ONE price column. Internal fields (status, notes, the other three prices, promo) never go on it.
 * Built in the browser (free, nothing leaves the device) as a PDF the rep downloads or attaches to an email.
 */
import { priceUnit, priceValue, usd2, type Product } from "./catalog";
import { BRAND_LABEL, FORMAT_LABEL, brandLineOf, compareByFormatThenSku, formatOf } from "./catalog-format";
import { BUYER_LABEL, PRICE_COLUMN_LABEL, SHORT_PRICE_LABEL, buyerOf, type PriceColumn } from "./price-list";
import type { Lang } from "./i18n";

export interface SheetRow {
  sku: string;
  name: string;
  line: string;
  facts: string[];
  /** First (or only) price, kept for the one-price list. */
  price: string;
  per: string;
  /** Every price column on the sheet, in order. */
  prices: { label: string; price: string; per: string }[];
  image_url: string | null;
}

/** Prices the rep proposes for this quote, by product id and column. They win over the catalog; nothing is written back. */
export type ProposedPrices = Record<string, Partial<Record<PriceColumn, number | null>>>;

export interface SheetOptions {
  /** One price (catalog page) or FOB + delivered for one buyer (email quote). */
  column: PriceColumn | PriceColumn[];
  /** The rep's proposed prices for this quote. */
  proposed?: ProposedPrices;
  lang: Lang;
  /** "Prepared for …" (customer name), optional. */
  customer?: string;
  /** Rep's name and email for the footer. */
  rep?: { name: string; email: string };
  date?: Date;
}

const T = {
  title: { en: "Price list", it: "Lista de precios" },
  for: { en: "Prepared for", it: "Preparado para" },
  item: { en: "Item #", it: "Código" },
  case: { en: "case", it: "unidad" },
  units: { en: "units/case", it: "unidades/caja" },
  pallet: { en: "cases/pallet", it: "cajas/pallet" },
  shelf: { en: "Shelf life", it: "Vencimiento" },
  contact: { en: "Your contact", it: "Tu contacto" },
  note: {
    en: "Prices in US dollars, per lb for bulk and catch-weight items, per case for pre-sliced. Valid on the date above and subject to change.",
    it: "Precios en soles (S/), por unidad. Válidos a la fecha indicada, sujetos a cambios.",
  },
  page: { en: "Page", it: "Página" },
  terms: {
    en: "FOB pick-up: you collect from our warehouse in Vineland, NJ. Delivered: we deliver to your door.",
    it: "Recojo: recoges en nuestro punto en Lima. Delivery: te lo enviamos.",
  },
} as const;

const colsOf = (c: PriceColumn | PriceColumn[]) => (Array.isArray(c) ? c : [c]);
/** "Distributor FOB" for one price, "Distributor" when the sheet shows FOB and delivered. */
export function sheetLabel(c: PriceColumn | PriceColumn[], lang: Lang): string {
  const cols = colsOf(c);
  return cols.length === 1 ? PRICE_COLUMN_LABEL[cols[0]][lang] : BUYER_LABEL[buyerOf(cols[0])][lang];
}

/** The rows that go to the client: one price only, nothing internal. Sorted by format, then item code. */
export function sheetRows(products: Product[], column: PriceColumn | PriceColumn[], lang: Lang, proposed: ProposedPrices = {}): SheetRow[] {
  const L = (x: { en: string; it: string }) => x[lang];
  const cols = colsOf(column);
  return [...products].sort(compareByFormatThenSku).map((p) => {
    const unit = priceUnit(p);
    const facts = [
      p.unit_weight && p.units_per_case ? `${p.units_per_case} × ${p.unit_weight}` : p.pack_size,
      p.case_net_lb ? `${Number(p.case_net_lb)} lb ${L(T.case)}` : null,
      p.cases_per_pallet ? `${p.cases_per_pallet} ${L(T.pallet)}` : null,
      p.shelf_life ? `${L(T.shelf)}: ${p.shelf_life}` : null,
      p.upc ? `UPC ${p.upc}` : null,
    ].filter((x): x is string => !!x);
    const prices = cols.map((c) => {
      const v = priceValue(proposed[p.id]?.[c]) ?? priceValue(p[c]);
      return {
        label: cols.length > 1 ? L(SHORT_PRICE_LABEL[c]) : L(PRICE_COLUMN_LABEL[c]),
        price: v == null ? (lang === "it" ? "A pedido" : "On request") : usd2(v),
        per: v == null ? "" : `/ ${unit === "case" ? L(T.case) : unit}`,
      };
    });
    return {
      sku: p.sku ?? "",
      name: p.name,
      line: [L(BRAND_LABEL[brandLineOf(p)]), L(FORMAT_LABEL[formatOf(p)]), p.origin && !/sliced/i.test(p.origin) ? p.origin : null].filter(Boolean).join(" · "),
      facts,
      price: prices[0].price,
      per: prices[0].per,
      prices,
      image_url: p.image_url ?? null,
    };
  });
}

export function sheetFileName(column: PriceColumn | PriceColumn[], customer: string | undefined, date = new Date()): string {
  const day = date.toISOString().slice(0, 10);
  const who = (customer ?? "").replace(/[^\w &.-]+/g, "").trim().slice(0, 40);
  return `Tudela Draws price list - ${sheetLabel(column, "en")}${who ? ` - ${who}` : ""} - ${day}.pdf`;
}

/** Any image the browser can show (webp too) as a JPEG data URL jsPDF can embed, fit in a white square. */
export async function toJpeg(url: string, size = 240): Promise<string | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const bmp = await createImageBitmap(await res.blob());
    const c = document.createElement("canvas");
    c.width = size; c.height = size;
    const g = c.getContext("2d");
    if (!g) return null;
    g.fillStyle = "#fff"; g.fillRect(0, 0, size, size);
    const k = Math.min(size / bmp.width, size / bmp.height);
    g.drawImage(bmp, (size - bmp.width * k) / 2, (size - bmp.height * k) / 2, bmp.width * k, bmp.height * k);
    return c.toDataURL("image/jpeg", 0.85);
  } catch {
    return null;
  }
}

export async function toPng(url: string): Promise<{ data: string; w: number; h: number } | null> {
  try {
    const bmp = await createImageBitmap(await (await fetch(url)).blob());
    const c = document.createElement("canvas");
    c.width = bmp.width; c.height = bmp.height;
    c.getContext("2d")?.drawImage(bmp, 0, 0);
    return { data: c.toDataURL("image/png"), w: bmp.width, h: bmp.height };
  } catch {
    return null;
  }
}

const RED: [number, number, number] = [224, 56, 33];

/** The PDF itself (browser only). */
export async function buildPriceSheet(products: Product[], o: SheetOptions): Promise<Blob> {
  const { jsPDF } = await import("jspdf");
  const L = (x: { en: string; it: string }) => x[o.lang];
  const rows = sheetRows(products, o.column, o.lang, o.proposed);
  const multi = colsOf(o.column).length > 1;
  const date = o.date ?? new Date();
  const doc = new jsPDF({ unit: "pt", format: "letter" });
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), M = 40;
  const [logo, ...photos] = await Promise.all([toPng("/tudela-logo-white.png"), ...rows.map((r) => (r.image_url ? toJpeg(r.image_url) : Promise.resolve(null)))]);
  const dateText = date.toLocaleDateString(o.lang === "it" ? "es-PE" : "en-US", { year: "numeric", month: "long", day: "numeric" });

  const header = () => {
    doc.setFillColor(...RED);
    doc.rect(0, 0, W, 78, "F");
    if (logo) { const h = 46; doc.addImage(logo.data, "PNG", M, 16, (logo.w / logo.h) * h, h); }
    else { doc.setTextColor(255); doc.setFont("helvetica", "bold"); doc.setFontSize(24); doc.text("TUDELA DRAWS", M, 48); }
    doc.setTextColor(255);
    doc.setFont("helvetica", "bold"); doc.setFontSize(15);
    doc.text(`${L(T.title)} · ${sheetLabel(o.column, o.lang)}`, W - M, 36, { align: "right" });
    doc.setFont("helvetica", "normal"); doc.setFontSize(10);
    doc.text(dateText, W - M, 54, { align: "right" });
    let y = 100;
    if (o.customer) {
      doc.setTextColor(90); doc.setFontSize(10);
      doc.text(`${L(T.for)}: `, M, y);
      doc.setTextColor(20); doc.setFont("helvetica", "bold");
      doc.text(o.customer, M + doc.getTextWidth(`${L(T.for)}: `), y);
      doc.setFont("helvetica", "normal");
      y += 18;
    }
    if (multi) {
      doc.setTextColor(110); doc.setFontSize(8.5);
      doc.text(L(T.terms), M, y);
      y += 16;
    }
    return y;
  };
  const footer = (page: number, pages: number) => {
    doc.setDrawColor(220); doc.line(M, H - 58, W - M, H - 58);
    doc.setFontSize(7.5); doc.setTextColor(110);
    doc.text(doc.splitTextToSize(L(T.note), W - 2 * M), M, H - 46);
    const who = o.rep ? `${L(T.contact)}: ${o.rep.name}${o.rep.email ? ` · ${o.rep.email}` : ""}   ·   ` : "";
    doc.text(`${who}Tudela Draws BTF · Lima, Perú · @tudeladraws · +51 969 552 538`, M, H - 24);
    doc.text(`${L(T.page)} ${page}/${pages}`, W - M, H - 24, { align: "right" });
  };

  const ROW = 92, IMG = 72;
  let y = header();
  rows.forEach((r, i) => {
    if (y + ROW > H - 66) { doc.addPage(); y = header(); }
    const photo = photos[i];
    if (photo) doc.addImage(photo, "JPEG", M, y, IMG, IMG);
    else {
      // No photo yet: a clean branded tile instead of an empty box.
      doc.setDrawColor(251, 227, 225); doc.setFillColor(253, 243, 242); doc.roundedRect(M, y, IMG, IMG, 6, 6, "FD");
      doc.setTextColor(...RED); doc.setFont("times", "bold"); doc.setFontSize(30); doc.text("M", M + IMG / 2, y + IMG / 2 + 10, { align: "center" });
    }
    const x = M + IMG + 14, priceW = multi ? 150 : 120, textW = W - M - priceW - x;
    doc.setTextColor(20); doc.setFont("helvetica", "bold"); doc.setFontSize(11.5);
    const name = doc.splitTextToSize(r.name, textW).slice(0, 2) as string[];
    doc.text(name, x, y + 13);
    let ty = y + 13 + name.length * 14;
    doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(...RED);
    doc.text([r.sku && `${L(T.item)} ${r.sku}`, r.line].filter(Boolean).join("  ·  "), x, ty);
    ty += 13;
    doc.setTextColor(80); doc.setFontSize(8.5);
    const facts = doc.splitTextToSize(r.facts.join("  ·  "), textW).slice(0, 2) as string[];
    doc.text(facts, x, ty);
    if (!multi) {
      doc.setTextColor(20); doc.setFont("helvetica", "bold"); doc.setFontSize(16);
      doc.text(r.price, W - M, y + 26, { align: "right" });
      doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(110);
      if (r.per) doc.text(r.per, W - M, y + 40, { align: "right" });
    } else {
      // FOB pick-up and delivered stacked: small label, then the price with its unit.
      r.prices.forEach((pr, k) => {
        const py = y + 10 + k * 34;
        doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(110);
        doc.text(pr.label, W - M, py, { align: "right" });
        doc.setFontSize(9);
        const perW = pr.per ? doc.getTextWidth(pr.per) + 3 : 0;
        if (pr.per) doc.text(pr.per, W - M, py + 16, { align: "right" });
        doc.setTextColor(20); doc.setFont("helvetica", "bold"); doc.setFontSize(14);
        doc.text(pr.price, W - M - perW, py + 16, { align: "right" });
      });
    }
    doc.setDrawColor(235); doc.line(M, y + IMG + 10, W - M, y + IMG + 10);
    y += ROW;
  });
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) { doc.setPage(p); footer(p, pages); }
  return doc.output("blob");
}
