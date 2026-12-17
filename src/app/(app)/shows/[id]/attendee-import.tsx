"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { FileSpreadsheet } from "lucide-react";
import { Button } from "@/components/ui";
import { FIELD_LABELS, type ImportField } from "@/lib/column-mapping";
import { readSheet, type SheetData } from "@/lib/read-sheet";
import { isDocument, readDocument } from "@/lib/read-document";
import { prepareSheet, type Fix } from "@/lib/smart-clean";
import { ATTENDEE_FIELDS, buildAttendees } from "@/lib/show-attendees";
import { clearAttendees, importAttendees, type ImportCounts } from "@/app/actions/show-attendees";
import type { Lang } from "@/lib/i18n";

/** Upload the organizer's attendee list (any Excel or CSV): pick which column is what, import, see who matches. */
export function AttendeeImport({ showId, lang, hasList }: { showId: string; lang: Lang; hasList: boolean }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [sheet, setSheet] = useState<SheetData | null>(null);
  const [mapping, setMapping] = useState<ImportField[]>([]);
  const [fixes, setFixes] = useState<Fix[]>([]);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [done, setDone] = useState<(ImportCounts & { total: number; duplicates: number }) | null>(null);

  const load = async (f: File, name?: string) => {
    setErr(""); setDone(null);
    try {
      const s = isDocument(f.name) ? await readDocument(f) : await readSheet(f, name);
      if (!s.headers.length) { setErr(L("I could not find a header row in this file.", "No encuentro la fila de encabezados.")); return; }
      const p = prepareSheet(s.headers, s.rows);
      setFile(f); setSheet({ ...s, headers: p.headers, rows: p.rows }); setFixes(p.fixes);
      setMapping(p.mapping.map((m, i) => (!p.headers[i] ? "ignore" : ATTENDEE_FIELDS.includes(m) ? m : m === "ignore" ? "ignore" : "custom")) as ImportField[]);
    } catch (e) {
      const m = (e as Error).message;
      setErr(m === "scanned" ? L("This PDF is a scanned picture with no text, so it can't be read on the device. Ask the organizer for the Excel or a text PDF.", "Este PDF es una imagen sin texto: no se puede leer en el dispositivo. Pide el Excel o un PDF con texto.") : m === "doc" ? L("Old .doc format: save it as .docx.", "Formato .doc antiguo: guárdalo como .docx.") : m === "xls" ? L("Old .xls files are not supported: open it in Excel and save as .xlsx or .csv.", "Los archivos .xls antiguos no son compatibles: guárdalo como .xlsx o .csv.") : L("Could not read this file.", "No se pudo leer el archivo."));
    }
  };
  const built = sheet ? buildAttendees(sheet.headers, sheet.rows, mapping) : null;
  const hasCompany = mapping.includes("company_name");
  const hasPerson = mapping.some((m) => ["first_name", "last_name", "full_name", "email"].includes(m));

  const run = async () => {
    if (!built) return;
    setErr(""); setBusy("0");
    const total: ImportCounts = { people: 0, possible: 0, company: 0, fresh: 0, updated: 0 };
    for (let i = 0; i < built.drafts.length; i += 400) {
      const r = await importAttendees(showId, built.drafts.slice(i, i + 400));
      if (r.error) { setErr(r.error); setBusy(""); return; }
      (Object.keys(total) as (keyof ImportCounts)[]).forEach((k) => { if (k !== "error") (total[k] as number) += r[k] as number; });
      setBusy(String(Math.min(100, Math.round(((i + 400) / built.drafts.length) * 100))));
    }
    setBusy("");
    setDone({ ...total, total: built.drafts.length, duplicates: built.duplicates });
    setSheet(null); setFile(null);
    router.refresh();
  };

  return (
    <div className="space-y-3 text-sm">
      {!sheet && (
        <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-dashed border-line bg-stone-50 px-4 py-4 hover:border-brand-500/50">
          <FileSpreadsheet size={20} className="text-brand-600" />
          <span className="flex-1">
            <b>{L("Upload the attendee list", "Subir la lista de asistentes")}</b>
            <span className="block text-xs text-muted">{L("Excel, CSV, PDF or Word from the organizer, any columns. Companies and people are matched to what you already have; nobody is added twice.", "Excel, CSV, PDF o Word del organizador, cualquier columna. Las empresas y personas se emparejan con las que ya tienes; nadie se duplica.")}</span>
          </span>
          <input type="file" accept=".xlsx,.csv,.txt,.pdf,.docx" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) load(f); e.target.value = ""; }} />
        </label>
      )}
      {err && <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{err}</p>}
      {done && (
        <div className="rounded-xl bg-emerald-50 px-4 py-3 text-emerald-900">
          <p className="font-medium">{L(`${done.total} attendees on the list.`, `${done.total} asistentes en la lista.`)}</p>
          <p className="text-xs">{L(`${done.people} are people already in the CRM, ${done.possible} might be, ${done.company} are at companies you know, ${done.fresh} are new.`, `${done.people} ya están en el CRM, ${done.possible} quizás, ${done.company} trabajan en empresas que conoces, ${done.fresh} son nuevos.`)}{done.duplicates > 0 && L(` ${done.duplicates} duplicate rows in the file were merged.`, ` ${done.duplicates} filas duplicadas en el archivo se unieron.`)}{done.updated > 0 && L(` ${done.updated} were already on this list and were refreshed.`, ` ${done.updated} ya estaban en la lista y se actualizaron.`)}</p>
        </div>
      )}
      {sheet && built && (
        <div className="space-y-3">
          <p className="text-muted">{file?.name}{sheet.sheets.length > 1 && (
            <select className="ml-2 rounded-lg border border-line px-2 py-1 text-xs" onChange={(e) => file && load(file, e.target.value)}>{sheet.sheets.map((s) => <option key={s}>{s}</option>)}</select>
          )}</p>
          <FixList fixes={fixes} lang={lang} />
          <p className="text-xs text-muted">{L("Check what each column is. I guessed from the headers.", "Revisa qué contiene cada columna. Lo adiviné por los encabezados.")}</p>
          <ul className="divide-y divide-line rounded-xl border border-line">
            {sheet.headers.map((h, i) => (
              <li key={i} className="flex items-center gap-3 px-3 py-2">
                <span className="min-w-0 flex-1"><span className="block truncate font-medium">{h || `(${i + 1})`}</span><span className="block truncate text-xs text-muted">{String(sheet.rows.find((r) => String(r[i] ?? "").trim())?.[i] ?? "")}</span></span>
                <select value={mapping[i]} onChange={(e) => setMapping((m) => m.map((x, j) => (j === i ? (e.target.value as ImportField) : x)))} className="w-40 rounded-lg border border-line px-2 py-1.5 text-sm">
                  {ATTENDEE_FIELDS.map((f) => <option key={f} value={f}>{f === "custom" ? L("Keep as extra info", "Mantener como info extra") : f === "ignore" ? L("Ignore", "Ignorar") : FIELD_LABELS[f][lang]}</option>)}
                </select>
              </li>
            ))}
          </ul>
          {!hasCompany && !hasPerson && <p className="text-xs text-amber-700">{L("Pick at least a company or a name column.", "Elige al menos una columna de empresa o nombre.")}</p>}
          <div className="flex items-center gap-3">
            <Button disabled={!!busy || (!hasCompany && !hasPerson) || built.drafts.length === 0} onClick={run}>{busy ? `${busy}%` : L(`Import ${built.drafts.length} attendees`, `Importar ${built.drafts.length} asistentes`)}</Button>
            <button className="text-xs text-muted underline" onClick={() => { setSheet(null); setFile(null); }}>{L("Cancel", "Cancelar")}</button>
            {built.duplicates > 0 && <span className="text-xs text-muted">{L(`${built.duplicates} duplicate rows will be merged`, `${built.duplicates} filas duplicadas se unirán`)}</span>}
          </div>
        </div>
      )}
      {hasList && !sheet && <button className="text-xs text-muted underline" onClick={async () => { if (confirm(L("Remove the whole attendee list of this show? Your contacts are not touched.", "¿Quitar toda la lista de esta feria? Tus contactos no se tocan."))) { await clearAttendees(showId); router.refresh(); } }}>{L("Remove this list and start over", "Quitar la lista y empezar de nuevo")}</button>}
    </div>
  );
}

function FixList({ fixes, lang }: { fixes: Fix[]; lang: Lang }) {
  if (!fixes.length) return null;
  return (
    <details className="rounded-xl bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
      <summary className="cursor-pointer font-medium">{lang === "it" ? `Corregí ${fixes.length} cosas automáticamente` : `Fixed ${fixes.length} things automatically`}</summary>
      <ul className="mt-2 max-h-56 space-y-1 overflow-y-auto">
        {fixes.map((f, i) => <li key={i}>{lang === "it" ? "Fila" : "Row"} {f.row} · {f.field}: <s className="text-emerald-700/70">{f.from || "∅"}</s> → <b>{f.to || "∅"}</b> <span className="text-emerald-700/70">({f.why})</span></li>)}
      </ul>
    </details>
  );
}
