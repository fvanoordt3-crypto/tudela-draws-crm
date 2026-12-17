"use client";

import { myZone } from "@/lib/time-zones";
import { AddressSearch } from "@/components/address-search";
import { addrFromHit } from "@/lib/place";
import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Check, Minus, Package, Plus, Search, Send, X } from "lucide-react";
import { Modal } from "@/components/modal";
import { DateInput } from "@/components/date-input";
import { Button, Input, Textarea } from "@/components/ui";
import { AddressQuestion } from "@/components/address-offer";
import { sampleStart, type SampleStart } from "@/app/actions/samples";
import { sendSamples } from "@/components/sample-send";
import { logActivity } from "@/app/actions/contacts";
import { offerReason } from "@/lib/address-offer";
import { addressProblems, formatAddress, toAddr, type Addr } from "@/lib/orders";
import { addDays, localDate } from "@/lib/dates";
import { fuzzyScore } from "@/lib/fuzzy";
import { CATALOG_OPTIONS, LABEL_OPTIONS, LABEL_TEXT, PICKUP_SITES, SAMPLE_LEAD_DAYS, sampleSummary, validateSample, type LabelOption, type SampleDraft, type SampleItem } from "@/lib/sample-request";
import { sampleFollowUpDate, SAMPLE_FOLLOW_UP_DAYS } from "@/lib/sample-follow-up";
import { closeDraft, clearDraft, readDraft, writeDraft } from "@/lib/drafts";

type Mode = "request" | "given";
interface Form {
  mode: Mode; contactId: string; recipient: string; phone: string; requestName: string;
  delivery: "ship" | "pickup"; shipKind: "account" | "other"; ship: Addr; pickup: "" | "Miraflores" | "Barranco";
  neededBy: string; labels: LabelOption[]; labelOther: string; catalogs: string[]; catalogOther: string;
  items: SampleItem[]; note: string; followUp: string;
}
export const sampleDraftKey = (contactId: string | null | undefined, companyId: string | null | undefined) => `samples:${contactId || companyId || "x"}`;

const blankAddr: Addr = { street: "", city: "", state: "", zip: "" };

/**
 * Samples, from a contact, an account or a deal (Maurizio, 14 Dec 2026): ask customer service to
 * ship them (replaces the Sample Request Form spreadsheet), or just log samples handed over in
 * person. Both set the "How did the samples go?" follow-up.
 */
export function SampleRequest({ companyId, contactId, dealId, lang, onClose, onDone }: {
  companyId: string | null; contactId?: string | null; dealId?: string | null; lang: "en" | "it"; onClose: () => void; onDone?: (msg: string) => void;
}) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const key = sampleDraftKey(contactId, companyId);
  const today = localDate(new Date(), myZone());
  const [info, setInfo] = useState<SampleStart | null>(null);
  const [f, setF] = useState<Form>(() => {
    const d = readDraft<Form>(key)?.data;
    return d && Array.isArray(d.items) ? { ...d, ship: toAddr(d.ship) } : {
      mode: "request", contactId: contactId ?? "", recipient: "", phone: "", requestName: "", delivery: "ship", shipKind: "account", ship: blankAddr, pickup: "",
      neededBy: "", labels: ["front", "back"], labelOther: "", catalogs: [], catalogOther: "", items: [], note: "", followUp: sampleFollowUpDate(today),
    };
  });
  const up = (p: Partial<Form>) => setF((x) => ({ ...x, ...p }));
  useEffect(() => { writeDraft(key, f, true); }, [key, f]);

  useEffect(() => {
    sampleStart(companyId).then((r) => {
      setInfo(r);
      setF((x) => {
        const who = r.people.find((p) => p.id === (x.contactId || contactId)) ?? (r.people.length === 1 ? r.people[0] : null);
        return {
          ...x,
          contactId: x.contactId || who?.id || "",
          recipient: x.recipient || who?.name || "",
          phone: x.phone || who?.phone || "",
          requestName: x.requestName || [r.account, who?.name].filter(Boolean).join(" - "),
          ship: x.ship.street || x.shipKind === "other" ? x.ship : r.address,
          shipKind: !r.account ? "other" : x.shipKind,
        };
      });
    }).catch(() => setInfo({ account: null, address: blankAddr, hasAddress: false, people: [], to: "", cc: "", me: "", needsApproval: false, products: [] }));
  }, [companyId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Catalog search (typo-tolerant, like the rest of the CRM).
  const [q, setQ] = useState("");
  const hits = useMemo(() => {
    const list = info?.products ?? [];
    if (!q.trim()) return [];
    return list.map((p) => ({ p, s: fuzzyScore(q, `${p.sku} ${p.name} ${p.category} ${p.brand}`) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 8).map((x) => x.p);
  }, [info, q]);
  const add = (sku: string, name: string) => { setF((x) => (x.items.some((i) => (i.sku || i.name) === (sku || name)) ? x : { ...x, items: [...x.items, { sku, name, units: 1 }] })); setQ(""); };
  const setUnits = (i: number, n: number) => setF((x) => ({ ...x, items: x.items.map((it, k) => (k === i ? { ...it, units: Math.max(1, Math.min(99, n || 1)) } : it)) }));
  const drop = (i: number) => setF((x) => ({ ...x, items: x.items.filter((_, k) => k !== i) }));
  const pick = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  const pickPerson = (id: string) => {
    const p = info?.people.find((x) => x.id === id);
    up({ contactId: id, recipient: p?.name ?? f.recipient, phone: p?.phone ?? f.phone });
  };
  const setShipKind = (k: "account" | "other") => up({ shipKind: k, ship: k === "account" ? (info?.address ?? blankAddr) : blankAddr });

  const draft: SampleDraft = {
    company_id: companyId, contact_id: f.contactId || contactId || null, deal_id: dealId ?? null, request_name: f.requestName, recipient: f.recipient, phone: f.phone,
    delivery: f.delivery, ship_kind: f.shipKind, ship: f.ship, pickup_site: f.pickup, needed_by: f.neededBy, labels: f.labels, label_other: f.labelOther,
    catalogs: f.catalogs, catalog_other: f.catalogOther, items: f.items, note: f.note, follow_up_on: f.followUp,
  };
  const check = validateSample(draft, today);
  const rush = !!f.neededBy && f.neededBy >= today && f.neededBy < addDays(today, SAMPLE_LEAD_DAYS);

  // "Save as this account's address?": only when shipping to the account and the address is new or different.
  const shipText = formatAddress(f.ship);
  const askAddr = !!info?.account && f.mode === "request" && f.delivery === "ship" && f.shipKind === "account" && addressProblems(f.ship, { en: "", it: "" }).length === 0 && !!offerReason(info.address.street ? info.address : null, f.ship);
  const [addrAnswer, setAddrAnswer] = useState<{ for: string; save: boolean } | null>(null);
  const answered = addrAnswer?.for === shipText ? addrAnswer : null;

  const [problems, setProblems] = useState<string[]>([]);
  const [result, setResult] = useState<{ text: string; mailto?: string } | null>(null);
  const [busy, start] = useTransition();
  const router = useRouter();

  const finish = (text: string, mailto?: string) => {
    clearDraft(key);
    setResult({ text, mailto });
    onDone?.(text);
    router.refresh();
  };
  const dayText = (d: string | null) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString(lang === "it" ? "es-PE" : "en-US", { weekday: "short", day: "numeric", month: "short" }) : "");

  const send = () => start(async () => {
    setProblems([]);
    if (!check.ok) { setProblems(check.problems.map((p) => p[lang])); return; }
    const r = await sendSamples(draft, askAddr && !!answered?.save, lang);
    if (!r.ok) { setProblems("problems" in r && r.problems ? r.problems.map((p) => p[lang]) : [("error" in r && r.error) || L("Not sent. Try again.", "No enviado. Intenta de nuevo.")]); return; }
    const fu = r.followUpOn ? L(` We'll ask "How did the samples go?" on ${dayText(r.followUpOn)}.`, ` Te preguntamos "¿Cómo te fue con las muestras?" el ${dayText(r.followUpOn)}.`) : "";
    const ccTxt = r.cc ? L(`, copy to ${r.cc}`, `, copia a ${r.cc}`) : "";
    if (r.sent === "mailbox") return finish(L(`Sent to ${r.to}${ccTxt}, with the request form attached. Logged here.${fu}`, `Enviada a ${r.to}${ccTxt}, con el formulario adjunto. Registrada aquí.${fu}`));
    // No connected mailbox: download the Excel, then open the email app; the rep attaches the file.
    openInEmailApp(r.file!, r.mailto ?? "");
    finish(L(`The request form is downloading and your email app opens addressed to ${r.to}${ccTxt}: attach the Excel and press Send. Logged here.${fu}`, `El formulario se está descargando y tu app de correo se abre para ${r.to}${ccTxt}: adjunta el Excel y presiona Enviar. Registrada aquí.${fu}`), r.mailto);
  });

  const logGiven = () => start(async () => {
    setProblems([]);
    if (!f.items.length && !f.note.trim()) { setProblems([L("Pick the items you gave, or write them in the note.", "Elige los artículos entregados o escríbelos en la nota.")]); return; }
    const fd = new FormData();
    if (draft.contact_id) fd.set("contact_id", draft.contact_id);
    if (companyId) fd.set("company_id", companyId);
    if (dealId) fd.set("deal_id", dealId);
    fd.set("type", "sample");
    fd.set("follow_up_on", f.followUp);
    fd.set("body", [sampleSummary(f.items), L("Handed over in person", "Entregados en persona"), f.note.trim()].filter(Boolean).join(" · "));
    const r = await logActivity(fd).catch(() => ({ error: L("Couldn't log it.", "No registrado.") }));
    if (r && "error" in r && r.error) { setProblems([r.error]); return; }
    const day = r && "followUpOn" in r ? (r.followUpOn as string) : null;
    finish(L(`Logged.${day ? ` We'll ask "How did the samples go?" on ${dayText(day)}.` : ""}`, `Registrado.${day ? ` Te preguntamos "¿Cómo te fue con las muestras?" el ${dayText(day)}.` : ""}`));
  });

  if (result) return (
    <div className="space-y-3">
      <p className="flex items-start gap-2 text-sm text-emerald-800"><Check size={18} className="mt-0.5 shrink-0" />{result.text}</p>
      {result.mailto && <a href={result.mailto} className="text-xs font-medium text-brand-700 underline">{L("Open the email again", "Reabrir el correo")}</a>}
      <div className="flex items-center gap-3"><Button size="sm" onClick={onClose}>{L("Done", "Hecho")}</Button><a href="/samples" className="text-xs font-medium text-brand-700 underline">{L("All my samples", "Todas mis muestras")}</a></div>
    </div>
  );

  const chip = (on: boolean) => `rounded-full border px-2.5 py-1 text-xs font-medium ${on ? "border-brand-600 bg-brand-600 text-white" : "border-line bg-white text-stone-700 hover:border-brand-500/40"}`;
  const label = "block text-xs font-medium text-muted";

  return (
    <div className="space-y-3 text-sm">
      <div className="pr-10">
        <p className="flex items-center gap-1.5 font-semibold"><Package size={16} className="text-brand-700" /> {L("Samples", "Muestras")}{info?.account ? ` · ${info.account}` : ""}</p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          <button type="button" className={chip(f.mode === "request")} onClick={() => up({ mode: "request" })}>{L("Request from customer service", "Pedir al equipo de pedidos")}</button>
          <button type="button" className={chip(f.mode === "given")} onClick={() => up({ mode: "given" })}>{L("I already gave them", "Ya las entregué")}</button>
        </div>
      </div>

      {f.mode === "request" && (
        <>
          <div className="grid gap-2 sm:grid-cols-2">
            {!!info?.people.length && (
              <label className={label}>{L("Contact", "Contacto")}
                <select value={f.contactId} onChange={(e) => pickPerson(e.target.value)} className="mt-0.5 w-full rounded-lg border border-line bg-white px-2 py-2 text-sm">
                  <option value="">{L("Someone else", "Otra persona")}</option>
                  {info.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </label>
            )}
            <label className={label}>{L("Recipient name", "Nombre del destinatario")}<Input value={f.recipient} onChange={(e) => up({ recipient: e.target.value })} /></label>
            <label className={label}>{L("Phone", "Teléfono")}<Input type="tel" value={f.phone} onChange={(e) => up({ phone: e.target.value })} /></label>
            <label className={label}>{L("Request name (for customer service)", "Nombre de la solicitud (para el equipo de pedidos)")}<Input value={f.requestName} onChange={(e) => up({ requestName: e.target.value })} placeholder={L("e.g. Nduja Barsella BEK", "ej. Muestras colección verano para Surf Shop")} /></label>
          </div>

          <div className="space-y-1.5">
            <div className="flex flex-wrap gap-1.5">
              <button type="button" className={chip(f.delivery === "ship" && f.shipKind === "account")} disabled={!info?.account} onClick={() => { up({ delivery: "ship" }); setShipKind("account"); }}>{L("Ship to the account", "Enviar al cliente")}</button>
              <button type="button" className={chip(f.delivery === "ship" && f.shipKind === "other")} onClick={() => { up({ delivery: "ship" }); setShipKind("other"); }}>{L("Ship to another address (e.g. home)", "Enviar a otra dirección (ej. casa)")}</button>
              <button type="button" className={chip(f.delivery === "pickup")} onClick={() => up({ delivery: "pickup" })}>{L("Pick-up", "Recojo")}</button>
            </div>
            {f.delivery === "ship" ? (
              <div className="grid grid-cols-6 gap-2">
                <AddressSearch className="col-span-6" value={f.ship.street} onChange={(v) => up({ ship: { ...f.ship, street: v } })} onPick={(h) => up({ ship: addrFromHit(f.ship, h) })} placeholder={L("Start typing the address (street, number, suite)…", "Empieza a escribir la dirección (calle, número, dpto.)…")} lang={lang} />
                <Input className="col-span-3" value={f.ship.city} onChange={(e) => up({ ship: { ...f.ship, city: e.target.value } })} placeholder={L("City", "Ciudad")} />
                <Input className="col-span-1" value={f.ship.state} maxLength={2} onChange={(e) => up({ ship: { ...f.ship, state: e.target.value.toUpperCase() } })} placeholder="NJ" />
                <Input className="col-span-2" inputMode="numeric" value={f.ship.zip} onChange={(e) => up({ ship: { ...f.ship, zip: e.target.value } })} placeholder="ZIP" />
              </div>
            ) : (
              <div className="flex flex-wrap gap-1.5">{PICKUP_SITES.map((s) => <button key={s} type="button" className={chip(f.pickup === s)} onClick={() => up({ pickup: s })}>{s}</button>)}</div>
            )}
            {askAddr && !answered && info?.account && (
              <AddressQuestion name={info.account} current={info.address.street ? formatAddress(info.address) : null} next={shipText} lang={lang} onYes={() => setAddrAnswer({ for: shipText, save: true })} onOnce={() => setAddrAnswer({ for: shipText, save: false })} />
            )}
            {askAddr && answered?.save && <p className="text-xs text-brand-700">{L("This address will be saved on the account when you send.", "La dirección se guardará en el cliente al enviar.")}</p>}
          </div>

          <label className={label}>{f.delivery === "pickup" ? L("Pick-up date", "Fecha de recojo") : L("Must arrive by", "Debe llegar antes del")}
            <DateInput future value={f.neededBy} onChange={(v) => up({ neededBy: v })} lang={lang} />
          </label>
          {rush && <p className="flex items-start gap-1.5 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900"><AlertTriangle size={14} className="mt-0.5 shrink-0" />{L(`Customer service needs one week. It goes out marked RUSH.`, `El equipo de pedidos pide una semana. Sale marcada como URGENTE.`)}</p>}
        </>
      )}

      <div className="space-y-1.5">
        <p className={label}>{f.mode === "request" ? L("Items and units", "Artículos y unidades") : L("What did you give?", "¿Qué entregaste?")}</p>
        <div className="relative">
          <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-stone-400" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={info ? L("Search the catalog (name or item #)", "Buscar en el catálogo (nombre o código)") : L("Loading the catalog…", "Cargando el catálogo…")} className="pl-8" disabled={!info} />
          {hits.length > 0 && (
            <ul className="absolute z-20 mt-1 max-h-64 w-full overflow-y-auto rounded-lg border border-line bg-white shadow-lg">
              {hits.map((p) => (
                <li key={p.sku || p.name}><button type="button" onClick={() => add(p.sku, p.name)} className="block w-full px-3 py-1.5 text-left hover:bg-stone-50">
                  <span className="block truncate">{p.name}</span><span className="block truncate text-xs text-muted">{[p.sku, p.pack].filter(Boolean).join(" · ")}</span>
                </button></li>
              ))}
            </ul>
          )}
        </div>
        {f.items.length > 0 && (
          <ul className="divide-y divide-line rounded-lg border border-line bg-white">
            {f.items.map((it, i) => (
              <li key={it.sku || it.name} className="flex items-center gap-2 px-2.5 py-1.5">
                <span className="min-w-0 flex-1"><span className="block truncate">{it.name}</span>{it.sku && <span className="block text-xs text-muted">{it.sku}</span>}</span>
                <button type="button" aria-label="-" onClick={() => setUnits(i, it.units - 1)} className="rounded border border-line p-1"><Minus size={12} /></button>
                <input inputMode="numeric" value={it.units} onChange={(e) => setUnits(i, Number(e.target.value.replace(/\D/g, "")))} className="w-10 rounded border border-line px-1 py-0.5 text-center" aria-label={L("Units", "Unidades")} />
                <button type="button" aria-label="+" onClick={() => setUnits(i, it.units + 1)} className="rounded border border-line p-1"><Plus size={12} /></button>
                <button type="button" aria-label={L("Remove", "Quitar")} onClick={() => drop(i)} className="p-1 text-stone-400 hover:text-red-700"><X size={14} /></button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {f.mode === "request" && (
        <div className="grid gap-2 sm:grid-cols-2">
          <div><p className={label}>{L("Labels", "Etiquetas")}</p>
            <div className="mt-1 flex flex-wrap gap-1.5">{LABEL_OPTIONS.map((o) => <button key={o} type="button" className={chip(f.labels.includes(o))} onClick={() => up({ labels: o === "none" ? (f.labels.includes("none") ? [] : ["none"]) : pick(f.labels.filter((x) => x !== "none"), o) })}>{LABEL_TEXT[o][lang]}</button>)}</div>
          </div>
          <div><p className={label}>{L("Catalogs to include", "Catálogos por incluir")}</p>
            <div className="mt-1 flex flex-wrap gap-1.5">{CATALOG_OPTIONS.map((c) => <button key={c} type="button" className={chip(f.catalogs.includes(c))} onClick={() => up({ catalogs: pick(f.catalogs, c) })}>{c}</button>)}</div>
          </div>
        </div>
      )}

      <label className={label}>{L("Notes", "Notas")}
        <Textarea rows={2} value={f.note} onChange={(e) => up({ note: e.target.value })} placeholder={f.mode === "request" ? L("e.g. Label as: Sample for Elie Massoud. New items not in the catalog go here too.", "ej. Etiqueta: Muestra para Lucía Ramos. También artículos nuevos que no están en el catálogo.") : L("Optional", "Opcional")} />
      </label>

      <label className="flex flex-wrap items-center gap-2 text-xs text-muted">
        {L(`Ask me how they went on (default ${SAMPLE_FOLLOW_UP_DAYS} days)`, `Pregúntame cómo fue el (normalmente en ${SAMPLE_FOLLOW_UP_DAYS} días)`)}
        <DateInput future size="sm" value={f.followUp} onChange={(v) => up({ followUp: v })} lang={lang} clearable={false} />
      </label>

      {problems.length > 0 && <ul className="space-y-0.5 rounded-lg bg-red-50 px-2.5 py-1.5 text-xs text-red-800">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
      {f.mode === "request" && info && (
        <p className="text-xs text-muted">{info.needsApproval ? L("A manager approves it first (you get a notification), then it goes to customer service with the request form as Excel.", "Primero la aprueba un encargado (recibes una notificación), luego va al equipo de pedidos con el formulario en Excel.") : info.to ? L(`Goes to ${info.to}${info.cc ? `, copy to ${info.cc}` : ""}, with the request form as Excel.`, `Va a ${info.to}${info.cc ? `, copia a ${info.cc}` : ""}, con el formulario en Excel.`) : L("Customer service's email isn't set yet (Team page → Orders).", "El correo del equipo de pedidos aún no está configurado (Equipo → Pedidos).")}</p>
      )}
      <div className="flex flex-wrap gap-2">
        {f.mode === "request"
          ? <Button size="sm" disabled={busy || (!info?.to && !info?.needsApproval) || (askAddr && !answered)} onClick={send}><Send size={14} className="mr-1 inline" />{busy ? L("Sending…", "Enviando…") : info?.needsApproval ? L("Send for approval", "Enviar para aprobación") : L("Send request", "Enviar solicitud")}</Button>
          : <Button size="sm" disabled={busy} onClick={logGiven}>{busy ? "…" : L("Log it", "Registrar")}</Button>}
        <Button size="sm" variant="ghost" onClick={onClose}>{L("Close", "Cerrar")}</Button>
      </div>
    </div>
  );
}

/** No connected mailbox: download the request form, then open the email app ready to send. */
export function openInEmailApp(file: { base64: string; name: string }, mailto: string) {
  const bin = atob(file.base64); const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const a = document.createElement("a"); a.href = url; a.download = file.name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  window.location.href = mailto;
}

/** The one Samples button (contact page, account page, deal window). */
export function SampleRequestButton({ companyId, contactId, dealId, lang, className, label }: {
  companyId: string | null; contactId?: string | null; dealId?: string | null; lang: "en" | "it"; className?: string; label?: string;
}) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const key = sampleDraftKey(contactId, companyId);
  const [open, setOpen] = useState(false);
  // A request still open when the page went away (Back, reload, new version) opens again as it was.
  useEffect(() => { if (readDraft(key)?.open) setOpen(true); }, [key]);
  const close = () => { closeDraft(key); setOpen(false); };
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={className ?? "inline-flex items-center gap-1 rounded-full border border-line bg-white px-2.5 py-1 text-xs text-stone-600 hover:text-brand-700"}>
        <Package size={13} /> {label ?? L("Samples", "Muestras")}
      </button>
      {open && <Modal onClose={close} className="max-w-xl"><SampleRequest companyId={companyId} contactId={contactId} dealId={dealId} lang={lang} onClose={close} /></Modal>}
    </>
  );
}
