"use client";

import Link from "@/components/link";
import { useMemo, useRef, useState, useTransition } from "react";
import clsx from "clsx";
import { CheckCircle2, FileSpreadsheet, Upload } from "lucide-react";
import { analyzeImport, commitImport, undoImport, type Decision, type ImportOrigin } from "@/app/actions/import";
import { isDocument, readDocument } from "@/lib/read-document";
import { FIELD_LABELS, type ImportField } from "@/lib/column-mapping";
import type { Bucket, ReviewRow } from "@/lib/import-pipeline";
import { readSheet } from "@/lib/read-sheet";
import { prepareSheet, type Fix } from "@/lib/smart-clean";
import { EMAIL_REASON_TEXT, ISSUE_TEXT } from "@/lib/i18n";
import { CHANNELS, CONTACT_STATUSES, EMAIL_STATUSES, label } from "@/lib/picklists";
import { Badge, Button, Card, EMAIL_TONE, Select } from "@/components/ui";
import { useT } from "@/components/i18n-provider";
import { BulkGrid } from "./bulk-grid";
import { ShowPicker } from "@/components/show-picker";
import { localDay, showToday } from "@/lib/show-pick";

export interface OwnerOption {
  /** "u:<profile id>" for a rep with a login, "s:<seat key>" for a rep who has not joined yet. */
  value: string;
  label: string;
}

const BUCKETS: Bucket[] = ["new", "update", "conflict", "possible", "problem", "unchanged"];
const FIELDS = Object.keys(FIELD_LABELS) as ImportField[];

type PossibleChoice = "skip" | "merge" | "create";

export interface ShowOption { id: string; name: string; year: number; starts_on: string; ends_on?: string | null; city?: string | null; series?: string | null }

type OriginKind = "clients" | "trip" | "show" | "list";

export function ImportWizard({ meId, canEditOthers, owners = [], shows = [] }: { meId: string; canEditOthers: boolean; owners?: OwnerOption[]; shows?: ShowOption[] }) {
  const { t, lang } = useT();
  const [step, setStep] = useState<"upload" | "map" | "review" | "done">("upload");
  const [file, setFile] = useState<File | null>(null);
  const [fileName, setFileName] = useState("");
  const [forOwner, setForOwner] = useState("");
  const [sheets, setSheets] = useState<string[]>([]);
  const [sheet, setSheet] = useState("");
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<unknown[][]>([]);
  const [mapping, setMapping] = useState<ImportField[]>([]);
  const [remembered, setRemembered] = useState(false);
  const [review, setReview] = useState<ReviewRow[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [tab, setTab] = useState<Bucket>("new");
  const [include, setInclude] = useState<Record<number, boolean>>({});
  const [acceptChange, setAcceptChange] = useState<Record<string, boolean>>({});
  const [possible, setPossible] = useState<Record<number, PossibleChoice>>({});
  const [emailFix, setEmailFix] = useState<Record<number, string>>({});
  const [result, setResult] = useState<Awaited<ReturnType<typeof commitImport>> | null>(null);
  // Tudela is B2C first: imports are end customers unless the file is a list of companies.
  const [audience, setAudience] = useState<"consumer" | "business">("consumer");
  const [extraTags, setExtraTags] = useState("");
  const [error, setError] = useState("");
  const [fixes, setFixes] = useState<Fix[]>([]);
  // Where these contacts came from: asked before importing, saved on every contact.
  const [originKind, setOriginKind] = useState<OriginKind | "">("");
  const [originShow, setOriginShow] = useState("");
  const [originName, setOriginName] = useState("");
  const [originYear, setOriginYear] = useState(new Date().getFullYear());
  const [fromDoc, setFromDoc] = useState(false);
  const [pending, start] = useTransition();
  const input = useRef<HTMLInputElement>(null);

  const load = (f: File, name?: string) =>
    start(async () => {
      setError("");
      try {
        const doc = isDocument(f.name);
        const data = doc ? await readDocument(f) : await readSheet(f, name);
        if (!data.headers.length || (doc && !data.rows.length)) throw new Error(lang === "it" ? "No encontré personas ni empresas en este archivo." : "No people or companies found in this file.");
        setFromDoc(doc);
        setFile(f);
        setFileName(f.name);
        setSheets(data.sheets);
        setSheet(name ?? data.sheets[0]);
        const p = prepareSheet(data.headers, data.rows);
        setHeaders(p.headers);
        setRows(p.rows);
        setFixes(p.fixes);
        setRemembered(false);
        setMapping(p.mapping);
        setStep("map");
      } catch (e) {
        const m = (e as Error).message;
        const known: Record<string, [string, string]> = {
          xls: ["Old .xls format: open it in Excel and save as .xlsx.", "Formato .xls antiguo: abre el archivo en Excel y guárdalo como .xlsx."],
          doc: ["Old .doc format: open it in Word and save as .docx.", "Formato .doc antiguo: abre el archivo en Word y guárdalo como .docx."],
          docx: ["This Word file could not be opened. Save it again as .docx and retry.", "No se pudo abrir el archivo Word. Guárdalo de nuevo como .docx e intenta otra vez."],
          scanned: ["This PDF is a scanned picture with no text in it, so it can't be read on the device. Ask the organizer for the Excel or a text PDF.", "Este PDF es una imagen escaneada sin texto: no se puede leer en el dispositivo. Pide al organizador el Excel o un PDF con texto."],
        };
        setError(known[m] ? (lang === "it" ? known[m][1] : known[m][0]) : m);
      }
    });

  /** Rows typed or pasted in the grid: same clean-up as a file. With a header row they go to column matching first. */
  const fromGrid = (h: string[], r: string[][], withMapping: boolean) => {
    const p = prepareSheet(h, r);
    const name = lang === "it" ? `Ingresados a mano ${new Date().toLocaleDateString("es-PE")}` : `Added by hand ${new Date().toLocaleDateString("en-US")}`;
    setFile(null);
    setFileName(name);
    setSheets([]);
    setHeaders(p.headers);
    setRows(p.rows);
    setFixes(p.fixes);
    setMapping(p.mapping);
    if (withMapping) setStep("map");
    else runAnalyze(name, p.headers, p.rows, p.mapping);
  };

  const analyze = () => runAnalyze(fileName, headers, rows, mapping);
  const runAnalyze = (fileName: string, headers: string[], rows: unknown[][], mapping: ImportField[]) =>
    start(async () => {
      setError("");
      const res = await analyzeImport({ fileName, headers, rows, mapping });
      if ("error" in res) {
        setError(res.error);
        return;
      }
      setReview(res.review);
      setTruncated(res.truncated);
      setInclude(Object.fromEntries(res.review.map((r, i) => [i, r.include])));
      setAcceptChange(Object.fromEntries(res.review.flatMap((r, i) => r.changes.map((c) => [`${i}:${c.field}`, c.fill]))));
      setPossible({});
      setEmailFix({});
      setTab((BUCKETS.find((b) => res.summary[b] > 0) ?? "new") as Bucket);
      setStep("review");
    });

  const counts = useMemo(() => {
    const c = Object.fromEntries(BUCKETS.map((b) => [b, 0])) as Record<Bucket, number>;
    review.forEach((r) => c[r.bucket]++);
    return c;
  }, [review]);

  const decisions = (): Decision[] => {
    const out: Decision[] = [];
    review.forEach((r, i) => {
      const draft = emailFix[i] ? { ...r.draft, email: emailFix[i] } : r.draft;
      const email = emailFix[i] ? undefined : r.email;
      if (r.bucket === "possible") {
        const choice = possible[i] ?? "skip";
        if (choice === "create") out.push({ action: "create", draft, email });
        if (choice === "merge" && r.matchId) {
          // Same person: fill empty fields if I can edit it, otherwise record that I know them too.
          if (r.matchOwnerId === meId || canEditOthers) out.push({ action: "update", matchId: r.matchId, changes: r.changes.filter((c) => c.fill), draft, email });
          else out.push({ action: "claim", matchId: r.matchId, ownerId: r.matchOwnerId!, draft });
        }
        return;
      }
      if (!include[i]) return;
      if (r.bucket === "new" || r.bucket === "problem") out.push({ action: "create", draft, email });
      else if (r.bucket === "update") out.push({ action: "update", matchId: r.matchId!, changes: r.changes.filter((c) => acceptChange[`${i}:${c.field}`]), draft, email });
      else if (r.bucket === "conflict") out.push({ action: "claim", matchId: r.matchId!, ownerId: r.matchOwnerId!, draft });
    });
    return out;
  };

  const origin = (): ImportOrigin | null => {
    if (originKind === "clients") return { kind: "clients" };
    if (originKind === "trip") return originName.trim() ? { kind: "trip", name: originName.trim() } : null;
    if (originKind === "list") return { kind: "list", name: originName.trim() };
    if (originKind === "show") {
      const sh = shows.find((x) => x.id === originShow);
      if (sh) return { kind: "show", showId: sh.id, showName: sh.name, year: sh.year };
      return originName.trim() ? { kind: "show", showName: originName.trim(), year: originYear } : null;
    }
    return null;
  };
  const originReady = !!origin();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const originPicker = (
    <div className="space-y-2 rounded-xl border border-line bg-white p-3 text-sm">
      <p className="font-medium">{L("Where are these contacts from?", "¿De dónde vienen estos contactos?")}</p>
      <div className="flex flex-wrap gap-2">
        {([["clients", L("My own clients", "Mis clientes")], ["show", L("A trade show", "Una feria")], ["trip", L("A trip", "Un viaje")], ["list", L("Another list", "Otra lista")]] as [OriginKind, string][]).map(([k, name]) => (
          <button key={k} type="button" onClick={() => { setOriginKind(k); if (k === "show" && !originShow) setOriginShow(showToday(shows, localDay())?.id ?? ""); }} className={clsx("rounded-full border px-3 py-1.5 text-xs font-medium", originKind === k ? "border-brand-600 bg-brand-600 text-white" : "border-line bg-white")}>{name}</button>
        ))}
      </div>
      {originKind === "show" && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-full sm:w-96"><ShowPicker shows={shows} value={originShow} onChange={setOriginShow} other={{ value: "other", label: L("Not in the list…", "No está en la lista…") }} /></div>
          {originShow === "other" && (
            <>
              <input value={originName} onChange={(e) => setOriginName(e.target.value)} placeholder={L("Show name", "Nombre de la feria")} className="rounded-lg border border-line px-3 py-1.5 text-sm" />
              <input type="number" min={2015} max={2035} value={originYear} onChange={(e) => setOriginYear(Number(e.target.value) || new Date().getFullYear())} className="w-24 rounded-lg border border-line px-3 py-1.5 text-sm" />
            </>
          )}
        </div>
      )}
      {originKind === "trip" && <input value={originName} onChange={(e) => setOriginName(e.target.value)} placeholder={L("Which trip? e.g. Chicago March 2027", "¿Qué viaje? ej. Máncora marzo 2027")} className="w-full rounded-lg border border-line px-3 py-1.5 text-sm" />}
      {originKind === "list" && <input value={originName} onChange={(e) => setOriginName(e.target.value)} placeholder={L("Name of the list (optional)", "Nombre de la lista (opcional)")} className="w-full rounded-lg border border-line px-3 py-1.5 text-sm" />}
      <p className="text-xs text-muted">
        {originKind === "show" ? L("Each contact is linked to the show and tagged with its name and year, so you can email last year's visitors before the next one.", "Cada contacto se vincula a la feria y se etiqueta con nombre y año, para escribir a los visitantes del año anterior.")
          : L("Saved on every contact as where it came from.", "Guardado en cada contacto como origen.")}
        {originKind === "show" && " " + L("A list of everyone going (not people you met)? Upload it on the show's page instead, under Who is going.", "¿Una lista de todos los asistentes (no personas que conociste)? Súbela en la página de la feria, en Quién asiste.")}
      </p>
    </div>
  );

  const commit = () =>
    start(async () => {
      const d = decisions();
      const res = await commitImport({ fileName: fileName, headers, mapping, decisions: d, stats: { rows: rows.length, ...counts }, audience, extraTags: extraTags.split(","),
        forOwnerId: forOwner.startsWith("u:") ? forOwner.slice(2) : undefined, forSeatKey: forOwner.startsWith("s:") ? forOwner.slice(2) : undefined, origin: origin() ?? undefined });
      setResult(res);
      setStep("done");
    });

  const reset = () => {
    setStep("upload");
    setFile(null);
    setFileName("");
    setReview([]);
    setResult(null);
    if (input.current) input.current.value = "";
  };

  // ---------------------------------------------------------------- upload
  const ownerPicker = canEditOthers && owners.length > 0 && (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-white px-3 py-2 text-sm">
      <span className="font-medium">{lang === "it" ? "Contactos de" : "Whose contacts?"}</span>
      <Select value={forOwner} onChange={(e) => setForOwner(e.target.value)} className="w-auto py-1 text-sm">
        <option value="">{lang === "it" ? "Míos" : "Mine"}</option>
        {owners.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </Select>
      {forOwner.startsWith("s:") && <span className="text-xs text-muted">{lang === "it" ? "Aún no tiene acceso: los contactos pasan a esta persona apenas entre." : "No login yet: the contacts move to them as soon as they join."}</span>}
    </div>
  );

  if (step === "upload")
    return (
      <div className="space-y-4">
      {ownerPicker}
      {originPicker}
      <Card>
        <label
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const f = e.dataTransfer.files[0];
            if (f) load(f);
          }}
          className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-line px-6 py-12 text-center hover:border-brand-500 hover:bg-brand-50/40"
        >
          <Upload className="text-brand-600" />
          <span className="text-sm font-medium">{pending ? "…" : t.dropFile}</span>
          <span className="text-xs text-muted">Excel · CSV · PDF · Word</span>
          <input ref={input} type="file" accept=".xlsx,.xlsm,.csv,.txt,.xls,.pdf,.docx,.doc" className="hidden" onChange={(e) => e.target.files?.[0] && load(e.target.files[0])} />
        </label>
        {error && <p className="mt-3 text-sm text-red-700">{error}</p>}
      </Card>
      <BulkGrid pending={pending} onSubmit={(h, r) => fromGrid(h, r, false)} onPasteSheet={(h, r) => fromGrid(h, r, true)} />
      </div>
    );

  // ---------------------------------------------------------------- mapping
  if (step === "map")
    return (
      <Card
        title={<span className="flex items-center gap-2"><FileSpreadsheet size={16} className="text-brand-600" /> {fileName} · <span className="tabular font-normal text-muted">{rows.length} {t.rows}</span></span>}
        action={sheets.length > 1 ? (
          <Select value={sheet} onChange={(e) => file && load(file, e.target.value)} className="w-auto py-1 text-xs">{sheets.map((s) => <option key={s}>{s}</option>)}</Select>
        ) : undefined}
      >
        {ownerPicker && <div className="mb-3">{ownerPicker}</div>}
        {fromDoc && (
          <p className="mb-3 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900">
            {L("Read from a document. Anything not read for sure was left empty and is listed under \"Needs check\": those contacts are flagged, so you only check them, not all of them.", "Leído desde un documento. Lo que no era seguro quedó vacío y está en \"Por revisar\": esos contactos quedan marcados, así revisas solo esos.")}
          </p>
        )}
        <h3 className="text-sm font-semibold">{t.mapColumns}</h3>
        {fixes.length > 0 && (
          <details className="mb-3 rounded-xl bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
            <summary className="cursor-pointer font-medium">{lang === "it" ? `Corregí ${fixes.length} cosas automáticamente` : `Fixed ${fixes.length} things automatically`}</summary>
            <ul className="mt-2 max-h-64 space-y-1 overflow-y-auto">
              {fixes.map((f, i) => <li key={i}>{lang === "it" ? "Fila" : "Row"} {f.row} · {f.field}: <s className="text-emerald-700/70">{f.from || "∅"}</s> → <b>{f.to || "∅"}</b> <span className="text-emerald-700/70">({f.why})</span></li>)}
            </ul>
          </details>
        )}
        <p className="mb-3 text-xs text-muted">{t.mapIntro}{remembered && (lang === "it" ? " Correspondencia recordada de tu última carga." : " Mapping remembered from your last upload.")}</p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted">
              <tr><th className="py-2 pr-3 font-medium">{t.file}</th><th className="py-2 pr-3 font-medium">{t.sample}</th><th className="py-2 font-medium">Tudela Draws CRM</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {headers.map((h, i) => (
                <tr key={i}>
                  <td className="py-2 pr-3 font-medium">{h || <i className="text-stone-400">({i + 1})</i>}</td>
                  <td className="max-w-[16rem] truncate py-2 pr-3 text-xs text-muted">{rows.slice(0, 3).map((r) => String(r[i] ?? "")).filter(Boolean).join(" · ")}</td>
                  <td className="py-2">
                    <Select value={mapping[i]} onChange={(e) => setMapping((m) => m.map((x, j) => (j === i ? (e.target.value as ImportField) : x)))} className={clsx("py-1.5", mapping[i] === "ignore" && "text-stone-400")}>
                      {FIELDS.map((f) => <option key={f} value={f} disabled={f !== "custom" && f !== "ignore" && mapping.includes(f) && mapping[i] !== f}>{FIELD_LABELS[f][lang]}</option>)}
                    </Select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-4 space-y-2 rounded-xl border border-line bg-stone-50 p-3 text-sm">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-xs font-medium text-muted">{lang === "it" ? "Estas personas son:" : "These people are:"}</span>
            <label className="inline-flex items-center gap-1.5"><input type="radio" name="audience" checked={audience === "consumer"} onChange={() => setAudience("consumer")} />{lang === "it" ? "Clientes finales (consumidores)" : "End customers"}</label>
            <label className="inline-flex items-center gap-1.5"><input type="radio" name="audience" checked={audience === "business"} onChange={() => setAudience("business")} />{lang === "it" ? "Empresas (tiendas, hoteles, marcas)" : "Businesses"}</label>
          </div>
          <input value={extraTags} onChange={(e) => setExtraTags(e.target.value)} placeholder={lang === "it" ? "Etiquetas para todos, ej. feria-2026, clientes-ig" : "Tags for everyone, e.g. show-2026, distributors"} className="w-full rounded-lg border border-line bg-white px-3 py-2 text-sm" />
        </div>
        <div className="mt-3">{originPicker}</div>
        {error && <p className="mt-3 text-sm text-red-700">{error}</p>}
        <div className="mt-4 flex items-center justify-between gap-2">
          <Button variant="ghost" onClick={reset}>{t.back}</Button>
          {!originReady && <span className="text-xs text-amber-800">{L("Say where these contacts are from first.", "Indica primero de dónde vienen los contactos.")}</span>}
          <Button onClick={analyze} disabled={pending || !originReady || !mapping.some((m) => ["first_name", "last_name", "full_name"].includes(m))}>{pending ? t.analyzing : t.analyze}</Button>
        </div>
      </Card>
    );

  // ---------------------------------------------------------------- done
  if (step === "done" && result)
    return (
      <Card>
        <div className="flex items-start gap-3">
          <CheckCircle2 className="mt-0.5 text-emerald-600" />
          <div className="flex-1">
            <h3 className="font-semibold">{t.importDone}</h3>
            <p className="text-sm text-muted">
              {lang === "it"
                ? `${result.created} contactos nuevos, ${result.updated} actualizados, ${result.claimed} compartidos con otro vendedor (decide el encargado).`
                : `${result.created} new contacts, ${result.updated} updated, ${result.claimed} shared with another Account Executive (manager decides).`}
            </p>
            {result.errors.length > 0 && (
              <ul className="mt-2 list-disc pl-5 text-xs text-red-700">
                {result.errors.slice(0, 20).map((e, i) => <li key={i}>{lang === "it" ? "Fila" : "Row"} {e.row}: {e.message}</li>)}
              </ul>
            )}
            <div className="mt-4 flex flex-wrap gap-2">
              <Link href="/contacts?owner=me" className="rounded-lg bg-brand-600 px-3.5 py-2 text-sm font-medium text-white">{t.contacts}</Link>
              <Button variant="secondary" onClick={reset}>{t.import}</Button>
              {result.batchId && <Button variant="ghost" disabled={pending} onClick={() => start(async () => { await undoImport(result.batchId!); reset(); })}>{t.undo}</Button>}
            </div>
          </div>
        </div>
      </Card>
    );

  // ---------------------------------------------------------------- review
  const visible = review.map((r, i) => ({ r, i })).filter(({ r }) => r.bucket === tab);
  const toImport = decisions().length;

  return (
    <Card title={<span>{t.review} · <span className="font-normal text-muted">{fileName}</span></span>}>
      {truncated && <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">{lang === "it" ? "El archivo tiene más de 5.000 filas: revisamos las primeras 5.000. Sube el resto en un segundo archivo." : "The file has more than 5,000 rows: we checked the first 5,000. Upload the rest as a second file."}</p>}
      <div className="-mx-1 mb-3 flex gap-1 overflow-x-auto pb-1">
        {BUCKETS.map((b) => (
          <button key={b} onClick={() => setTab(b)} className={clsx("shrink-0 rounded-full px-3 py-1.5 text-xs font-medium", tab === b ? "bg-ink text-white" : "bg-stone-100 text-stone-700 hover:bg-stone-200")}>
            {t[`bucket_${b}` as keyof typeof t]} <span className="tabular opacity-70">{counts[b]}</span>
          </button>
        ))}
      </div>

      {visible.length > 0 && ["new", "update", "conflict", "problem"].includes(tab) && (
        <div className="mb-2 flex gap-3 text-xs">
          <button className="text-brand-700 hover:underline" onClick={() => setInclude((s) => ({ ...s, ...Object.fromEntries(visible.map(({ i, r }) => [i, !r.draft.issues.some((x) => x.code === "missing_name")])) }))}>{lang === "it" ? "Seleccionar todos" : "Select all"}</button>
          <button className="text-muted hover:underline" onClick={() => setInclude((s) => ({ ...s, ...Object.fromEntries(visible.map(({ i }) => [i, false])) }))}>{lang === "it" ? "Ninguno" : "None"}</button>
        </div>
      )}

      <ul className="max-h-[60vh] divide-y divide-line overflow-auto rounded-xl border border-line">
        {visible.length === 0 && <li className="px-4 py-6 text-center text-sm text-muted">—</li>}
        {visible.map(({ r, i }) => {
          const d = r.draft;
          const blocked = d.issues.some((x) => x.code === "missing_name");
          return (
            <li key={i} className="flex gap-3 px-3 py-2.5 text-sm">
              {r.bucket !== "possible" && r.bucket !== "unchanged" && (
                <input type="checkbox" className="mt-1" checked={!!include[i]} disabled={blocked} onChange={(e) => setInclude((s) => ({ ...s, [i]: e.target.checked }))} />
              )}
              <div className="min-w-0 flex-1">
                <p className="font-medium">
                  {`${d.first_name} ${d.last_name}`.trim() || <i className="text-stone-400">{ISSUE_TEXT.missing_name[lang]}</i>}
                  <span className="font-normal text-muted">{d.company_name ? ` · ${d.company_name}` : ""}</span>
                  <span className="ml-2 text-xs font-normal text-stone-400">{lang === "it" ? "fila" : "row"} {d.row}</span>
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
                  {d.email && (
                    <Badge tone={EMAIL_TONE[emailFix[i] ? "unchecked" : r.email?.status ?? "unchecked"]} title={r.email ? EMAIL_REASON_TEXT[r.email.reason]?.[lang] : undefined}>
                      {emailFix[i] ?? d.email} · {emailFix[i] ? "✓" : label(EMAIL_STATUSES, r.email?.status ?? "unchecked", lang)}
                    </Badge>
                  )}
                  {r.email?.suggestion && !emailFix[i] && (
                    <button className="text-brand-700 underline" onClick={() => setEmailFix((s) => ({ ...s, [i]: r.email!.suggestion! }))}>
                      {lang === "it" ? "Usar" : "Use"} {r.email.suggestion}
                    </button>
                  )}
                  {r.email && r.email.status !== "valid" && !r.email.suggestion && <span className="text-muted">{EMAIL_REASON_TEXT[r.email.reason]?.[lang]}</span>}
                  {(d.mobile || d.phone) && <span className="text-muted">{d.mobile ?? d.phone}</span>}
                  {d.channel && <Badge>{label(CHANNELS, d.channel, lang)}</Badge>}
                  {d.status && <Badge>{label(CONTACT_STATUSES, d.status, lang)}</Badge>}
                  {d.province && <Badge>{d.province}</Badge>}
                </div>
                {d.issues.length > 0 && (
                  <p className="mt-1 text-xs text-amber-800">
                    {d.issues.map((x) => `${ISSUE_TEXT[x.code]?.[lang] ?? x.code}${x.value ? ` (${x.value})` : ""}`).join(" · ")}
                  </p>
                )}
                {r.matchId && (
                  <p className="mt-1 text-xs text-muted">
                    {t.sameAs} <Link href={`/contacts/${r.matchId}`} target="_blank" className="font-medium text-ink underline">{r.matchName}</Link>
                    {r.matchOwnerName ? ` · ${t.ownedBy} ${r.matchOwnerName}` : ""} · {r.reasons.join(", ")}
                  </p>
                )}
                {r.bucket === "update" && r.changes.length > 0 && (
                  <ul className="mt-1.5 space-y-0.5 text-xs">
                    {r.changes.map((c) => (
                      <li key={c.field}>
                        <label className="flex items-center gap-2">
                          <input type="checkbox" checked={!!acceptChange[`${i}:${c.field}`]} onChange={(e) => setAcceptChange((s) => ({ ...s, [`${i}:${c.field}`]: e.target.checked }))} />
                          <span className="text-muted">{FIELD_LABELS[c.field as ImportField]?.[lang] ?? c.field}:</span>
                          {c.from && <s className="text-stone-400">{c.from}</s>}
                          <b>{c.to}</b>
                          <span className={c.fill ? "text-emerald-700" : "text-amber-700"}>({c.fill ? t.willFill : t.willOverwrite})</span>
                        </label>
                      </li>
                    ))}
                  </ul>
                )}
                {r.bucket === "possible" && (
                  <div className="mt-2 flex flex-wrap gap-1.5 text-xs">
                    {(["skip", "merge", "create"] as PossibleChoice[]).map((ch) => (
                      <button key={ch} onClick={() => setPossible((s) => ({ ...s, [i]: ch }))} className={clsx("rounded-full border px-2.5 py-1", (possible[i] ?? "skip") === ch ? "border-ink bg-ink text-white" : "border-line bg-white")}>
                        {ch === "skip" ? (lang === "it" ? "Omitir" : "Skip") : ch === "merge" ? (lang === "it" ? "Es la misma persona" : "Same person") : (lang === "it" ? "Persona distinta: crear" : "Different person: create")}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <Button variant="ghost" onClick={() => setStep("map")}>{t.back}</Button>
        <div className="flex items-center gap-3">
          <span className="tabular text-xs text-muted">{toImport} {lang === "it" ? "filas por guardar" : "rows to save"}</span>
          <Button onClick={commit} disabled={pending || toImport === 0}>{pending ? t.committing : t.commit}</Button>
        </div>
      </div>
    </Card>
  );
}
