import "server-only";
import ExcelJS from "exceljs";
import Papa from "papaparse";

/** Read an Excel or CSV file sent to the server (folder sync) into headers + rows, like read-sheet.ts does in the browser. */
export async function readSheetBuffer(buf: ArrayBuffer, name: string): Promise<{ headers: string[]; rows: unknown[][] }> {
  let all: unknown[][] = [];
  if (/\.(csv|txt)$/i.test(name)) {
    all = Papa.parse<string[]>(new TextDecoder("utf-8").decode(buf), { skipEmptyLines: false, delimiter: "" }).data;
  } else {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    const ws = wb.worksheets.find((w) => w.actualRowCount > 1) ?? wb.worksheets[0];
    ws?.eachRow({ includeEmpty: false }, (row) => {
      const vals = (row.values as unknown[]).slice(1).map((v) => {
        if (v instanceof Date) return v.toISOString().slice(0, 10);
        if (v && typeof v === "object") {
          const o = v as Record<string, unknown>;
          if ("result" in o) return o.result;
          if ("text" in o) return o.text;
          if ("richText" in o) return (o.richText as { text: string }[]).map((r) => r.text).join("");
        }
        return v ?? "";
      });
      all.push(vals);
    });
  }
  const idx = all.findIndex((r) => r.filter((c) => String(c ?? "").trim() !== "").length >= 2);
  if (idx < 0) return { headers: [], rows: [] };
  const width = Math.max(...all.slice(idx).map((r) => r.length));
  return { headers: Array.from({ length: width }, (_, i) => String(all[idx][i] ?? "").trim()), rows: all.slice(idx + 1).map((r) => Array.from({ length: width }, (_, i) => r[i] ?? "")) };
}
