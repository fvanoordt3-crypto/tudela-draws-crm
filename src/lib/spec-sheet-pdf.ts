/**
 * Spec sheet built from the operations item master (Product List Master Data), which the folder sync
 * keeps current (scripts/folder-sync). One page per item: logo, photo, item #, description, unit and
 * case facts, pallet, shelf life, UPC/GTIN, ingredients. NEVER prices, costs or internal status.
 * Allergens and nutrition are not in the item master, so the sheet says to ask for them instead of
 * guessing. A spec sheet file uploaded by quality (sales folder) wins over this one.
 * Built in the browser (free, nothing leaves the device until the rep emails it).
 */
import type { Product, ProductSpec } from "./catalog";
import type { Lang } from "./i18n";
import { toJpeg, toPng } from "./price-sheet";

type Txt = { en: string; it: string };
const T = {
  title: { en: "Product specification", it: "Ficha técnica del producto" },
  item: { en: "Item #", it: "Código" },
  product: { en: "Product", it: "Producto" },
  unit: { en: "Unit", it: "Unidades" },
  case: { en: "Case", it: "Caja" },
  pallet: { en: "Pallet", it: "Pallet" },
  codes: { en: "Codes & shelf life", it: "Códigos y vencimiento" },
  ingredients: { en: "Ingredients", it: "Materiales" },
  allergens: {
    en: "Allergen and nutrition information: please ask your Tudela Draws contact (from our quality department).",
    it: "Cuidados y detalles: pregunta a tu contacto de Tudela Draws.",
  },
  source: { en: "Data from the Tudela Draws item master", it: "Datos del maestro de artículos Tudela Draws" },
} as const;

export interface SpecLine { label: Txt; value: string }
export interface SpecSection { title: Txt; lines: SpecLine[] }

const n = (v: number | null | undefined, digits = 2) => (v == null || !Number.isFinite(Number(v)) ? null : String(Math.round(Number(v) * 10 ** digits) / 10 ** digits));
const lb = (v?: number | null) => (n(v) ? `${n(v)} lb` : null);
const oz = (v?: number | null) => (n(v) ? `${n(v)} oz` : null);
const tidyDims = (s?: string | null) => (s ? s.replace(/\s*[x×]\s*/gi, " × ").replace(/\s*inches?\b/i, "").trim() : null);

/** True when the item master gave this product enough to make a useful sheet. */
export function hasSpec(p: Pick<Product, "spec">): boolean {
  const s = p.spec;
  return !!s && !!(s.case_net_lb || s.case_dims_in || s.cases_per_pallet || s.ingredients);
}

/** The sections of the sheet, in order. Empty values are left out (never guessed). Pure, for tests. */
export function specSections(p: Pick<Product, "sku" | "name" | "description" | "origin" | "shelf_life" | "upc" | "gtin" | "unit_weight" | "units_per_case" | "case_net_lb" | "cases_per_pallet" | "spec">): SpecSection[] {
  const s: ProductSpec = p.spec ?? {};
  const line = (label: Txt, value: string | null | undefined): SpecLine | null => (value ? { label, value } : null);
  const keep = (lines: (SpecLine | null)[]) => lines.filter((l): l is SpecLine => !!l);
  const unitWt = oz(s.unit_net_oz) ?? lb(s.unit_weight_lb) ?? p.unit_weight ?? null;
  const shelf = s.shelf_life_days ? `${Math.round(s.shelf_life_days)} days` : p.shelf_life;
  const sections: SpecSection[] = [
    { title: T.product, lines: keep([
      line(T.item, p.sku),
      line({ en: "Origin", it: "Origen" }, s.origin ?? p.origin ?? null),
    ]) },
    { title: T.unit, lines: keep([
      line({ en: "Net weight", it: "Peso neto" }, unitWt),
      line({ en: "Gross weight", it: "Peso bruto" }, oz(s.unit_gross_oz)),
      line({ en: "Pack size (in)", it: "Medidas del empaque (cm)" }, tidyDims(s.unit_size_in)),
    ]) },
    { title: T.case, lines: keep([
      line({ en: "Units per case", it: "Unidades por caja" }, n(s.units_per_case ?? p.units_per_case, 0)),
      line({ en: "Net weight", it: "Peso neto" }, lb(s.case_net_lb ?? p.case_net_lb)),
      line({ en: "Gross weight", it: "Peso bruto" }, lb(s.case_gross_lb)),
      line({ en: "Dimensions L × W × H (in)", it: "Dimensiones L × A × H (in)" }, tidyDims(s.case_dims_in)),
      line({ en: "Dimensions L × W × H (cm)", it: "Dimensiones L × A × H (cm)" }, tidyDims(s.case_dims_cm)),
    ]) },
    { title: T.pallet, lines: keep([
      line({ en: "Cases per layer (Ti)", it: "Cajas por capa (Ti)" }, n(s.ti, 0)),
      line({ en: "Layers (Hi)", it: "Capas (Hi)" }, n(s.hi, 0)),
      line({ en: "Cases per pallet", it: "Cajas por pallet" }, n(s.cases_per_pallet ?? p.cases_per_pallet, 0)),
      line({ en: "Net weight", it: "Peso neto" }, lb(s.pallet_net_lb)),
      line({ en: "Gross weight", it: "Peso bruto" }, lb(s.pallet_gross_lb)),
    ]) },
    { title: T.codes, lines: keep([
      line({ en: "UPC (unit)", it: "Código de barras (unidad)" }, s.upc ?? p.upc),
      line({ en: "GTIN-14 (case)", it: "GTIN-14 (caja)" }, s.gtin ?? p.gtin ?? null),
      line({ en: "Shelf life", it: "Vencimiento" }, shelf),
    ]) },
  ];
  return sections.filter((x) => x.lines.length);
}

export function specFileName(p: Pick<Product, "sku" | "name">): string {
  const name = p.name.replace(/[^\w &.'-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 50);
  return `${[p.sku, name].filter(Boolean).join(" - ")} - spec sheet.pdf`;
}

const RED: [number, number, number] = [224, 56, 33];

/** The PDF (browser only). */
export async function buildSpecSheet(p: Product, lang: Lang = "en"): Promise<Blob> {
  const { jsPDF } = await import("jspdf");
  const L = (x: Txt) => x[lang === "it" ? "it" : "en"];
  const doc = new jsPDF({ unit: "pt", format: "letter" });
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), M = 40;
  const [logo, photo] = await Promise.all([toPng("/tudela-logo-white.png"), p.image_url ? toJpeg(p.image_url, 480) : Promise.resolve(null)]);

  doc.setFillColor(...RED); doc.rect(0, 0, W, 78, "F");
  if (logo) { const h = 46; doc.addImage(logo.data, "PNG", M, 16, (logo.w / logo.h) * h, h); }
  else { doc.setTextColor(255); doc.setFont("helvetica", "bold"); doc.setFontSize(24); doc.text("TUDELA DRAWS", M, 48); }
  doc.setTextColor(255); doc.setFont("helvetica", "bold"); doc.setFontSize(15);
  doc.text(L(T.title), W - M, 36, { align: "right" });
  doc.setFont("helvetica", "normal"); doc.setFontSize(10);
  if (p.sku) doc.text(`${L(T.item)} ${p.sku}`, W - M, 54, { align: "right" });

  // Photo left, name + description right.
  let y = 104;
  const IMG = 170;
  if (photo) doc.addImage(photo, "JPEG", M, y, IMG, IMG);
  else {
    doc.setDrawColor(251, 227, 225); doc.setFillColor(253, 243, 242); doc.roundedRect(M, y, IMG, IMG, 8, 8, "FD");
    doc.setTextColor(...RED); doc.setFont("times", "bold"); doc.setFontSize(64); doc.text("M", M + IMG / 2, y + IMG / 2 + 22, { align: "center" });
  }
  const x = M + IMG + 20, tw = W - M - x;
  doc.setTextColor(20); doc.setFont("helvetica", "bold"); doc.setFontSize(17);
  const title = doc.splitTextToSize(p.name, tw).slice(0, 3) as string[];
  doc.text(title, x, y + 16);
  let ty = y + 16 + title.length * 20;
  if (p.brand) { doc.setFont("helvetica", "normal"); doc.setFontSize(10); doc.setTextColor(...RED); doc.text(p.brand, x, ty); ty += 16; }
  if (p.description) {
    doc.setFont("helvetica", "normal"); doc.setFontSize(9.5); doc.setTextColor(70);
    const lines = doc.splitTextToSize(p.description.replace(/\s+/g, " "), tw) as string[];
    const room = Math.max(1, Math.floor((y + IMG - ty) / 12.5));
    doc.text(lines.slice(0, room), x, ty + 4);
  }
  y += IMG + 26;

  // Facts in two columns of boxes.
  const sections = specSections(p);
  const colW = (W - 2 * M - 16) / 2, rowH = 15;
  const heights = sections.map((s) => 24 + s.lines.length * rowH + 6);
  let left = y, right = y;
  sections.forEach((s, i) => {
    const onLeft = left <= right;
    const bx = onLeft ? M : M + colW + 16, by = onLeft ? left : right;
    doc.setDrawColor(230); doc.setFillColor(250, 248, 246); doc.roundedRect(bx, by, colW, heights[i], 6, 6, "FD");
    doc.setFont("helvetica", "bold"); doc.setFontSize(10); doc.setTextColor(...RED);
    doc.text(L(s.title), bx + 10, by + 16);
    s.lines.forEach((l, k) => {
      const ly = by + 32 + k * rowH;
      doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(100);
      doc.text(L(l.label), bx + 10, ly);
      doc.setTextColor(20); doc.setFont("helvetica", "bold");
      doc.text(doc.splitTextToSize(l.value, colW / 2 - 10)[0] as string, bx + colW - 10, ly, { align: "right" });
    });
    if (onLeft) left += heights[i] + 12; else right += heights[i] + 12;
  });
  y = Math.max(left, right) + 4;

  const ingr = p.spec?.ingredients?.replace(/^\s*ingredients\s*:\s*/i, "").replace(/\s+/g, " ").trim();
  if (ingr) {
    doc.setFont("helvetica", "bold"); doc.setFontSize(10); doc.setTextColor(...RED);
    doc.text(L(T.ingredients), M, y + 10);
    doc.setFont("helvetica", "normal"); doc.setFontSize(9.5); doc.setTextColor(40);
    const lines = doc.splitTextToSize(ingr, W - 2 * M) as string[];
    doc.text(lines.slice(0, 8), M, y + 26);
    y += 26 + Math.min(lines.length, 8) * 12;
  }
  doc.setFont("helvetica", "italic"); doc.setFontSize(8.5); doc.setTextColor(110);
  doc.text(doc.splitTextToSize(L(T.allergens), W - 2 * M) as string[], M, Math.min(y + 18, H - 80));

  const synced = p.spec?.synced_at ? new Date(p.spec.synced_at) : null;
  doc.setDrawColor(220); doc.line(M, H - 50, W - M, H - 50);
  doc.setFont("helvetica", "normal"); doc.setFontSize(7.5); doc.setTextColor(110);
  doc.text(`Tudela Draws BTF · Lima, Perú · @tudeladraws · +51 969 552 538`, M, H - 34);
  doc.text(`${L(T.source)}${synced ? ` · ${synced.toLocaleDateString(lang === "it" ? "es-PE" : "en-US", { year: "numeric", month: "short", day: "numeric" })}` : ""}`, W - M, H - 34, { align: "right" });
  return doc.output("blob");
}
