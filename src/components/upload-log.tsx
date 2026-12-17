"use client";

import { useState, useTransition } from "react";
import { FileUp } from "lucide-react";
import { readSheet } from "@/lib/read-sheet";
import { parseSalesLog, type SalesLogRow, type SkippedRow } from "@/lib/sales-log-import";
import { ACTIVITY_OUTCOMES, ACTIVITY_TYPES, label } from "@/lib/picklists";
import { importSalesLog, undoSalesLog, type SalesLogResult } from "@/app/actions/sales-log";
import { Button, Select } from "@/components/ui";
import { Modal } from "@/components/modal";
import { useT } from "@/components/i18n-provider";

/**
 * "Upload my Excel log": for reps who keep writing the Friday Sales Log instead of
 * logging each call. Past days become activities, future days become follow-ups.
 */
export function UploadLog({ manager, people }: { manager: boolean; people: { id: string; full_name: string }[] }) {
  const { lang } = useT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<SalesLogRow[] | null>(null);
  const [skipped, setSkipped] = useState<SkippedRow[]>([]);
  const [hasRepCol, setHasRepCol] = useState(false);
  const [forRep, setForRep] = useState("");
  const [err, setErr] = useState("");
  const [res, setRes] = useState<SalesLogResult | null>(null);
  const [pending, start] = useTransition();
  const today = new Date().toLocaleDateString("en-CA");

  const reset = () => { setRows(null); setSkipped([]); setRes(null); setErr(""); setForRep(""); };
  const pick = (f: File | undefined) => {
    if (!f) return;
    reset();
    start(async () => {
      try {
        const sheet = await readSheet(f);
        const p = parseSalesLog(sheet.headers, sheet.rows);
        if (p.columns.date < 0) return setErr(L("No Date column found. The first row should have headings like Date, Customer, Contact, Notes.", "Ninguna columna Fecha. La primera fila debe tener encabezados como Fecha, Cliente, Contacto, Notas."));
        // The CRM's own two-sheet export: read the second sheet ("Next week") too.
        if (sheet.sheets.length > 1) {
          const s2 = await readSheet(f, sheet.sheets[1]).catch(() => null);
          if (s2) { const p2 = parseSalesLog(s2.headers, s2.rows); if (p2.columns.date >= 0) p.rows.push(...p2.rows); }
        }
        setRows(p.rows);
        setSkipped(p.skipped);
        setHasRepCol(p.columns.rep >= 0);
      } catch {
        setErr(L("Could not read this file. Save it as .xlsx or .csv and try again.", "No se pudo leer el archivo. Guárdalo como .xlsx o .csv e intenta de nuevo."));
      }
    });
  };
  const save = () => rows && start(async () => {
    const r = await importSalesLog(rows, forRep || null);
    if (r.error) setErr(r.error); else setRes(r);
  });
  const past = rows?.filter((r) => r.date <= today) ?? [];
  const future = rows?.filter((r) => r.date > today) ?? [];

  return (
    <>
      <Button variant="secondary" onClick={() => { reset(); setOpen(true); }}><FileUp size={15} /> {L("Upload Excel log", "Subir reporte Excel")}</Button>
      {open && (
        <Modal onClose={() => setOpen(false)} className="sm:max-w-2xl">
          <h2 className="text-lg font-semibold">{L("Upload a weekly Sales Log", "Subir el reporte semanal")}</h2>
          <p className="mt-1 text-sm text-muted">{L("Keep using your Friday spreadsheet if it is easier. Each line with a date and a customer becomes a logged call or visit; lines dated in the future become follow-ups on My Day. Uploading the same file twice adds nothing new.", "Si te es más cómodo, sigue usando el Excel del viernes. Cada fila con fecha y cliente se vuelve una llamada o visita registrada; las filas con fecha futura se vuelven seguimientos. Subir dos veces el mismo archivo no duplica nada.")}</p>
          <p className="mt-1 text-xs text-muted">{L("Columns it understands: Date, Customer/Company, Contact, Type (call, visit, ride-along…), Outcome, Notes, Account Executive.", "Columnas reconocidas: Fecha, Cliente/Empresa, Contacto, Tipo (llamada, visita…), Resultado, Notas, Vendedor.")}</p>

          {!res && (
            <label className="mt-4 flex cursor-pointer items-center justify-center rounded-xl border-2 border-dashed border-line px-4 py-6 text-sm text-muted hover:border-brand-500/50">
              <input type="file" accept=".xlsx,.csv" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
              {pending && !rows ? L("Reading…", "Leyendo…") : L("Choose the Excel or CSV file", "Elige el archivo Excel o CSV")}
            </label>
          )}
          {err && <p className="mt-3 text-sm text-red-700">{err}</p>}

          {rows && !res && (
            <div className="mt-4 space-y-3">
              <p className="text-sm"><b>{past.length}</b> {L("activities to log", "actividades por registrar")}{future.length > 0 && <> · <b>{future.length}</b> {L("follow-ups to plan", "seguimientos por planificar")}</>}{skipped.length > 0 && <span className="text-muted"> · {skipped.length} {L("lines skipped (no date or no customer)", "filas omitidas (sin fecha o cliente)")}</span>}</p>
              {manager && (
                <label className="block text-sm">
                  <span className="text-xs text-muted">{L("Whose log is this?", "¿De quién es el reporte?")}</span>
                  <Select value={forRep} onChange={(e) => setForRep(e.target.value)}>
                    <option value="">{hasRepCol ? L("Use the Account Executive column (mine if blank)", "Usar la columna Vendedor (mía si está vacía)") : L("Mine", "Mío")}</option>
                    {people.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
                  </Select>
                </label>
              )}
              <div className="max-h-64 overflow-auto rounded-lg border border-line">
                <table className="w-full text-xs">
                  <tbody className="divide-y divide-line">
                    {rows.slice(0, 100).map((r) => (
                      <tr key={r.line} className={r.date > today ? "text-brand-700" : ""}>
                        <td className="tabular px-2 py-1.5">{r.date}</td>
                        <td className="px-2 py-1.5">{r.date > today ? L("Plan", "Plan") : label(ACTIVITY_TYPES, r.type, lang)}</td>
                        <td className="px-2 py-1.5">{[r.company, r.contact].filter(Boolean).join(" · ")}</td>
                        <td className="px-2 py-1.5 text-muted">{label(ACTIVITY_OUTCOMES, r.outcome, lang)}</td>
                        <td className="max-w-[14rem] truncate px-2 py-1.5 text-muted">{r.notes}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {rows.length > 100 && <p className="text-xs text-muted">{L(`Showing 100 of ${rows.length}.`, `Se muestran 100 de ${rows.length}.`)}</p>}
              <div className="flex justify-end gap-2">
                <Button variant="ghost" onClick={reset}>{L("Other file", "Otro archivo")}</Button>
                <Button disabled={pending || !rows.length} onClick={save}>{pending ? L("Saving…", "Guardando…") : L("Add to CRM", "Agregar al CRM")}</Button>
              </div>
            </div>
          )}

          {res && (
            <div className="mt-4 space-y-2 text-sm">
              <p className="font-medium text-emerald-700">{L(`Done: ${res.added} activities logged, ${res.planned} follow-ups planned.`, `Listo: ${res.added} actividades registradas, ${res.planned} seguimientos planificados.`)}</p>
              {res.duplicates > 0 && <p className="text-muted">{L(`${res.duplicates} were already in the CRM and were skipped.`, `${res.duplicates} ya estaban en el CRM y se omitieron.`)}</p>}
              {res.newCompanies.length > 0 && <p className="text-muted">{L("New companies created: ", "Clientes nuevos creados: ")}{res.newCompanies.join(", ")}</p>}
              {res.unknownReps.length > 0 && <p className="text-amber-700">{L("Account Executive names not recognised (logged as yours): ", "Vendedores no reconocidos (registrados a tu nombre): ")}{res.unknownReps.join(", ")}</p>}
              <div className="flex justify-end gap-2 pt-2">
                {res.batch && <Button variant="ghost" disabled={pending} onClick={() => start(async () => { await undoSalesLog(res.batch!); setRes(null); setRows(null); })}>{L("Undo this upload", "Deshacer la carga")}</Button>}
                <Button onClick={() => setOpen(false)}>{L("Close", "Cerrar")}</Button>
              </div>
            </div>
          )}
        </Modal>
      )}
    </>
  );
}
