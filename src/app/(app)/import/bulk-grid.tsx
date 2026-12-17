"use client";

// Add several contacts at once on a laptop: type in a small grid, or paste rows copied from Excel.
// The rows go through the same checks as a file import (clean-up, duplicates, review) before anything is saved.
import { useState, type ClipboardEvent } from "react";
import { Plus, Rows3 } from "lucide-react";
import { Button, Card } from "@/components/ui";
import { useT } from "@/components/i18n-provider";

export const GRID_COLUMNS: { header: string; it: string; en: string; width: string }[] = [
  { header: "First name", it: "Nombre", en: "First name", width: "w-28" },
  { header: "Last name", it: "Apellido", en: "Last name", width: "w-28" },
  { header: "Company", it: "Empresa", en: "Company", width: "w-40" },
  { header: "Job title", it: "Cargo", en: "Job title", width: "w-28" },
  { header: "Email", it: "Correo", en: "Email", width: "w-48" },
  { header: "Phone", it: "Teléfono", en: "Phone", width: "w-32" },
  { header: "City", it: "Ciudad", en: "City", width: "w-28" },
  { header: "State", it: "Estado", en: "State", width: "w-16" },
  { header: "Status", it: "Estado del contacto", en: "Status", width: "w-28" },
  { header: "Notes", it: "Notas", en: "Notes", width: "w-56" },
];

const blank = (n: number) => Array.from({ length: n }, () => GRID_COLUMNS.map(() => ""));

/** Split pasted Excel text into cells (tabs between cells, new lines between rows). */
export function parsePasted(text: string): string[][] {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/\n+$/, "")
    .split("\n")
    .map((line) => line.split("\t").map((c) => c.trim()));
}

/** Pasted text whose first row is a header row ("Name", "Email"...) is better read like a file. */
export function looksLikeHeaderRow(cells: string[]): boolean {
  const hits = cells.filter((c) => /^(first ?name|last ?name|name|nome|cognome|company|azienda|email|e-mail|phone|telefono|title|role|ruolo|city|citt[aà]|state|status|notes?)$/i.test(c.trim()));
  return hits.length >= 2 && !cells.some((c) => c.includes("@"));
}

export function BulkGrid({ onSubmit, onPasteSheet, pending }: { onSubmit: (headers: string[], rows: string[][]) => void; onPasteSheet: (headers: string[], rows: string[][]) => void; pending: boolean }) {
  const { lang } = useT();
  const [rows, setRows] = useState<string[][]>(blank(8));
  const filled = rows.filter((r) => r.some(Boolean));

  const set = (ri: number, ci: number, v: string) => setRows((rs) => rs.map((r, i) => (i === ri ? r.map((c, j) => (j === ci ? v : c)) : r)));

  const onPaste = (e: ClipboardEvent<HTMLInputElement>, ri: number, ci: number) => {
    const text = e.clipboardData.getData("text/plain");
    if (!/[\t\n]/.test(text.trim())) return; // a single value: normal paste
    e.preventDefault();
    const cells = parsePasted(text);
    // Rows copied with their header row: read them like a spreadsheet, so any column order works.
    if (cells.length > 1 && looksLikeHeaderRow(cells[0])) {
      onPasteSheet(cells[0], cells.slice(1));
      return;
    }
    setRows((rs) => {
      const out = rs.map((r) => [...r]);
      while (out.length < ri + cells.length) out.push(GRID_COLUMNS.map(() => ""));
      cells.forEach((line, i) => line.forEach((v, j) => { if (ci + j < GRID_COLUMNS.length) out[ri + i][ci + j] = v; }));
      return out;
    });
  };

  return (
    <Card title={<span className="flex items-center gap-2"><Rows3 size={16} className="text-brand-600" /> {lang === "it" ? "Agregar varios contactos juntos" : "Add several contacts at once"}</span>}>
      <p id="bulk" className="mb-3 text-xs text-muted">
        {lang === "it"
          ? "Escribe una persona por fila, o copia las filas de Excel y pégalas en la primera celda (también con la fila de títulos). Revisamos duplicados y datos antes de guardar."
          : "Type one person per row, or copy rows from Excel and paste them into the first cell (header row included is fine). Duplicates and data are checked before anything is saved."}
      </p>
      <div className="overflow-x-auto">
        <table className="text-sm">
          <thead className="text-left text-xs text-muted">
            <tr>
              <th className="w-6" />
              {GRID_COLUMNS.map((c) => <th key={c.header} className="px-1 pb-1 font-medium">{c[lang]}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, ri) => (
              <tr key={ri}>
                <td className="pr-1 text-right text-xs tabular text-stone-400">{ri + 1}</td>
                {r.map((v, ci) => (
                  <td key={ci} className="p-0.5">
                    <input
                      value={v}
                      aria-label={`${GRID_COLUMNS[ci][lang]} ${ri + 1}`}
                      onChange={(e) => set(ri, ci, e.target.value)}
                      onPaste={(e) => onPaste(e, ri, ci)}
                      className={`${GRID_COLUMNS[ci].width} rounded-md border border-line bg-white px-2 py-1.5 text-sm focus:border-brand-500 focus:outline-none`}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <button type="button" onClick={() => setRows((rs) => [...rs, ...blank(5)])} className="inline-flex items-center gap-1 text-sm text-brand-700 hover:underline">
          <Plus size={14} /> {lang === "it" ? "5 filas" : "5 rows"}
        </button>
        <div className="flex items-center gap-3">
          <span className="tabular text-xs text-muted">{filled.length} {lang === "it" ? "personas" : "people"}</span>
          <Button onClick={() => onSubmit(GRID_COLUMNS.map((c) => c.header), filled)} disabled={pending || filled.length === 0}>
            {lang === "it" ? "Revisar y agregar" : "Check and add"}
          </Button>
        </div>
      </div>
    </Card>
  );
}
