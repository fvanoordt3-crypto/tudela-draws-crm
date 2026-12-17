"use client";

import { useState, useTransition } from "react";
import { AlertTriangle, Check } from "lucide-react";
import { markCardChecked } from "@/app/actions/contacts";
import { Button } from "@/components/ui";

const NAMES: Record<string, { en: string; it: string }> = {
  first_name: { en: "First name", it: "Nombre" }, last_name: { en: "Last name", it: "Apellido" }, company: { en: "Company", it: "Empresa" },
  job_title: { en: "Job title", it: "Cargo" }, email: { en: "Email", it: "Correo" }, phone: { en: "Phone", it: "Teléfono" },
  phone2: { en: "Office phone", it: "Teléfono de oficina" }, city: { en: "City", it: "Ciudad" }, province: { en: "State", it: "Estado" }, state: { en: "State", it: "Estado" }, website: { en: "Website", it: "Sitio web" }, mobile: { en: "Mobile", it: "Celular" }, row: { en: "Row", it: "Fila" },
};

/** On a contact saved from a scanned card with doubtful fields: what to check, and "Mark as checked". */
export function CardCheck({ contactId, flags, raw, lang, source }: { contactId: string; flags: Record<string, string>; raw?: string; lang: "en" | "it"; source?: string }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [pending, start] = useTransition();
  const [done, setDone] = useState(false);
  const [showRaw, setShowRaw] = useState(false);
  if (done) return null;
  return (
    <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
      <p className="flex items-center gap-1.5 font-medium"><AlertTriangle size={15} /> {source === "import" ? L("From an imported file: these details were not read for sure and were left empty", "De un archivo importado: estos datos no eran seguros y quedaron vacíos") : L("From a scanned business card: these details were not read for sure", "De una tarjeta escaneada: estos datos no eran seguros")}</p>
      <ul className="mt-1 list-disc pl-5 text-xs">
        {Object.entries(flags).map(([k, why]) => <li key={k}><b>{NAMES[k]?.[lang] ?? k}</b>: {why}</li>)}
        {!Object.keys(flags).length && <li>{L("Check the details against the card.", "Revisa los datos con la tarjeta.")}</li>}
      </ul>
      {raw && (
        <button type="button" onClick={() => setShowRaw((v) => !v)} className="mt-1 text-xs underline">
          {showRaw ? L("Hide the text that was read", "Ocultar el texto leído") : L("Show the text that was read", "Mostrar el texto leído")}
        </button>
      )}
      {showRaw && raw && <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap rounded-lg bg-white/70 p-2 text-xs text-stone-700">{raw}</pre>}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span className="text-xs">{L("Fix anything wrong with Edit below, then:", "Corrige con Editar abajo, luego:")}</span>
        <Button type="button" variant="secondary" disabled={pending} onClick={() => start(async () => { const r = await markCardChecked(contactId); if (!r.error) setDone(true); })}>
          <Check size={15} /> {L("Mark as checked", "Marcar como revisado")}
        </Button>
      </div>
    </div>
  );
}
