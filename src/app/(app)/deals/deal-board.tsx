"use client";

import { nf } from "@/lib/intl-cache";
import { DateInput } from "@/components/date-input";
import Link from "@/components/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { AlertTriangle, Plus, Trophy, X } from "lucide-react";
import { archiveDeal, moveDeal, saveDeal, searchContacts, setDealTemperature, setForecast, type ContactHit } from "@/app/actions/deals";
import { DEAL_KINDS, DEAL_STAGES, DEAL_TEMPERATURES, DEAL_TYPES, FORECAST_CALLS, LOST_REASONS, label } from "@/lib/picklists";
import { TempPicker } from "@/components/deal-temperature";
import { FORECAST_GROUPS, dealWarning, forecastGroup, isOpen, type DealRow, type ForecastGroup } from "@/lib/deals";
import { groupLabel } from "@/lib/pipeline-report";
import { fmtDate } from "@/lib/dates";
import { moneyTyping } from "@/lib/money-typing";
import { Button, Input, Label, Select, Textarea } from "@/components/ui";
import { Modal } from "@/components/modal";
import { CompanyPicker } from "@/components/company-picker";
import { BrokerSelect } from "@/components/broker-select";
import { Dictate } from "@/components/dictate";
import { SalesOrderButton } from "@/components/sales-order-button";
import { SampleRequestButton } from "@/components/sample-request";
import { useT } from "@/components/i18n-provider";
import { FOLLOW_UPS, dateIn } from "@/components/quick-add";

export type BoardDeal = DealRow & {
  lost_reason: string | null;
  notes: string | null;
  company_name: string | null;
  contact_name: string | null;
  owner_name: string | null;
  broker_name?: string | null;
};

const usd = (n: number | null) => (n == null ? "" : nf("es-PE", { style: "currency", currency: "PEN", maximumFractionDigits: 0 }).format(n));

type Preset = { contact_id: string; contact_name: string; company_id: string | null; company_name: string | null; broker?: { id: string; name: string } } | null;

export function DealBoard({ deals, today, canEdit, meId, manager, openNew, preset, openId, view = "stage", monthWon = [], monthName = "", periodLabel }: {
  deals: BoardDeal[]; today: string; canEdit: boolean; meId: string; manager: boolean; openNew: boolean; preset: Preset; openId?: string | null;
  /** "stage" = pipeline stages; "forecast" = this month's calls (Commit / Best case / Stretch / Not called / Won). */
  view?: "stage" | "forecast"; monthWon?: BoardDeal[]; monthName?: string; periodLabel?: string;
}) {
  const { lang } = useT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const router = useRouter();
  const [editing, setEditing] = useState<BoardDeal | "new" | null>(openNew ? "new" : (openId && deals.find((d) => d.id === openId)) || null);
  const [losing, setLosing] = useState<BoardDeal | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const [, start] = useTransition();
  const [local, setLocal] = useState(deals);
  useEffect(() => setLocal(deals), [deals]);

  const canMove = (d: BoardDeal) => canEdit && (d.owner_id === meId || manager);
  const move = (d: BoardDeal, stage: string, reason?: string) => {
    if (stage === d.stage) return;
    if (stage === "lost" && !reason) { setLosing(d); return; }
    setLocal((xs) => xs.map((x) => (x.id === d.id ? { ...x, stage, stage_changed_at: new Date().toISOString() } : x)));
    start(async () => {
      const r = await moveDeal(d.id, stage, reason);
      if (r.error) setErr(r.error);
      router.refresh();
    });
  };

  const call = (d: BoardDeal, value: string, toggle = true) => {
    const next = toggle && d.forecast === value ? null : value || null;
    if (next === (d.forecast ?? null)) return;
    setLocal((xs) => xs.map((x) => (x.id === d.id ? { ...x, forecast: next } : x)));
    start(async () => {
      const r = await setForecast(d.id, next ?? "");
      if (r.error) setErr(r.error);
      router.refresh();
    });
  };
  // Deal temperature (Michele, 16 Dec): one tap on the card.
  const heat = (d: BoardDeal, value: string | null) => {
    setLocal((xs) => xs.map((x) => (x.id === d.id ? { ...x, temperature: value } : x)));
    start(async () => {
      const r = await setDealTemperature(d.id, value ?? "");
      if (r.error) setErr(r.error);
      router.refresh();
    });
  };
  const monthEnd = (() => { const [y, m] = today.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); })();
  const monthStart = `${today.slice(0, 7)}-01`;

  // Board columns: pipeline stages, or this month's forecast calls (Juandiego, 11 Dec).
  type Col = { value: string; title: string; open: boolean; items: BoardDeal[]; drop: (d: BoardDeal) => void; empty: string };
  const byStage = (): Col[] => DEAL_STAGES.map((st) => ({
    value: st.value, title: st[lang], open: st.open, items: local.filter((d) => d.stage === st.value), drop: (d) => move(d, st.value),
    empty: st.open ? L("Nothing here yet", "Aún nada") : periodLabel ? L(`None in ${periodLabel}`, `Ninguno en ${periodLabel}`) : L("None in this period", "Ninguno en el periodo"),
  }));
  const seen = new Set(local.map((d) => d.id));
  const pool = [...local, ...monthWon.filter((d) => !seen.has(d.id))];
  const group = (d: BoardDeal) => forecastGroup(d, monthStart, monthEnd);
  const byForecast = (): Col[] => FORECAST_GROUPS.map((g: ForecastGroup) => ({
    value: g, title: groupLabel(g, lang), open: g !== "won", items: pool.filter((d) => group(d) === g),
    drop: (d) => (g === "won" ? move(d, "won") : d.stage === "won" ? undefined : call(d, g === "uncalled" ? "" : g, false)),
    empty: g === "won" ? L(`None won in ${monthName} yet`, `Ninguno ganado en ${monthName}`) : g === "uncalled" ? L("Every deal closing this month has a call", "Todos los negocios del mes tienen pronóstico") : L("Drag a deal here", "Arrastra aquí un negocio"),
  }));
  const forecastView = view === "forecast";
  const columns = forecastView ? byForecast() : byStage();
  const later = forecastView ? local.filter((d) => isOpen(d) && !group(d)).length : 0;
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="hidden text-xs text-muted md:block">{forecastView
          ? L(`Deals expected to close by the end of ${monthName}. Drag a card to change its call.`, `Negocios que cierran antes de fin de ${monthName}. Arrastra una tarjeta para cambiar su pronóstico.`)
          : L("Drag a card to move it to the next stage.", "Arrastra una tarjeta para cambiar su etapa.")}</p>
        {canEdit && <Button onClick={() => setEditing("new")}><Plus size={16} /> {L("New deal", "Nuevo negocio")}</Button>}
      </div>
      {err && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{err}</p>}
      <div className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-3 md:mx-0 md:px-0">
        {columns.map((col) => {
          const items = col.items;
          const total = items.reduce((a, d) => a + (d.value ?? 0), 0);
          return (
            <section
              key={col.value}
              onDragOver={(e) => { if (dragId) { e.preventDefault(); setOver(col.value); } }}
              onDragLeave={() => setOver((o) => (o === col.value ? null : o))}
              onDrop={(e) => {
                e.preventDefault();
                const d = pool.find((x) => x.id === dragId);
                setDragId(null); setOver(null);
                if (d) col.drop(d);
              }}
              className={clsx(
                "flex w-[78vw] max-w-[17rem] shrink-0 snap-start flex-col rounded-2xl border p-2 md:w-60",
                over === col.value ? "border-brand-400 bg-brand-50/60" : "border-line bg-stone-50/70",
                !col.open && "md:w-52",
              )}
            >
              <header className="flex items-baseline justify-between px-1.5 pb-2 pt-1">
                <h2 className="text-sm font-semibold">{col.title} <span className="font-normal text-muted">{items.length}</span></h2>
                <span className="tabular text-xs text-muted">{usd(total)}</span>
              </header>
              <div className="flex flex-col gap-2">
                {items.map((d) => {
                  const warn = dealWarning(d, today);
                  return (
                    <article
                      key={d.id}
                      draggable={canMove(d)}
                      onDragStart={() => setDragId(d.id)}
                      onDragEnd={() => { setDragId(null); setOver(null); }}
                      className={clsx("rounded-xl border bg-white p-3 text-sm shadow-sm", warn ? "border-amber-300" : "border-line", canMove(d) && "cursor-grab active:cursor-grabbing")}
                    >
                      <button type="button" onClick={() => setEditing(d)} className="block w-full text-left">
                        <p className="font-medium leading-snug hover:text-brand-700">{d.name}</p>
                        <p className="truncate text-xs text-muted">{[d.company_name, d.contact_name].filter(Boolean).join(" · ") || label(DEAL_KINDS, d.kind, lang)}</p>
                        {d.broker_name && <p className="truncate text-xs text-muted">{L("via broker", "vía intermediario")} {d.broker_name}</p>}
                      </button>
                      <div className="mt-2 flex items-center justify-between gap-2 text-xs">
                        <span className="tabular font-medium">{usd(d.value) || <span className="text-stone-400">{L("no value", "sin valor")}</span>}{d.deal_type && <span className="ml-1.5 rounded-full bg-stone-100 px-1.5 py-0.5 font-normal text-stone-600">{label(DEAL_TYPES, d.deal_type, lang)}</span>}</span>
                        {manager && d.owner_name && <span className="truncate text-muted">{d.owner_name.split(" ")[0]}</span>}
                      </div>
                      {col.open && (canMove(d) || d.temperature) && (
                        <div className="mt-2 flex items-center gap-1.5">
                          <span className="text-[10px] uppercase tracking-wide text-muted">{L("Temp.", "Temp.")}</span>
                          <TempPicker value={d.temperature} lang={lang} disabled={!canMove(d)} onPick={(v) => heat(d, v)} />
                        </div>
                      )}
                      {forecastView && col.open && <p className="mt-1 text-[11px] text-muted">{label(DEAL_STAGES, d.stage, lang)}{d.expected_close ? ` · ${L("close", "cierre")} ${fmtDate(d.expected_close, lang)}` : ""}</p>}
                      {col.open && (
                        <p className={clsx("mt-1.5 flex items-center gap-1 text-xs", warn ? "text-amber-800" : "text-muted")}>
                          {warn && <AlertTriangle size={12} className="shrink-0" />}
                          <span className="truncate">
                            {warn === "no_next_step" ? L("No next step", "Sin próximo paso")
                              : warn === "stuck" ? L("Stuck in this stage 3+ weeks", "Parado hace 3+ semanas")
                              : `${fmtDate(d.next_step_at, lang)}${d.next_step ? ` · ${d.next_step}` : ""}`}
                          </span>
                        </p>
                      )}
                      {col.open && (d.forecast || (d.expected_close && d.expected_close <= monthEnd)) && (
                        // This month's forecast call, as discussed in the weekly forecast meeting.
                        <div className="mt-2 flex items-center gap-1" aria-label={L("Forecast call", "Pronóstico")}>
                          {!d.forecast && <span className="mr-0.5 text-[10px] font-medium uppercase tracking-wide text-amber-800">{L("Call it", "Pronosticar")}</span>}
                          {FORECAST_CALLS.map((f) => (
                            <button key={f.value} type="button" disabled={!canMove(d)} title={f.hint[lang]} onClick={() => call(d, f.value)}
                              className={clsx("rounded-full border px-1.5 py-0.5 text-[10px] leading-none", d.forecast === f.value ? "border-brand-600 bg-brand-600 text-white" : "border-line text-stone-600 hover:bg-stone-50", !canMove(d) && d.forecast !== f.value && "opacity-40")}>
                              {f[lang]}
                            </button>
                          ))}
                        </div>
                      )}
                      {d.stage === "lost" && d.lost_reason && <p className="mt-1 text-xs text-muted">{label(LOST_REASONS, d.lost_reason, lang)}</p>}
                      {d.stage === "won" && <p className="mt-1 flex items-center gap-1 text-xs text-emerald-700"><Trophy size={12} /> {fmtDate(d.closed_at, lang)}</p>}
                      {canMove(d) && (
                        // Phones can't drag: a stage menu does the same job.
                        <Select aria-label={L("Stage", "Etapa")} value={d.stage} onChange={(e) => move(d, e.target.value)} className="mt-2 py-1 text-xs md:hidden">
                          {DEAL_STAGES.map((s) => <option key={s.value} value={s.value}>{s[lang]}</option>)}
                        </Select>
                      )}
                    </article>
                  );
                })}
                {!items.length && <p className="px-1.5 pb-2 text-xs text-stone-400">{col.empty}</p>}
              </div>
            </section>
          );
        })}
      </div>

      {forecastView && later > 0 && <p className="text-xs text-muted">{L(`${later} more open deal${later === 1 ? "" : "s"} expected to close after ${monthName}. See them in By stage.`, `Otros ${later} negocios abiertos cierran después de ${monthName}. Los encuentras en Por etapa.`)}</p>}
      {editing && <DealForm deal={editing === "new" ? null : editing} preset={editing === "new" ? preset : null} canEdit={canEdit && (editing === "new" || canMove(editing))} onClose={() => setEditing(null)} />}
      {losing && (
        <Modal onClose={() => setLosing(null)} align="center" className="max-w-sm">
          <h2 className="mb-1 text-base font-semibold">{L("Why was it lost?", "¿Por qué se perdió?")}</h2>
          <p className="mb-3 text-sm text-muted">{L("This feeds the loss report, so we learn what to fix.", "Sirve para el reporte de pérdidas, para entender qué mejorar.")}</p>
          <div className="flex flex-wrap gap-2">
            {LOST_REASONS.map((r) => (
              <Button key={r.value} variant="secondary" size="sm" onClick={() => { const d = losing; setLosing(null); move(d, "lost", r.value); }}>{r[lang]}</Button>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
}

/** Money box that shows thousands separators while typing: 10000 -> 10,000. The server strips the commas. */
function MoneyInput({ name, defaultValue }: { name: string; defaultValue: number | string | null }) {
  const fmt = moneyTyping;
  const [v, setV] = useState(defaultValue === null || defaultValue === "" ? "" : fmt(String(defaultValue)));
  return <Input name={name} inputMode="decimal" value={v} onChange={(e) => setV(fmt(e.target.value))} placeholder="S/" />;
}

function ContactPicker({ initial, companyId, companyName }: { initial: { id: string; name: string } | null; companyId: string | null; companyName: string | null }) {
  const { lang } = useT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [picked, setPicked] = useState<{ id: string; name: string; company_id?: string | null; company_name?: string | null } | null>(initial);
  const [text, setText] = useState("");
  const [hits, setHits] = useState<ContactHit[]>([]);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const id = setTimeout(() => searchContacts(text, companyId).then(setHits).catch(() => setHits([])), 180);
    return () => clearTimeout(id);
  }, [text, open, companyId]);
  // A company chosen and no contact yet: if only one person works there, they are the main contact
  // (one tap to clear). Otherwise their people are listed first as soon as the box is tapped.
  useEffect(() => {
    if (!companyId || picked) return;
    let live = true;
    searchContacts("", companyId).then((h) => {
      if (!live) return;
      setHits(h);
      if (h.length === 1) setPicked({ id: h[0].id, name: h[0].full_name, company_id: h[0].company_id, company_name: h[0].company_name });
    }).catch(() => {});
    return () => { live = false; };
  }, [companyId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);
  if (picked) {
    const elsewhere = companyId && picked.company_id !== undefined && picked.company_id !== companyId;
    return (
      <div>
        <div className="flex items-center justify-between rounded-lg border border-line bg-stone-50 px-3 py-2 text-sm">
          <input type="hidden" name="contact_id" value={picked.id} />
          <span className="truncate">{picked.name}{picked.company_name && <span className="text-xs text-muted"> · {picked.company_name}</span>}</span>
          <button type="button" onClick={() => setPicked(null)} className="text-muted hover:text-ink" aria-label="Clear"><X size={15} /></button>
        </div>
        {elsewhere && (
          <p className="mt-1 flex items-start gap-1 text-xs text-amber-800"><AlertTriangle size={13} className="mt-0.5 shrink-0" />
            {picked.company_name
              ? L(`${picked.name} works at ${picked.company_name}, not ${companyName ?? "this company"}. Fine for a broker; otherwise pick someone from ${companyName ?? "the company"}.`, `${picked.name} trabaja para ${picked.company_name}, no para ${companyName ?? "esta empresa"}. Está bien para un intermediario; si no, elige a alguien de ${companyName ?? "esta empresa"}.`)
              : L(`${picked.name} has no company yet. Fine, or pick someone from ${companyName ?? "the company"}.`, `${picked.name} aún no tiene empresa. Está bien, o elige a alguien de ${companyName ?? "esta empresa"}.`)}
          </p>
        )}
      </div>
    );
  }
  return (
    <div ref={box} className="relative">
      <Input value={text} autoComplete="off" placeholder={companyName ? L(`People at ${companyName}, or search anyone`, `Personas de ${companyName}, o busca a cualquiera`) : L("Search a person", "Buscar una persona")} onFocus={() => setOpen(true)} onChange={(e) => { setText(e.target.value); setOpen(true); }} />
      {open && hits.length > 0 && (
        <ul className="absolute z-10 mt-1 max-h-56 w-full overflow-auto rounded-xl border border-line bg-white py-1 shadow-lg">
          {!text.trim() && companyId && <li className="px-3 pb-1 pt-1.5 text-[11px] font-medium uppercase tracking-wide text-muted">{L(`People at ${companyName ?? "this company"}`, `Personas de ${companyName ?? "esta empresa"}`)}</li>}
          {hits.map((h) => (
            <li key={h.id}>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => { setPicked({ id: h.id, name: h.full_name, company_id: h.company_id, company_name: h.company_name }); setOpen(false); }} className="w-full px-3 py-2 text-left text-sm hover:bg-stone-50">
                {h.full_name}{h.company_name && <span className="text-xs text-muted"> · {h.company_name}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function DealForm({ deal: d, preset, canEdit, onClose }: { deal: BoardDeal | null; preset?: Preset; canEdit: boolean; onClose: () => void }) {
  const { lang } = useT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const router = useRouter();
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();
  const [stage, setStage] = useState(d?.stage ?? "new");
  const [due, setDue] = useState(d?.next_step_at ?? dateIn(7));
  const notes = useRef<HTMLTextAreaElement>(null);
  const companyName = d?.company_name ?? preset?.company_name ?? null;
  const companyId = d?.company_id ?? preset?.company_id ?? null;
  // A company picked in this form (new deal from the Deals page): its people are offered as main contact.
  const [pickedCo, setPickedCo] = useState<{ id: string; name: string } | null>(null);
  const contact = d?.contact_id ? { id: d.contact_id, name: d.contact_name ?? "" } : preset?.contact_id ? { id: preset.contact_id, name: preset.contact_name } : null;

  return (
    <Modal onClose={onClose} className="max-w-lg">
      <h2 className="mb-4 text-base font-semibold">{d ? L("Deal", "Negocio") : L("New deal", "Nuevo negocio")}</h2>
      <form
        action={(f) => start(async () => {
          const r = await saveDeal(d?.id ?? null, f);
          if (r.error) { setErr(r.error); return; }
          router.refresh();
          onClose();
        })}
        className="grid grid-cols-2 gap-3"
      >
        <fieldset disabled={!canEdit} className="contents">
          <label className="col-span-2"><Label>{L("What are you trying to win?", "¿Qué quieres lograr?")}</Label><Input name="name" defaultValue={d?.name ?? ""} required autoFocus={!d} placeholder={L("e.g. Prosciutto line at Gulf Coast Gourmet", "ej. Colección cápsula con marca de surf")} /></label>
          <label><Label>{L("Type", "Tipo")}</Label><Select name="kind" defaultValue={d?.kind ?? "new_account"}>{DEAL_KINDS.map((k) => <option key={k.value} value={k.value}>{k[lang]}</option>)}</Select></label>
          <label><Label>{L("Brand type", "Tipo de marca")}</Label><Select name="deal_type" defaultValue={d?.deal_type ?? ""}><option value="">—</option>{DEAL_TYPES.map((k) => <option key={k.value} value={k.value}>{k[lang]}</option>)}</Select></label>
          <label><Label>{L("Stage", "Etapa")}</Label><Select name="stage" value={stage} onChange={(e) => setStage(e.target.value)}>{DEAL_STAGES.map((s) => <option key={s.value} value={s.value}>{s[lang]} ({s.probability}%)</option>)}</Select></label>
          {stage === "lost" && <label className="col-span-2"><Label>{L("Why was it lost?", "¿Por qué se perdió?")}</Label><Select name="lost_reason" defaultValue={d?.lost_reason ?? "other"}>{LOST_REASONS.map((r) => <option key={r.value} value={r.value}>{r[lang]}</option>)}</Select></label>}
          <label><Label hint={L("first year, USD", "primer año, S/")}>{L("Value", "Valor")}</Label><MoneyInput name="value" defaultValue={d?.value ?? null} /></label>
          <label><Label hint={L("optional", "opcional")}>{L("Expected close", "Cierre esperado")}</Label><DateInput name="expected_close" defaultValue={d?.expected_close ?? ""} lang={lang} /></label>
          {stage !== "won" && stage !== "lost" && (
            <label className="col-span-2"><Label hint={L("how keen the buyer is on this deal, not your relationship with the person", "qué tanto le interesa al cliente este negocio, no la relación con la persona")}>{L("Deal temperature", "Temperatura del negocio")}</Label>
              <Select name="temperature" defaultValue={d?.temperature ?? ""}>
                <option value="">{L("Not set", "Sin definir")}</option>
                {DEAL_TEMPERATURES.map((t) => <option key={t.value} value={t.value}>{t[lang]}: {t.hint[lang]}</option>)}
              </Select>
            </label>
          )}
          {stage !== "won" && stage !== "lost" && (
            <label className="col-span-2"><Label hint={L("for the month it closes", "para el mes de cierre")}>{L("Your forecast call", "Tu pronóstico")}</Label>
              <Select name="forecast" defaultValue={d?.forecast ?? ""}>
                <option value="">{L("Not called yet", "Aún sin pronóstico")}</option>
                {FORECAST_CALLS.map((f) => <option key={f.value} value={f.value}>{f[lang]}: {f.hint[lang]}</option>)}
              </Select>
            </label>
          )}
          <div className="col-span-2"><Label>{L("Company", "Empresa")}</Label>
            {companyId ? (
              <div className="rounded-lg border border-line bg-stone-50 px-3 py-2 text-sm"><input type="hidden" name="company_id" value={companyId} /><Link href={`/companies/${companyId}`} className="hover:text-brand-700">{companyName}</Link></div>
            ) : <CompanyPicker placeholder={L("Pick or add a company", "Elige o agrega una empresa")} onPick={(c) => setPickedCo(c ? { id: c.id, name: c.name } : null)} />}
          </div>
          <div className="col-span-2"><Label hint={L("optional, sold through a broker", "opcional, vendido vía intermediario")}>{L("Broker", "Intermediario")}</Label><BrokerSelect initial={d?.broker_id ? { id: d.broker_id, name: d.broker_name ?? "" } : preset?.broker ?? null} /></div>
          <div className="col-span-2"><Label hint={L("optional", "opcional")}>{L("Main contact", "Contacto principal")}</Label><ContactPicker initial={contact} companyId={companyId ?? pickedCo?.id ?? null} companyName={companyName ?? pickedCo?.name ?? null} /></div>
          {stage !== "won" && stage !== "lost" && (
            <>
              <label className="col-span-2"><Label>{L("Next step", "Próximo paso")}</Label><Input name="next_step" defaultValue={d?.next_step ?? ""} placeholder={L("e.g. Send samples and price sheet", "ej. Enviar propuesta y mockups")} /></label>
              <div className="col-span-2">
                <div className="mb-1.5 flex flex-wrap gap-1.5">
                  {FOLLOW_UPS.map((f) => (
                    <button key={f.days} type="button" onClick={() => setDue(dateIn(f.days))} className={clsx("rounded-full border px-2.5 py-1 text-xs", due === dateIn(f.days) ? "border-brand-600 bg-brand-50 text-brand-700" : "border-line bg-white text-stone-600")}>{f[lang]}</button>
                  ))}
                </div>
                <DateInput future name="next_step_at" value={due} onChange={setDue} lang={lang} />
              </div>
            </>
          )}
          {d && companyId && canEdit && d.stage !== "lost" && (
            <div className="col-span-2 rounded-lg border border-brand-100 bg-brand-50 px-3 py-2 text-xs">
              <p className="mb-1.5 text-stone-700">{d.stage === "won" ? L("Another order on this deal? Send it to customer service.", "¿Otro pedido en este negocio? Envíalo al equipo de pedidos.") : L("Got the order? Pick the items, quantities and prices and send the sales order to customer service. The deal becomes Won.", "¿Tienes el pedido? Elige productos, cantidades y precios y envía el pedido. El negocio pasa a Ganado.")}</p>
              <SalesOrderButton companyId={companyId} dealId={d.id} contactId={d.contact_id} lang={lang === "it" ? "it" : "en"} label={L("Send sales order", "Enviar pedido")} onSent={(won) => { if (won) setStage("won"); }} />
              {d.stage !== "won" && <span className="ml-2"><SampleRequestButton companyId={companyId} contactId={d.contact_id} dealId={d.id} lang={lang === "it" ? "it" : "en"} label={L("Request samples", "Pedir muestras")} /></span>}
            </div>
          )}
          <div className="col-span-2">
            <div className="flex items-center justify-between"><Label hint={L("optional", "opcional")}>{L("Notes", "Notas")}</Label><Dictate target={notes} /></div>
            <Textarea ref={notes} name="notes" rows={3} defaultValue={d?.notes ?? ""} />
          </div>
        </fieldset>
        {err && <p className="col-span-2 text-sm text-red-700">{err}</p>}
        <div className="col-span-2 flex items-center justify-between gap-2">
          {d && canEdit ? (
            <button type="button" className="text-xs text-muted hover:text-red-700" onClick={() => confirm(L(`Archive the deal "${d.name}"? It leaves the board and the reports.`, `¿Archivar el negocio "${d.name}"? Sale del tablero y de los reportes.`)) && start(async () => { await archiveDeal(d.id); router.refresh(); onClose(); })}>{L("Remove deal", "Quitar")}</button>
          ) : <span />}
          <div className="flex gap-2">
            <Button type="button" variant="secondary" onClick={onClose}>{canEdit ? L("Cancel", "Cancelar") : L("Close", "Cerrar")}</Button>
            {canEdit && <Button disabled={pending}>{pending ? "…" : L("Save", "Guardar")}</Button>}
          </div>
        </div>
      </form>
    </Modal>
  );
}
