import { dtf, nf } from "@/lib/intl-cache";
/**
 * Download any dashboard block as a report: Excel for working with the numbers, PDF for printing or sending.
 * Everything is built in the browser from what is already on screen, so a rep's file holds exactly what
 * that rep can see (the database already limited it), and the free Workers plan does no extra work.
 * Every file starts with a title, the date it was made and the filters in effect.
 */
import type { Lang } from "./i18n";
import { chartHeight, chartPng, chartsFor, type ReportChart, type ResolvedChart } from "./report-charts";
export type { ReportChart } from "./report-charts";

export type Cell = string | number | null | undefined;
export interface ReportColumn {
  label: string;
  /** right-aligned number; "money" also gets a $ format in Excel */
  kind?: "text" | "num" | "money" | "pct";
  width?: number;
}
export interface ReportSheet {
  /** Sheet tab and section heading. */
  name: string;
  columns: ReportColumn[];
  rows: Cell[][];
  /** Optional totals row, shown bold at the bottom. */
  totals?: Cell[];
  /** Optional one-line explanation under the heading (what the section means). */
  note?: string;
  /** Charts drawn above the table (PDF) and beside it (Excel). Leave out for an automatic one; `false` for none. */
  charts?: ReportChart[] | false;
  /** A short "Measure / Value" list: drawn as figure boxes in the PDF instead of a table. */
  tiles?: boolean;
}
/** A headline figure shown as a box at the top of the PDF (and on a Summary sheet in Excel). */
export interface ReportFigure {
  label: string;
  value: string;
  hint?: string;
}
export interface Report {
  title: string;
  /** file name without the date or extension, e.g. "map-by-state" */
  file: string;
  /** Filters in effect, one plain phrase each. Empty = none. */
  filters: string[];
  sheets: ReportSheet[];
  /** Optional headline figures, shown first. */
  summary?: ReportFigure[];
}

const L = (lang: Lang, en: string, it: string) => (lang === "it" ? it : en);

/** "map-by-state-2026-12-11.xlsx": safe characters only, with today's date. */
export function reportFileName(r: Pick<Report, "file">, ext: "xlsx" | "pdf", now = new Date()): string {
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const base = r.file.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "report";
  return `${base}-${day}.${ext}`;
}

/** The lines that open every file: title, when it was made, the filters in effect. */
export function reportHeader(r: Report, lang: Lang, now = new Date()): string[] {
  const when = dtf(lang === "it" ? "es-PE" : "en-US", { dateStyle: "long", timeStyle: "short" }).format(now);
  return [
    r.title,
    `${L(lang, "Descargado", "Scaricato")}: ${when}`,
    `${L(lang, "Filtros", "Filtri")}: ${r.filters.filter(Boolean).length ? r.filters.filter(Boolean).join(" · ") : L(lang, "ninguno", "nessuno")}`,
  ];
}

/** Merge several reports (one per block) into one file with a sheet per block. */
export function combineReports(title: string, file: string, parts: Report[]): Report {
  const filters = [...new Set(parts.flatMap((p) => p.filters))];
  const used = new Set<string>();
  const sheets = parts.flatMap((p) => p.sheets.map((s) => {
    let name = s.name.slice(0, 31), i = 2;
    while (used.has(name)) name = `${s.name.slice(0, 28)} ${i++}`;
    used.add(name);
    return { ...s, name };
  }));
  const summary = parts.flatMap((p) => p.summary ?? []);
  return { title, file, filters, sheets, ...(summary.length ? { summary } : {}) };
}

/** Excel sheet names: max 31 characters, none of : \ / ? * [ ] */
export function sheetName(name: string): string {
  return name.replace(/[:\\/?*[\]]/g, " ").replace(/\s+/g, " ").trim().slice(0, 31) || "Sheet";
}

const isNum = (c: ReportColumn) => c.kind === "num" || c.kind === "money" || c.kind === "pct";

/** Tudela Draws colours used across every file. */
const BRAND = "#095a61", BRAND_MID = "#0b717a", INK = "#191919", INK2 = "#666666", ZEBRA = "#faf8f6", RULE = "#e7e2dc", TOTAL_BG = "#f4efe9";
const argb = (hex: string) => `FF${hex.slice(1).toUpperCase()}`;
const rgb = (hex: string): [number, number, number] => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];

/** A short "Measure / Value" list reads better as figure boxes than as a two-column table. */
export function isTileSheet(s: ReportSheet): boolean {
  if (s.tiles) return true;
  return s.columns.length === 2 && !isNum(s.columns[0]) && isNum(s.columns[1]) && s.rows.length > 0 && s.rows.length <= 8
    && /^(measure|misura|what|cosa)$/i.test(s.columns[0].label.trim());
}

/** Figures for a tile sheet: "Won ($)" becomes $12,500, "Win rate (%)" becomes 35%. */
export function sheetFigures(s: ReportSheet, lang: Lang): ReportFigure[] {
  return s.rows.filter((r) => r[0] !== null && r[0] !== undefined && r[0] !== "").map((r) => {
    let label = String(r[0]);
    const money = /\(\$\)|\$\s*$/.test(label) || s.columns[1].kind === "money";
    const pct = /\(%\)/.test(label) || s.columns[1].kind === "pct";
    label = label.replace(/\s*\((\$|%)\)/, "");
    const kind: ReportColumn["kind"] = money ? "money" : pct ? "pct" : "num";
    return { label, value: fmtCell(r[1], { label, kind }, lang) || "–" };
  });
}

const DEFAULT_LOGO = "/tudela-logo-white.png";
/** The white logo for the red band, read once per download (the browser has it cached already). */
async function loadLogo(src = DEFAULT_LOGO): Promise<string | null> {
  if (typeof window === "undefined" || typeof fetch !== "function") return null;
  try {
    const res = await fetch(src);
    if (!res.ok) return null;
    const blob = await res.blob();
    return await new Promise<string | null>((ok) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result)); fr.onerror = () => ok(null); fr.readAsDataURL(blob); });
  } catch {
    return null;
  }
}

const numFmt = (c: ReportColumn, rows: Cell[][], i: number) => {
  if (c.kind === "money") return '"$"#,##0';
  if (c.kind === "pct") return '0"%"';
  const whole = rows.slice(0, 500).every((r) => typeof r[i] !== "number" || Number.isInteger(r[i]));
  return whole ? "#,##0" : "#,##0.0";
};

export async function buildXlsx(r: Report, lang: Lang): Promise<Blob> {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = "Tudela Draws CRM";
  wb.created = new Date();
  const head = reportHeader(r, lang);
  const seen = new Set<string>();
  const title = (ws: import("exceljs").Worksheet, text: string, span: number) => {
    ws.mergeCells(1, 1, 1, span);
    const c = ws.getCell(1, 1);
    c.value = text;
    c.font = { bold: true, size: 15, color: { argb: "FFFFFFFF" } };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: argb(BRAND) } };
    c.alignment = { vertical: "middle", horizontal: "left", indent: 1 };
    ws.getRow(1).height = 30;
    for (const [n, t] of [[2, head[1]], [3, head[2]]] as const) {
      ws.mergeCells(n, 1, n, span);
      const x = ws.getCell(n, 1); x.value = t; x.font = { size: 9, color: { argb: "FF6B6B6B" } }; x.alignment = { horizontal: "left", indent: 1 };
    }
  };
  const putCharts = (ws: import("exceljs").Worksheet, charts: ResolvedChart[], col: number, row: number) => {
    for (const c of charts) {
      const w = 470, h = chartHeight(c, w), png = chartPng(c, w, h, 2);
      if (!png) continue;
      const cap = ws.getCell(row + 1, col + 1);
      cap.value = c.title; cap.font = { bold: true, size: 10, color: { argb: "FF444444" } };
      const id = wb.addImage({ base64: png, extension: "png" });
      ws.addImage(id, { tl: { col, row: row + 1 }, ext: { width: w * 1.25, height: h * 1.25 } });
      row += Math.ceil((h * 1.25) / 20) + 3;
    }
  };

  if (r.summary?.length) {
    const ws = wb.addWorksheet(sheetName(L(lang, "Resumen", "Sintesi")), { properties: { tabColor: { argb: argb(BRAND) } } });
    seen.add(sheetName(L(lang, "Resumen", "Sintesi")).toLowerCase());
    title(ws, head[0], 4);
    let n = 5;
    for (const f of r.summary) {
      const row = ws.getRow(n++);
      row.values = [f.label, f.value, f.hint ?? ""];
      row.height = 24;
      row.getCell(1).font = { bold: true, color: { argb: "FF444444" } };
      row.getCell(2).font = { bold: true, size: 14, color: { argb: argb(BRAND) } };
      row.getCell(3).font = { size: 9, color: { argb: "FF6B6B6B" } };
      row.eachCell((cell, col) => { cell.alignment = { vertical: "middle", ...(col === 2 ? { horizontal: "right" } : {}) }; cell.border = { bottom: { style: "thin", color: { argb: argb(RULE) } } }; });
    }
    ws.getColumn(1).width = Math.min(50, Math.max(18, ...r.summary.map((f) => f.label.length + 4)));
    ws.getColumn(2).width = Math.max(14, ...r.summary.map((f) => f.value.length + 4));
    ws.getColumn(3).width = 50;
  }
  for (const s of r.sheets) {
    let name = sheetName(s.name), i = 2;
    while (seen.has(name.toLowerCase())) name = `${sheetName(s.name).slice(0, 28)} ${i++}`;
    seen.add(name.toLowerCase());
    const ws = wb.addWorksheet(name);
    const span = Math.max(s.columns.length, 6);
    title(ws, head[0] + (r.sheets.length > 1 ? ` · ${s.name}` : ""), span);
    ws.mergeCells(4, 1, 4, span);
    const note = ws.getCell(4, 1); note.value = s.note ?? ""; note.font = { italic: true, size: 9, color: { argb: "FF6B6B6B" } }; note.alignment = { horizontal: "left", indent: 1, wrapText: true };
    const hr = ws.getRow(5);
    hr.values = s.columns.map((c) => c.label);
    hr.height = 22;
    hr.eachCell((cell, n) => {
      cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: argb(BRAND_MID) } };
      cell.alignment = { vertical: "middle", horizontal: isNum(s.columns[n - 1]) ? "right" : "left", wrapText: true };
    });
    s.rows.forEach((row, k) => {
      const x = ws.addRow(row.map((v) => (v === undefined ? null : v)));
      x.eachCell({ includeEmpty: true }, (cell, n) => {
        if (n > s.columns.length) return;
        if (k % 2 === 1) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: argb(ZEBRA) } };
        cell.border = { bottom: { style: "hair", color: { argb: argb(RULE) } } };
      });
    });
    if (s.totals) {
      const x = ws.addRow(s.totals.map((v) => (v === undefined ? null : v)));
      x.font = { bold: true };
      x.eachCell({ includeEmpty: true }, (cell, n) => {
        if (n > s.columns.length) return;
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: argb(TOTAL_BG) } };
        cell.border = { top: { style: "medium", color: { argb: argb(BRAND_MID) } } };
      });
    }
    s.columns.forEach((c, i) => {
      const col = ws.getColumn(i + 1);
      const longest = Math.max(c.label.length * 0.9, ...s.rows.slice(0, 500).map((row) => String(row[i] ?? "").length));
      col.width = c.width ?? Math.min(55, Math.max(10, longest + 3));
      if (isNum(c)) {
        const fmt = numFmt(c, s.rows, i);
        for (let n = 6; n <= ws.rowCount; n++) { const cell = ws.getCell(n, i + 1); cell.numFmt = fmt; cell.alignment = { horizontal: "right" }; }
      }
    });
    if (s.rows.length) ws.autoFilter = { from: { row: 5, column: 1 }, to: { row: 5 + s.rows.length, column: s.columns.length } };
    ws.views = [{ state: "frozen", ySplit: 5, showGridLines: false }];
    ws.pageSetup = { orientation: s.columns.length > 6 ? "landscape" : "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 } };
    ws.headerFooter = { oddFooter: `&L&8Tudela Draws CRM&R&8&P / &N` };
    putCharts(ws, chartsFor(s, lang === "it" ? "it" : "en"), s.columns.length + 1, 4);
  }
  if (!r.sheets.length) wb.addWorksheet("Report").addRow([head[0]]);
  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

const fmtCell = (v: Cell, c: ReportColumn, lang: Lang): string => {
  if (v === null || v === undefined || v === "") return "";
  if (typeof v === "number") {
    const n = nf(lang === "it" ? "es-PE" : "en-US", { maximumFractionDigits: c.kind === "money" ? 0 : c.kind === "num" && !Number.isInteger(v) ? 1 : 2 }).format(v);
    return c.kind === "money" ? `S/ ${n}` : c.kind === "pct" ? `${n}%` : n;
  }
  return v;
};

export interface PdfOptions {
  /** PNG data URL of the white logo; read from the site when left out. Pass null for none. */
  logo?: string | null;
  now?: Date;
}

export async function buildPdf(r: Report, lang: Lang, opts: PdfOptions = {}): Promise<Blob> {
  const { jsPDF } = await import("jspdf");
  const logo = opts.logo === undefined ? await loadLogo() : opts.logo;
  const now = opts.now ?? new Date();
  const wide = r.sheets.some((s) => !isTileSheet(s) && s.columns.length > 6);
  const doc = new jsPDF({ orientation: wide ? "landscape" : "portrait", unit: "pt", format: "letter", compress: true });
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
  const M = 40, BOTTOM = H - 44, lineH = 16;
  const CW = W - 2 * M;
  const head = reportHeader(r, lang, now);
  const it = lang === "it" ? "it" : "en";
  let y = M;
  const fill = (hex: string) => doc.setFillColor(...rgb(hex));
  const ink = (hex: string) => doc.setTextColor(...rgb(hex));
  const draw = (hex: string) => doc.setDrawColor(...rgb(hex));

  // Later pages: a slim running header.
  const newPage = () => {
    doc.addPage(); y = 50;
    doc.setFont("helvetica", "bold"); doc.setFontSize(8); ink(BRAND); doc.text("TUDELA DRAWS CRM", M, 28);
    const w0 = doc.getTextWidth("TUDELA DRAWS CRM  ");
    doc.setFont("helvetica", "normal"); ink(INK2); doc.text(doc.splitTextToSize(head[0], CW - w0)[0] as string, M + w0, 28);
    draw(BRAND_MID); doc.setLineWidth(0.8); doc.line(M, 34, W - M, 34);
  };
  const ensure = (h: number) => { if (y + h > BOTTOM) { newPage(); return true; } return false; };

  // ---- First page: red band with logo, title and date, then the Italian stripe and the filters.
  const bandH = 96;
  fill(BRAND); doc.rect(0, 0, W, bandH, "F");
  if (logo) { try { doc.addImage(logo, "PNG", M, 18, 88, 28, undefined, "FAST"); } catch { /* no logo: title alone */ } }
  else { doc.setFont("helvetica", "bold"); doc.setFontSize(12); ink("#ffffff"); doc.text("TUDELA DRAWS CRM", M, 36); }
  doc.setFont("helvetica", "normal"); doc.setFontSize(8.5); doc.setTextColor(245, 220, 218);
  doc.text(head[1], W - M, 30, { align: "right" });
  doc.setFont("helvetica", "bold"); doc.setFontSize(19); ink("#ffffff");
  const titleLines = doc.splitTextToSize(head[0], CW) as string[];
  doc.text(titleLines[0], M, 76);
  const stripe = W / 3;
  doc.setFillColor(0, 146, 70); doc.rect(0, bandH, stripe, 3.5, "F");
  doc.setFillColor(244, 241, 237); doc.rect(stripe, bandH, stripe, 3.5, "F");
  doc.setFillColor(206, 43, 55); doc.rect(2 * stripe, bandH, stripe, 3.5, "F");
  y = bandH + 22;

  // Filters as chips.
  const filters = r.filters.filter(Boolean);
  doc.setFont("helvetica", "bold"); doc.setFontSize(7.5); ink(INK2);
  const lab = `${L(lang, "FILTROS", "FILTRI")}`;
  doc.text(lab, M, y);
  let cx = M + doc.getTextWidth(lab) + 8;
  doc.setFont("helvetica", "normal"); doc.setFontSize(8);
  for (const f of filters.length ? filters : [L(lang, "ninguno", "nessuno")]) {
    const t = (doc.splitTextToSize(f, CW - 20)[0] as string);
    const w = doc.getTextWidth(t) + 14;
    if (cx + w > W - M) { cx = M; y += 17; }
    fill("#f4f1ed"); doc.roundedRect(cx, y - 9.5, w, 14, 7, 7, "F");
    ink("#444444"); doc.text(t, cx + 7, y);
    cx += w + 5;
  }
  y += 22;

  // ---- Figure boxes: white card, red accent on the left.
  const tiles = (figs: ReportFigure[]) => {
    const per = Math.min(figs.length, wide ? 5 : 4), gap = 8;
    const bw = (CW - gap * (per - 1)) / per, bh = figs.some((f) => f.hint) ? 54 : 46;
    figs.forEach((f, i) => {
      const col = i % per;
      if (col === 0 && i > 0) y += bh + gap;
      if (col === 0) ensure(bh + gap);
      const x = M + col * (bw + gap);
      fill("#ffffff"); draw(RULE); doc.setLineWidth(0.7); doc.roundedRect(x, y, bw, bh, 4, 4, "FD");
      fill(BRAND_MID); doc.rect(x, y + 6, 2.6, bh - 12, "F");
      doc.setFont("helvetica", "bold"); doc.setFontSize(7); ink(INK2);
      doc.text((doc.splitTextToSize(f.label.toUpperCase(), bw - 18)[0] as string), x + 10, y + 14);
      doc.setFont("helvetica", "bold"); doc.setFontSize(f.value.length > 12 ? 13 : 16); ink(INK);
      doc.text(f.value, x + 10, y + 34);
      if (f.hint) { doc.setFont("helvetica", "normal"); doc.setFontSize(7); ink(INK2); doc.text(doc.splitTextToSize(f.hint, bw - 18)[0] as string, x + 10, y + 46); }
    });
    y += bh + 16;
  };
  if (r.summary?.length) tiles(r.summary);

  // ---- Charts: one full-width, or two side by side when they are short.
  const charts = (list: ResolvedChart[]) => {
    for (let k = 0; k < list.length; k++) {
      const a = list[k], b = list[k + 1];
      const half = (CW - 18) / 2;
      const pair = b && chartHeight(a, half) <= 230 && chartHeight(b, half) <= 230 && a.type !== "bar" && b.type !== "bar";
      const items = pair ? [a, b] : [a];
      const w = pair ? half : a.type === "donut" ? Math.min(CW, 430) : CW;
      const hs = items.map((c) => chartHeight(c, w));
      const h = Math.max(...hs);
      ensure(h + 30);
      items.forEach((c, j) => {
        const x = M + j * (w + 18);
        const png = chartPng(c, w, hs[j]);
        doc.setFont("helvetica", "bold"); doc.setFontSize(8.5); ink(INK2);
        doc.text(doc.splitTextToSize(c.title, w)[0] as string, x, y + 8);
        if (png) doc.addImage(png, "PNG", x, y + 15, w, hs[j], undefined, "FAST");
      });
      y += h + 30;
      if (pair) k++;
    }
  };

  for (const s of r.sheets) {
    const asTiles = isTileSheet(s);
    const list = asTiles ? [] : chartsFor(s, it);
    // start the section on a new page when its first chart and the top of its table would be split
    const firstChart = list.length ? chartHeight(list[0], list[0].type === "donut" ? Math.min(CW, 430) : CW) + 30 : 0;
    const need = 40 + firstChart + (list.length > 1 ? 0 : 28 + lineH * Math.min(s.rows.length + 1, 6));
    if (!ensure(Math.min(need, BOTTOM - 50))) ensure(lineH * 4 + 24);
    if (r.sheets.length > 1 || s.name !== r.title) {
      fill(BRAND_MID); doc.rect(M, y - 9, 3, 13, "F");
      doc.setFont("helvetica", "bold"); doc.setFontSize(12.5); ink(INK); doc.text(s.name, M + 9, y + 2); y += 18;
    }
    if (s.note) {
      doc.setFont("helvetica", "italic"); doc.setFontSize(8.5); ink(INK2);
      for (const l of doc.splitTextToSize(s.note, CW) as string[]) { doc.text(l, M, y); y += 11; }
      y += 5;
    }
    if (asTiles) { tiles(sheetFigures(s, lang)); continue; }
    if (list.length) charts(list);

    doc.setFontSize(8.5);
    const text = s.rows.map((row) => s.columns.map((c, i) => fmtCell(row[i], c, lang)));
    const tot = s.totals ? s.columns.map((c, i) => fmtCell(s.totals![i], c, lang)) : null;
    doc.setFont("helvetica", "bold");
    const labelW = s.columns.map((c) => doc.getTextWidth(c.label));
    doc.setFont("helvetica", "normal");
    const want = s.columns.map((c, i) => Math.min(230, Math.max(Math.min(labelW[i], 90), ...[...text, ...(tot ? [tot] : [])].slice(0, 300).map((row) => doc.getTextWidth(row[i] ?? ""))) + 14));
    // fill at least ~60% of the page so short tables don't look lost; never wider than the page
    const sumW = want.reduce((a, b) => a + b, 0);
    const scale = Math.min(CW / sumW, Math.max(1.6, (CW * 0.6) / sumW));
    const widths = want.map((w) => w * scale);
    const TW = Math.min(CW, widths.reduce((a, b) => a + b, 0));
    const fit = (t: string, w: number) => {
      if (doc.getTextWidth(t) <= w - 8) return t;
      let s2 = t;
      while (s2.length > 1 && doc.getTextWidth(`${s2}…`) > w - 8) s2 = s2.slice(0, -1);
      return `${s2}…`;
    };
    // header: red bar, white words; long names wrap onto two lines
    const header = () => {
      doc.setFont("helvetica", "bold"); doc.setFontSize(8);
      const lines = s.columns.map((c, i) => (doc.splitTextToSize(c.label, widths[i] - 8) as string[]).slice(0, 2));
      const hh = lines.some((l) => l.length > 1) ? 26 : 18;
      ensure(hh + lineH);
      fill(BRAND_MID); doc.roundedRect(M, y, TW, hh, 3, 3, "F");
      ink("#ffffff");
      let x = M;
      s.columns.forEach((c, i) => {
        lines[i].forEach((l, k) => {
          const ty = y + (hh === 18 ? 12 : 10.5 + k * 9);
          if (isNum(c)) doc.text(l, x + widths[i] - 5, ty, { align: "right" }); else doc.text(l, x + 5, ty);
        });
        x += widths[i];
      });
      y += hh;
    };
    const drawRow = (cells: string[], k: number, total: boolean) => {
      if (total) { fill(TOTAL_BG); doc.rect(M, y, TW, lineH + 1, "F"); draw(BRAND_MID); doc.setLineWidth(0.9); doc.line(M, y, M + TW, y); }
      else if (k % 2 === 1) { fill(ZEBRA); doc.rect(M, y, TW, lineH, "F"); }
      doc.setFont("helvetica", total ? "bold" : "normal"); doc.setFontSize(8.5); ink(INK);
      let x = M;
      s.columns.forEach((c, i) => {
        const t = fit(cells[i] ?? "", widths[i]);
        if (isNum(c)) doc.text(t, x + widths[i] - 5, y + 11, { align: "right" }); else doc.text(t, x + 5, y + 11);
        x += widths[i];
      });
      if (!total) { draw("#efebe6"); doc.setLineWidth(0.4); doc.line(M, y + lineH, M + TW, y + lineH); }
      y += lineH;
    };
    // keep a short table in one piece, and never leave a header alone at the bottom of a page
    ensure(28 + lineH * Math.min(text.length + (tot ? 1 : 0), 8));
    header();
    if (!text.length) { doc.setFont("helvetica", "italic"); ink(INK2); doc.text(L(lang, "Nada que mostrar.", "Niente da mostrare."), M + 5, y + 11); y += lineH; }
    text.forEach((row, k) => {
      if (y + lineH > BOTTOM) { newPage(); header(); }
      drawRow(row, k, false);
    });
    if (tot) { if (y + lineH > BOTTOM) { newPage(); header(); } drawRow(tot, 0, true); }
    y += 24;
  }

  // ---- Footer on every page.
  const pages = doc.getNumberOfPages();
  const made = dtf(lang === "it" ? "es-PE" : "en-US", { dateStyle: "medium" }).format(now);
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    draw(RULE); doc.setLineWidth(0.6); doc.line(M, H - 32, W - M, H - 32);
    doc.setFont("helvetica", "normal"); doc.setFontSize(7.5); ink("#8c8c8c");
    doc.text(`Tudela Draws CRM · ${made}`, M, H - 20);
    doc.text(`${L(lang, "Página", "Pagina")} ${p} ${L(lang, "de", "di")} ${pages}`, W - M, H - 20, { align: "right" });
  }
  return doc.output("blob");
}

/** Save a file the browser made (works on phones too). */
export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name; a.rel = "noopener";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
