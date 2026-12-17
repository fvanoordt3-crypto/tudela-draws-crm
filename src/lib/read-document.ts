/**
 * Read a PDF or Word file (a show's attendee list, an exhibitor book) in the browser
 * into the same rows + headers as a spreadsheet, so the normal import takes over:
 * column matching, duplicate check, review, undo.
 *
 * - A table (most attendee lists): its rows and columns, header row first.
 * - Free text (an exhibitor book: one company per paragraph): each block of lines
 *   is read like a business card. Never guess: anything the reader is not sure of
 *   is left empty and written in a "Needs check" column, so those rows are flagged
 *   and only they need a person's eye.
 *
 * Everything runs on the user's device; nothing is sent to an outside service.
 */
import { parseCard, type CardField } from "@/lib/card-parse";
import type { SheetData } from "@/lib/read-sheet";

export const BLOCK_HEADERS = ["First name", "Last name", "Company", "Job title", "Email", "Phone", "Mobile", "Website", "City", "State", "Needs check", "Text read"];

const LABELS: Record<CardField, string> = { first_name: "first name", last_name: "last name", company: "company", job_title: "job title", email: "email", phone: "phone", mobile: "mobile", city: "city", province: "state", website: "website" };

/** One block of text (a person or company entry) to a row of BLOCK_HEADERS, unsure fields left empty. */
export function blockToRow(text: string): string[] | null {
  const f = parseCard(text);
  if (!f.first_name && !f.last_name && !f.company && !f.email && !f.phone && !f.mobile) return null;
  const unsure = new Set(f.flags);
  const v = (k: CardField) => (unsure.has(k) ? "" : f[k]);
  const check = f.flags.map((k) => `${LABELS[k]}: ${(f.reasons[k] ?? "not read clearly").replace(/on the card/g, "in the entry")}${f[k] ? ` (read: ${f[k]})` : ""}`).join("; ");
  return [v("first_name"), v("last_name"), v("company"), v("job_title"), v("email"), v("phone"), v("mobile"), v("website"), v("city"), v("province"), check, text.replace(/\s*\n\s*/g, " | ").slice(0, 500)];
}

/** Split free text into entries: blank lines, or a gap the layout left between them. */
export function splitBlocks(text: string): string[] {
  return text.split(/\n\s*\n+/).map((b) => b.trim()).filter((b) => b.replace(/[^A-Za-z0-9]/g, "").length >= 4);
}

export function blocksToSheet(text: string): SheetData {
  const rows = splitBlocks(text).map(blockToRow).filter((r): r is string[] => !!r);
  return { sheets: ["Text"], headers: BLOCK_HEADERS, rows };
}

// ---- PDF -----------------------------------------------------------------------

export interface TextItem { str: string; x: number; y: number; w: number; h: number }
export interface PdfLine { y: number; h: number; cells: { x: number; end: number; text: string }[] }

/** Items on one page to lines (same baseline), and words close together merged into cells. */
export function itemsToLines(items: TextItem[]): PdfLine[] {
  const sorted = items.filter((i) => i.str.trim()).sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: PdfLine[] = [];
  for (const it of sorted) {
    const line = lines.find((l) => Math.abs(l.y - it.y) <= Math.max(2, Math.min(l.h, it.h) * 0.4));
    const cell = { x: it.x, end: it.x + it.w, text: it.str };
    if (line) line.cells.push(cell);
    else lines.push({ y: it.y, h: it.h || 10, cells: [cell] });
  }
  for (const l of lines) {
    l.cells.sort((a, b) => a.x - b.x);
    const merged: PdfLine["cells"] = [];
    for (const c of l.cells) {
      const last = merged[merged.length - 1];
      // A gap wider than about two letters starts a new cell (a new column).
      if (last && c.x - last.end < Math.max(4, l.h * 0.9)) { last.text += (c.x - last.end > l.h * 0.15 ? " " : "") + c.text; last.end = Math.max(last.end, c.end); }
      else merged.push({ ...c });
    }
    l.cells = merged.map((c) => ({ ...c, text: c.text.replace(/\s+/g, " ").trim() })).filter((c) => c.text);
  }
  return lines.sort((a, b) => b.y - a.y);
}

const HEADER_WORDS = /\b(name|first|last|surname|company|organi[sz]ation|firm|business|email|e-mail|phone|tel|mobile|title|position|job|city|state|country|booth|website|nome|cognome|azienda|telefono|citt[aà])\b/i;

/**
 * Lines to a table when the page is laid out in columns (an attendee list): a header line
 * with words like Name / Company / Email, and the rows below with cells lined up under it.
 * Returns null for free text.
 */
export function linesToTable(lines: PdfLine[]): { headers: string[]; rows: string[][] } | null {
  const hi = lines.findIndex((l) => l.cells.length >= 3 && l.cells.filter((c) => HEADER_WORDS.test(c.text)).length >= 2);
  if (hi < 0) return null;
  const cols = lines[hi].cells;
  // Each column runs from its header's left edge to the next header's left edge.
  const starts = cols.map((c) => c.x);
  const colOf = (x: number) => { let k = 0; for (let j = 0; j < starts.length; j++) if (x >= starts[j] - 6) k = j; return k; };
  const rows: string[][] = [];
  for (const l of lines.slice(hi + 1)) {
    if (l.cells.length === 1 && cols.length >= 3 && !/@|\d{3}/.test(l.cells[0].text) && rows.length && l.cells[0].x > starts[0] + 6) {
      // A wrapped line: the rest of a cell above it.
      const k = colOf(l.cells[0].x);
      rows[rows.length - 1][k] = `${rows[rows.length - 1][k]} ${l.cells[0].text}`.trim();
      continue;
    }
    // The header repeated on the next page.
    if (l.cells.map((c) => c.text).join("|") === cols.map((c) => c.text).join("|")) continue;
    const row = cols.map(() => "");
    for (const c of l.cells) { const k = colOf(c.x); row[k] = row[k] ? `${row[k]} ${c.text}` : c.text; }
    if (row.filter(Boolean).length >= 2) rows.push(row);
  }
  return rows.length ? { headers: cols.map((c) => c.text), rows } : null;
}

/** Lines to plain text, with a blank line where the gap between lines is clearly bigger than usual. */
export function linesToText(lines: PdfLine[]): string {
  const gaps = lines.slice(1).map((l, i) => lines[i].y - l.y).filter((g) => g > 0).sort((a, b) => a - b);
  const usual = gaps[Math.floor(gaps.length / 2)] ?? 12;
  return lines.map((l, i) => (i > 0 && lines[i - 1].y - l.y > usual * 1.6 ? "\n" : "") + l.cells.map((c) => c.text).join("  ")).join("\n");
}

/**
 * The text of a one- or two-page PDF made as a business card (a "homemade" card from Canva or Word,
 * an emailed e-card), one piece per line: a card's columns (name left, phone right) become separate
 * lines, as the card reader expects. "" when the PDF is only a picture (then it is read as a photo).
 */
export async function pdfCardText(file: Blob): Promise<string> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs";
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const out: string[] = [];
  for (let p = 1; p <= Math.min(doc.numPages, 2); p++) {
    const content = await (await doc.getPage(p)).getTextContent();
    const items: TextItem[] = [];
    for (const it of content.items as { str?: string; transform?: number[]; width?: number; height?: number }[]) {
      if (!it.str?.trim() || !it.transform) continue;
      items.push({ str: it.str, x: it.transform[4], y: it.transform[5], w: it.width ?? it.str.length * 5, h: it.height || Math.abs(it.transform[3]) || 10 });
    }
    for (const l of itemsToLines(items)) for (const c of l.cells) if (c.text.trim()) out.push(c.text.trim());
  }
  return out.join("\n");
}

/** Page 1 of a PDF as a picture (for a PDF that is only a scan or photo of a card). */
export async function pdfFirstPageImage(file: Blob): Promise<Blob | null> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs";
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const page = await doc.getPage(1);
  const base = page.getViewport({ scale: 1 });
  const vp = page.getViewport({ scale: Math.min(4, 2000 / Math.max(base.width, base.height)) });
  const c = document.createElement("canvas");
  c.width = Math.round(vp.width); c.height = Math.round(vp.height);
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: ctx, viewport: vp, canvas: c } as Parameters<typeof page.render>[0]).promise;
  return new Promise((res) => c.toBlob(res, "image/png"));
}

async function readPdf(file: File): Promise<SheetData> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs";
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const pages: PdfLine[][] = [];
  for (let p = 1; p <= Math.min(doc.numPages, 300); p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const items: TextItem[] = [];
    for (const it of content.items as { str?: string; transform?: number[]; width?: number; height?: number }[]) {
      if (!it.str || !it.transform) continue;
      items.push({ str: it.str, x: it.transform[4], y: it.transform[5], w: it.width ?? it.str.length * 5, h: it.height || Math.abs(it.transform[3]) || 10 });
    }
    pages.push(itemsToLines(items));
  }
  const total = pages.reduce((n, l) => n + l.length, 0);
  if (!total) throw new Error("scanned");
  // A table on the first page with a header: every page follows the same columns.
  const first = pages.findIndex((l) => linesToTable(l));
  if (first >= 0) {
    const t = linesToTable(pages[first])!;
    const rows = [...t.rows];
    for (const lines of pages.slice(first + 1)) {
      const own = linesToTable(lines);
      if (own && own.headers.length === t.headers.length) rows.push(...own.rows);
      else if (!own) {
        // Later pages without a header row: same column positions as the first.
        const fake = linesToTable([{ y: Infinity, h: 10, cells: pages[first].find((l) => l.cells.map((c) => c.text).join("|") === t.headers.join("|"))!.cells }, ...lines]);
        if (fake) rows.push(...fake.rows);
      }
    }
    return { sheets: ["PDF"], headers: t.headers, rows };
  }
  return blocksToSheet(pages.map(linesToText).join("\n\n"));
}

// ---- Word (.docx) ------------------------------------------------------------------

const xmlText = (s: string) => (s.match(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g) ?? []).map((t) => t.replace(/<[^>]+>/g, "")).join("").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'");

/** document.xml of a .docx to its tables (rows of cell text) and its paragraphs. */
export function parseDocxXml(xml: string): { tables: string[][][]; paragraphs: string[] } {
  const tables: string[][][] = [];
  for (const tbl of xml.match(/<w:tbl>[\s\S]*?<\/w:tbl>/g) ?? []) {
    const rows = (tbl.match(/<w:tr[\s>][\s\S]*?<\/w:tr>/g) ?? []).map((tr) => (tr.match(/<w:tc[\s>][\s\S]*?<\/w:tc>/g) ?? []).map((tc) => (tc.match(/<w:p[\s>][\s\S]*?<\/w:p>/g) ?? []).map(xmlText).filter(Boolean).join(" ").trim()));
    if (rows.length) tables.push(rows);
  }
  const body = xml.replace(/<w:tbl>[\s\S]*?<\/w:tbl>/g, "");
  const paragraphs = (body.match(/<w:p[\s>][\s\S]*?<\/w:p>|<w:p\/>/g) ?? []).map((p) => xmlText(p.replace(/<w:br\/>/g, "<w:t>\n</w:t>")).trim());
  return { tables, paragraphs };
}

export function docxToSheet(xml: string): SheetData {
  const { tables, paragraphs } = parseDocxXml(xml);
  const big = tables.filter((t) => t.length >= 2 && t[0].length >= 2).sort((a, b) => b.length - a.length)[0];
  if (big) {
    const width = big[0].length;
    // Tables with the same columns (a list split over pages) are joined; their repeated headers dropped.
    const rows = tables.filter((t) => t[0].length === width).flatMap((t, i) => (i === 0 || t[0].join("|") !== big[0].join("|") ? t : t.slice(1)));
    const head = rows[0].join("|") === big[0].join("|") ? rows.slice(1) : rows.filter((r) => r.join("|") !== big[0].join("|"));
    return { sheets: ["Word"], headers: big[0], rows: head.filter((r) => r.some(Boolean)) };
  }
  // Paragraphs: an empty paragraph separates entries.
  return blocksToSheet(paragraphs.join("\n"));
}

async function readDocx(file: File): Promise<SheetData> {
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const xml = await zip.file("word/document.xml")?.async("string");
  if (!xml) throw new Error("docx");
  return docxToSheet(xml);
}

/** Is this a document (not a spreadsheet)? */
export const isDocument = (name: string) => /\.(pdf|docx|doc)$/i.test(name);

export async function readDocument(file: File): Promise<SheetData> {
  const name = file.name.toLowerCase();
  if (name.endsWith(".doc")) throw new Error("doc");
  if (name.endsWith(".pdf")) return readPdf(file);
  return readDocx(file);
}
