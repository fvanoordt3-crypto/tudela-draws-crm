"use client";

import { useState, useTransition } from "react";
import Link from "@/components/link";
import { readSheet } from "@/lib/read-sheet";
import { MENU_FIELD_LABELS, PRICE_FLOOR, dishPrice, focusTier, type FocusWeights, groupLeads, guessMenuMapping, rowToLead, type MenuField, type MenuLead } from "@/lib/menu-leads";
import { importMenuLeads, previewMenuLeads, recalcFocus, type KnownLead, type MenuImportResult } from "@/app/actions/menu-leads";
import { Button, Input, Select } from "@/components/ui";
import { useT } from "@/components/i18n-provider";

const FIELDS = Object.keys(MENU_FIELD_LABELS) as MenuField[];

/** Restaurant leads from the menu-search tool's export: map columns, check, import. Managers only. */
export function MenuImport({ initialWeights }: { initialWeights: FocusWeights }) {
  const { lang } = useT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [file, setFile] = useState<File | null>(null);
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<unknown[][]>([]);
  const [mapping, setMapping] = useState<MenuField[]>([]);
  const [preview, setPreview] = useState<{ known: number; knownList: KnownLead[]; owners: { name: string; n: number }[]; noState: number } | null>(null);
  const [w, setW] = useState<FocusWeights>(initialWeights);
  const [rescored, setRescored] = useState("");
  const [result, setResult] = useState<MenuImportResult | null>(null);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();

  const leads: MenuLead[] = headers.length
    ? groupLeads(rows.map((r, i) => rowToLead(r, mapping, i + 2)).filter((l): l is MenuLead => !!l))
    : [];
  const withTerms = leads.filter((l) => l.menu.length).length;
  const tiers = { a: 0, b: 0, c: 0 };
  for (const l of leads) tiers[focusTier({ menu: l.menu, dish_price: dishPrice(l) ?? undefined, locations: l.locations ?? undefined }, w)]++;
  const weightInput = (k: keyof FocusWeights, en: string, it: string) => (
    <label className="flex items-center gap-2 text-xs">
      <span className="w-40 text-muted">{L(en, it)}</span>
      <Input type="number" min={0} max={100} step={5} value={w[k]} onChange={(e) => setW({ ...w, [k]: Number(e.target.value) || 0 })} className="w-20" />
    </label>
  );

  const onFile = async (f: File | null) => {
    setFile(f); setPreview(null); setResult(null); setError("");
    if (!f) return;
    try {
      const sheet = await readSheet(f);
      setHeaders(sheet.headers);
      setRows(sheet.rows.filter((r) => r.some((c) => String(c ?? "").trim())));
      setMapping(guessMenuMapping(sheet.headers));
    } catch {
      setError(L("Couldn't read this file. Save it as .xlsx or .csv and try again.", "No se pudo leer el archivo. Guárdalo como .xlsx o .csv e intenta de nuevo."));
    }
  };

  return (
    <div className="space-y-3 text-sm">
      <p className="text-xs text-muted">
        {L(
          "Upload the export from the restaurant menu search tool. Each restaurant becomes a prospect account for the Account Executive who has its state, with its menu products, number of locations and dish price. Restaurants already in the CRM keep their owner and only get the menu details added.",
          "Sube la exportación de la herramienta de búsqueda de negocios. Cada negocio se vuelve un prospecto del vendedor de ese departamento, con lo que ofrece, el número de locales y su ticket. Los negocios que ya están en el CRM mantienen su dueño y solo reciben los datos nuevos.",
        )}
      </p>
      <input type="file" accept=".xlsx,.csv,.txt" onChange={(e) => onFile(e.target.files?.[0] ?? null)} className="block text-sm" />
      {error && <p className="text-red-700">{error}</p>}

      {headers.length > 0 && !result && (
        <>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {headers.map((h, i) => (
              <label key={i} className="flex items-center gap-2">
                <span className="w-36 truncate text-xs text-muted" title={h}>{h || `#${i + 1}`}</span>
                <Select value={mapping[i]} onChange={(e) => { const m = [...mapping]; m[i] = e.target.value as MenuField; setMapping(m); setPreview(null); }} className="flex-1">
                  {FIELDS.map((f) => <option key={f} value={f}>{MENU_FIELD_LABELS[f][lang]}</option>)}
                </Select>
              </label>
            ))}
          </div>
          <p className="text-xs text-muted">
            {L(`${rows.length} rows → ${leads.length} restaurants (${withTerms} with menu products).`, `${rows.length} filas → ${leads.length} negocios (${withTerms} con productos en el menú).`)}
            {!mapping.includes("name") && <b className="text-red-700"> {L("Pick the restaurant name column.", "Elige la columna del nombre.")}</b>}
          </p>
          {leads.length > 0 && (
            <ul className="max-h-40 overflow-auto rounded-xl border border-line text-xs">
              {leads.slice(0, 8).map((l) => (
                <li key={l.rows[0]} className="border-b border-line px-3 py-1.5 last:border-0">
                  <b className="font-medium">{l.name}</b> · {[l.city, l.state].filter(Boolean).join(", ") || "—"}
                  {l.menu.length > 0 && <> · {l.menu.join(", ")}</>}
                  {dishPrice(l) && <> · ${dishPrice(l)}</>}
                  {l.locations && <> · {l.locations} {L("locations", "locales")}</>}
                </li>
              ))}
            </ul>
          )}
          {preview && (
            <div className="rounded-xl bg-stone-50 p-3 text-xs">
              <p>{L(`${preview.known} already in the CRM: they keep their owner, only menu details are added.`, `${preview.known} ya están en el CRM: mantienen su dueño, solo se agregan los datos del menú.`)}</p>
              {preview.knownList.length > 0 && (
                <ul className="my-1 max-h-28 overflow-auto">
                  {preview.knownList.slice(0, 30).map((k, i) => (
                    <li key={i} className={k.ago != null && k.ago <= 60 ? "text-amber-800" : ""}>
                      {k.name}{k.city ? `, ${k.city}` : ""} · {k.owner} · {k.ago == null ? L("never contacted", "nunca contactado") : L(`contacted ${k.ago}d ago`, `contactado hace ${k.ago} d`)}
                    </li>
                  ))}
                </ul>
              )}
              <p>{L("New companies go to: ", "Los nuevos van a: ")}{preview.owners.map((o) => `${o.name} ${o.n}`).join(" · ") || "—"}</p>
              {preview.noState > 0 && <p className="text-amber-800">{L(`${preview.noState} have no state or a state nobody covers: they stay with you to hand out.`, `${preview.noState} sin departamento o en uno sin asignar: quedan contigo para asignar.`)}</p>}
            </div>
          )}
          <p className="text-xs text-muted">{L(`Focus list with the weights below: A ${tiers.a} · B ${tiers.b} · C ${tiers.c}`, `Lista foco con los pesos de abajo: A ${tiers.a} · B ${tiers.b} · C ${tiers.c}`)}</p>
          <div className="flex gap-2">
            <Button variant="secondary" disabled={pending || !leads.length} onClick={() => start(async () => {
              const r = await previewMenuLeads(leads);
              if ("error" in r) setError(r.error); else setPreview(r);
            })}>{L("Check against the CRM", "Revisar en el CRM")}</Button>
            <Button disabled={pending || !preview || !file} onClick={() => start(async () => {
              const r = await importMenuLeads(file!.name, leads, w);
              if (r.error) setError(r.error); else setResult(r);
            })}>{pending ? "…" : L(`Import ${leads.length} restaurants`, `Importar ${leads.length} negocios`)}</Button>
          </div>
        </>
      )}

      {result && (
        <div className="rounded-xl bg-emerald-50 p-3 text-xs text-emerald-900">
          <p className="font-medium">{L(`${result.created} new restaurants, ${result.updated} updated, ${result.people} front-desk contacts.`, `${result.created} negocios nuevos, ${result.updated} actualizados, ${result.people} contactos de recepción.`)}</p>
          <p>{L(`New ones in the focus list: A ${result.tiers.a} · B ${result.tiers.b} · C ${result.tiers.c}`, `Nuevos en la lista foco: A ${result.tiers.a} · B ${result.tiers.b} · C ${result.tiers.c}`)}</p>
          {result.byOwner.length > 0 && <p>{result.byOwner.map((o) => `${o.name} ${o.n}`).join(" · ")}</p>}
          {result.errors.length > 0 && <p className="text-red-700">{L("Not imported", "No importados")}: {result.errors.slice(0, 5).map((e) => `${L("row", "fila")} ${e.row}: ${e.message}`).join("; ")}</p>}
          <Link href="/companies?owner=all&channel=food_service&sort=focus" className="font-medium underline">{L("See the restaurants, focus A first", "Ver los negocios, foco A primero")} →</Link>
        </div>
      )}

      <details className="rounded-xl border border-line p-3">
        <summary className="cursor-pointer text-sm font-medium">{L("Focus list weights (A/B/C)", "Pesos de la lista foco (A/B/C)")}</summary>
        <div className="mt-2 space-y-2">
          <p className="text-xs text-muted">{L(
            `How much each thing counts when ranking restaurants. A = go first, B = next, C = when nearby. Restaurants whose typical dish is under $${PRICE_FLOOR} are always C. This is a starting list to help Account Executives and distributors, not a score on anyone.`,
            `Cuánto cuenta cada factor al clasificar los negocios. A = primero, B = después, C = si pasas cerca. Los negocios con ticket promedio bajo S/${PRICE_FLOOR} son siempre C. Es una lista de partida para ayudar a los vendedores, no una nota a nadie.`)}</p>
          {weightInput("price", "Higher dish prices", "Precios altos")}
          {weightInput("menu", "Dishes that fit our products", "Productos afines a los nuestros")}
          {weightInput("locations", "More locations (chains)", "Más locales (cadenas)")}
          <div className="flex items-center gap-2">
            <Button size="sm" variant="secondary" disabled={pending} onClick={() => start(async () => {
              const r = await recalcFocus(w);
              setRescored(r.error ?? L(`Re-scored: A ${r.a} · B ${r.b} · C ${r.c} (${r.changed} changed)`, `Recalculado: A ${r.a} · B ${r.b} · C ${r.c} (${r.changed} cambiados)`));
            })}>{L("Re-score all restaurants", "Recalcular todos los negocios")}</Button>
            {rescored && <span className="text-xs text-muted">{rescored}</span>}
          </div>
        </div>
      </details>
    </div>
  );
}
