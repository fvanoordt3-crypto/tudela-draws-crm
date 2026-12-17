// Read an uploaded Excel or CSV file in the browser into headers + rows.
import type ExcelJSType from "exceljs";

export interface SheetData {
  sheets: string[];
  headers: string[];
  rows: unknown[][];
}

function cellValue(v: unknown): unknown {
  if (v == null) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    if ("result" in o) return cellValue(o.result); // formula
    if ("text" in o) return cellValue(o.text); // hyperlink
    if ("richText" in o) return (o.richText as { text: string }[]).map((r) => r.text).join("");
    if ("error" in o) return "";
  }
  return v;
}

/** The header row is the first row with at least two filled cells (files often start with a title). */
function splitHeader(all: unknown[][]): { headers: string[]; rows: unknown[][] } {
  const idx = all.findIndex((r) => r.filter((c) => String(c ?? "").trim() !== "").length >= 2);
  if (idx < 0) return { headers: [], rows: [] };
  const width = Math.max(...all.slice(idx).map((r) => r.length));
  const headers = Array.from({ length: width }, (_, i) => String(all[idx][i] ?? "").trim());
  const rows = all.slice(idx + 1).map((r) => Array.from({ length: width }, (_, i) => r[i] ?? ""));
  return { headers, rows };
}

export async function readSheet(file: File, sheetName?: string): Promise<SheetData> {
  const name = file.name.toLowerCase();
  if (name.endsWith(".csv") || name.endsWith(".txt")) {
    const Papa = (await import("papaparse")).default;
    const text = await file.text();
    const parsed = Papa.parse<string[]>(text, { skipEmptyLines: false, delimiter: "" });
    return { sheets: ["CSV"], ...splitHeader(parsed.data) };
  }
  if (name.endsWith(".xls")) throw new Error("xls");
  const ExcelJS = (await import("exceljs")).default as unknown as typeof ExcelJSType;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await file.arrayBuffer());
  const sheets = wb.worksheets.filter((w) => w.state !== "hidden").map((w) => w.name);
  const ws = wb.getWorksheet(sheetName ?? sheets[0]) ?? wb.worksheets[0];
  const all: unknown[][] = [];
  ws.eachRow({ includeEmpty: true }, (row, n) => {
    const vals = (row.values as unknown[]).slice(1).map(cellValue);
    all[n - 1] = vals;
  });
  for (let i = 0; i < all.length; i++) if (!all[i]) all[i] = [];
  return { sheets, ...splitHeader(all) };
}
