import Link from "@/components/link";
import { createClient } from "@/lib/supabase/server";
import { getT, isManager, requireProfile } from "@/lib/session";
import { localDate } from "@/lib/dates";
import { parsePeriod, pickerYears, shortPeriod } from "@/lib/period";
import { PeriodPicker } from "@/components/period-picker";
import { ClearFilters } from "@/components/clear-filters";
import { monthForecast, summarize, type DealRow } from "@/lib/deals";
import { monthName } from "@/lib/period";
import { usd as usd0 } from "@/lib/shows";
import { DealBoard, type BoardDeal } from "./deal-board";
import { DownloadReport } from "@/components/download-report";
import { buildPipelineReport } from "@/lib/pipeline-report";
import { DEAL_TEMPERATURES, DEAL_TYPES, label, normalizeStage } from "@/lib/picklists";
import { Flame, Snowflake, Thermometer } from "lucide-react";

export const dynamic = "force-dynamic";

export default async function DealsPage({ searchParams }: { searchParams: Promise<{ owner?: string; new?: string; contact?: string; company?: string; deal?: string; range?: string; view?: string; type?: string; temp?: string }> }) {
  const me = await requireProfile();
  const { lang } = await getT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const sp = await searchParams;
  const manager = isManager(me);
  // Reps start on their own deals; managers on the whole team.
  const owner = sp.owner ?? (manager || sp.deal ? "all" : me.id);
  const supabase = await createClient();
  const today = localDate();
  // Won and lost deals are shown for the chosen calendar period (default: this month).
  const defRange = today.slice(0, 7);
  const p = parsePeriod(sp.range, defRange, today);
  // joe 14 Dec: one board, by stage. The "By forecast" board is hidden (old ?view=forecast links land here).
  const view = "stage" as "stage" | "forecast";
  const type = DEAL_TYPES.some((t) => t.value === sp.type) ? sp.type! : null;
  // Deal temperature filter (Hot / Mild / Cold), on the board, forecast and download alike.
  const temp = DEAL_TEMPERATURES.some((t) => t.value === sp.temp) ? sp.temp! : null;
  // Links keep every other filter.
  const href = (over: Record<string, string | null>) => {
    const q = new URLSearchParams();
    const cur: Record<string, string | null> = { owner: sp.owner ?? null, range: sp.range ?? null, view: view === "forecast" ? "forecast" : null, type, temp, ...over };
    for (const [k, v] of Object.entries(cur)) if (v) q.set(k, v);
    const qs = q.toString();
    return qs ? `/deals?${qs}` : "/deals";
  };
  const pLabel = shortPeriod(p, lang);
  const years = pickerYears(today);

  let q = supabase
    .from("deals")
    // "*" so the forecast column is picked up once it exists in the database.
    .select("*, companies!deals_company_id_fkey(name), contacts(full_name), profiles!deals_owner_id_fkey(full_name)")
    .is("deleted_at", null)
    .or(`stage.not.in.(won,lost),and(closed_at.gte.${p.fromIso},closed_at.lt.${p.toIso})`)
    .order("next_step_at", { ascending: true, nullsFirst: true })
    .limit(500);
  if (owner !== "all") q = q.eq("owner_id", owner);
  if (type) q = q.eq("deal_type", type);
  if (temp) q = q.eq("temperature", temp);
  // This month's forecast. Won deals need the whole month, whatever period is picked.
  const [yy, mm] = today.split("-").map(Number);
  const mStart = `${today.slice(0, 7)}-01`;
  const mEnd = new Date(Date.UTC(yy, mm, 0)).toISOString().slice(0, 10);
  let wq = supabase.from("deals").select("*, companies!deals_company_id_fkey(name), contacts(full_name), profiles!deals_owner_id_fkey(full_name)").is("deleted_at", null).eq("stage", "won").gte("closed_at", `${mStart}T00:00:00Z`).limit(500);
  if (owner !== "all") wq = wq.eq("owner_id", owner);
  if (type) wq = wq.eq("deal_type", type);
  if (temp) wq = wq.eq("temperature", temp);
  const [{ data, error }, owners, wonRes] = await Promise.all([
    q,
    supabase.from("profiles").select("id, full_name").eq("active", true).order("full_name"),
    wq,
  ]);
  // Broker names, looked up apart so the board still loads before the broker column exists.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const brokerIds = [...new Set(((data ?? []) as any[]).map((d) => d.broker_id as string | undefined).filter((x): x is string => !!x))];
  const brokerName = new Map<string, string>();
  if (brokerIds.length) for (const b of (await supabase.from("companies").select("id, name").in("id", brokerIds)).data ?? []) brokerName.set(b.id, b.name);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const deals: BoardDeal[] = ((data ?? []) as any[]).map((d) => ({
    ...d,
    // Qualified / Negotiation were removed 16 Dec: any deal still there shows in New lead / Proposal sent.
    stage: normalizeStage(d.stage),
    value: d.value == null ? null : Number(d.value),
    broker_name: d.broker_id ? brokerName.get(d.broker_id) ?? null : null,
    company_name: d.companies?.name ?? null,
    contact_name: d.contacts?.full_name ?? null,
    owner_name: d.profiles?.full_name ?? null,
  }));
  const s = summarize(deals as DealRow[], p.from, p.to);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const wonThisMonth: BoardDeal[] = ((wonRes.data ?? []) as any[]).map((d) => ({
    ...d, value: d.value == null ? null : Number(d.value), broker_name: d.broker_id ? brokerName.get(d.broker_id) ?? null : null, company_name: d.companies?.name ?? null, contact_name: d.contacts?.full_name ?? null, owner_name: d.profiles?.full_name ?? null,
  }));
  const fc = monthForecast([...deals.filter((d) => d.stage !== "won"), ...wonThisMonth] as DealRow[], mStart, mEnd);
  const ownerName = new Map((owners.data ?? []).map((o) => [o.id, o.full_name as string]));

  let preset: { contact_id: string; contact_name: string; company_id: string | null; company_name: string | null; broker?: { id: string; name: string } } | null = null;
  if (!sp.contact && sp.company) {
    const { data: co } = await supabase.from("companies").select("id, name, channel").eq("id", sp.company).maybeSingle();
    // "+ Deal" on a broker's page: the broker is the channel, the rep still picks the end customer.
    if (co) preset = co.channel === "broker"
      ? { contact_id: "", contact_name: "", company_id: null, company_name: null, broker: { id: co.id, name: co.name } }
      : { contact_id: "", contact_name: "", company_id: co.id, company_name: co.name };
  }
  if (sp.contact) {
    const { data: c } = await supabase.from("contacts").select("id, full_name, company_id, company_name").eq("id", sp.contact).maybeSingle();
    if (c) preset = { contact_id: c.id, contact_name: c.full_name, company_id: c.company_id, company_name: c.company_name };
  }

  const tile = (label: string, value: string, hint?: string) => (
    <div className="rounded-2xl border border-line bg-white px-4 py-3">
      <p className="text-xs text-muted">{label}</p>
      <p className="tabular mt-0.5 text-xl font-semibold tracking-tight">{value}</p>
      {hint && <p className="text-[11px] text-muted">{hint}</p>}
    </div>
  );

  // Download: the pipeline report, laid out like a forecast meeting (same rep, type and period as the screen).
  const ownerLabel = owner === "all" ? L("Whole team", "Todo el equipo") : owner === me.id ? me.full_name : ownerName.get(owner) ?? "";
  const report = buildPipelineReport({
    deals: deals as never, wonThisMonth: wonThisMonth as never, month: { start: mStart, end: mEnd, name: `${monthName(mm, lang)} ${yy}` }, periodLabel: pLabel, ownerLabel,
    team: manager && owner === "all", names: ownerName, filters: [...(type ? [`${L("Type", "Tipo")}: ${label(DEAL_TYPES, type, lang)}`] : []), ...(temp ? [`${L("Deal temperature", "Temperatura del negocio")}: ${label(DEAL_TEMPERATURES, temp, lang)}`] : [])],
    file: `pipeline-${owner === "all" ? "team" : (ownerName.get(owner) ?? "rep").split(" ")[0]}-${p.key}`, lang,
  });
  const chip = (on: boolean) => `rounded-full border px-3 py-1 ${on ? "border-brand-600 bg-brand-50 text-brand-700" : "border-line bg-white text-stone-600 hover:bg-stone-50"}`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{L("Deals", "Negocios")}</h1>
          <p className="text-sm text-muted">{L("New customers, listings and placements you are working to win.", "Colaboraciones, clientes empresa y pedidos mayoristas en curso.")}</p>
        </div>
        <div className="flex flex-wrap gap-1.5 text-sm">
          {[{ id: me.id, full_name: L("Mine", "Míos") }, ...(manager ? [{ id: "all", full_name: L("Whole team", "Todo el equipo") }] : []), ...(manager ? (owners.data ?? []).filter((o) => o.id !== me.id) : [])].map((o) => (
            <Link key={o.id} href={href({ owner: o.id })} className={chip(owner === o.id)}>{o.full_name}</Link>
          ))}
          {/* Normal view: reps on their own deals, managers on the whole team, this month, all types, by stage. */}
          {(owner !== (manager ? "all" : me.id) || p.key !== defRange || type || temp || view !== "stage") && <ClearFilters lang={lang} href="/deals" />}
        </div>
      </div>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <PeriodPicker basePath="/deals" period={p} years={years} today={today} params={{ owner: sp.owner, view: view === "forecast" ? "forecast" : undefined, type: type ?? undefined, temp: temp ?? undefined }} lang={lang} quick={["week"]} />
        <DownloadReport lang={lang} report={report} big />
      </div>
      {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error.message}</p>}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tile(L("Open pipeline", "Pipeline abierto"), usd0(s.openValue), L(`${s.open} deals`, `${s.open} negocios`))}
        {tile(L("Likely value", "Valor probable"), usd0(s.weightedValue), L("each deal × its stage's odds", "cada negocio × probabilidad de la etapa"))}
        {tile(L(`Won, ${pLabel}`, `Ganados, ${pLabel}`), usd0(s.wonValue), L(`${s.won} deals`, `${s.won} negocios`))}
        {tile(L(`Win rate, ${pLabel}`, `Tasa de cierre, ${pLabel}`), s.winRate == null ? "—" : `${s.winRate}%`, s.avgCycleDays == null ? undefined : L(`${s.avgCycleDays} days to close on average`, `${s.avgCycleDays} días en promedio`))}
      </div>
      <ForecastPanel fc={fc} month={monthName(mm, lang)} lang={lang} showReps={manager && owner === "all"} names={ownerName} />
      <div className="flex flex-wrap items-center justify-end gap-2 text-sm">
        <div className="flex flex-wrap items-center gap-1.5" aria-label={L("Deal temperature", "Temperatura del negocio")}>
          <span className="text-xs text-muted">{L("Deal temperature", "Temperatura")}</span>
          <Link href={href({ temp: null })} className={chip(!temp)}>{L("All", "Todas")}</Link>
          {DEAL_TEMPERATURES.map((t) => {
            const Icon = t.value === "hot" ? Flame : t.value === "mild" ? Thermometer : Snowflake;
            const tone = t.value === "hot" ? "text-red-600" : t.value === "mild" ? "text-amber-600" : "text-sky-600";
            return <Link key={t.value} href={href({ temp: t.value })} className={`${chip(temp === t.value)} inline-flex items-center gap-1`}><Icon size={13} className={tone} />{t[lang]}</Link>;
          })}
        </div>
        <div className="flex flex-wrap gap-1.5" aria-label={L("Deal type", "Tipo de negocio")}>
          <Link href={href({ type: null })} className={chip(!type)}>{L("All types", "Todos los tipos")}</Link>
          {DEAL_TYPES.map((t) => <Link key={t.value} href={href({ type: t.value })} className={chip(type === t.value)}>{t[lang]}</Link>)}
        </div>
      </div>
      <DealBoard view={view} monthWon={wonThisMonth} monthName={monthName(mm, lang)} periodLabel={pLabel} deals={deals} today={today} canEdit={me.role !== "viewer"} meId={me.id} manager={manager} openNew={sp.new === "1"} preset={preset} openId={sp.deal ?? null} />
    </div>
  );
}

function ForecastPanel({ fc, month, lang, showReps, names }: { fc: ReturnType<typeof monthForecast>; month: string; lang: "it" | "en"; showReps: boolean; names: Map<string, string> }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const t = fc.total;
  const cols = [
    { key: "won" as const, label: L("Won", "Ganados"), tone: "text-emerald-700" },
    { key: "commit" as const, label: L("Commit", "Seguros"), tone: "text-brand-700" },
    { key: "best_case" as const, label: L("Best case", "Probables"), tone: "text-stone-800" },
    { key: "stretch" as const, label: L("Stretch", "Posibles"), tone: "text-stone-500" },
  ];
  if (!t.counts.won && !t.counts.commit && !t.counts.best_case && !t.counts.stretch && !t.counts.uncalled) return null;
  return (
    <section className="rounded-2xl border border-line bg-white px-4 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold">{L(`Forecast for ${month}`, `Pronóstico de ${month}`)}</h2>
        <p className="text-xs text-muted">{L("Won + Commit is the number you promise. Set each deal's call on its card.", "Ganados + Seguros es el número que prometes. Elige el pronóstico en cada tarjeta.")}</p>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-5">
        {cols.map((c) => (
          <div key={c.key}>
            <p className="text-xs text-muted">{c.label}</p>
            <p className={`tabular text-lg font-semibold ${c.tone}`}>{usd0(t[c.key])}</p>
            <p className="text-[11px] text-muted">{L(`${t.counts[c.key]} deals`, `${t.counts[c.key]} negocios`)}</p>
          </div>
        ))}
        <div>
          <p className="text-xs text-muted">{L("Won + Commit", "Ganados + Seguros")}</p>
          <p className="tabular text-lg font-semibold">{usd0(t.won + t.commit)}</p>
          {t.counts.uncalled > 0 && <p className="text-[11px] text-amber-800">{L(`${t.counts.uncalled} closing this month not called yet`, `${t.counts.uncalled} por cerrar sin pronóstico`)}</p>}
        </div>
      </div>
      {showReps && fc.byOwner.length > 1 && (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-muted"><th className="py-1 pr-3 font-normal">{L("AE", "Vend.")}</th>{cols.map((c) => <th key={c.key} className="py-1 pr-3 text-right font-normal">{c.label}</th>)}<th className="py-1 text-right font-normal">{L("Not called", "Sin pronóstico")}</th></tr></thead>
            <tbody>
              {[...fc.byOwner].sort((a, b) => b.won + b.commit - (a.won + a.commit)).map((l) => (
                <tr key={l.owner_id} className="border-t border-line">
                  <td className="py-1.5 pr-3">{names.get(l.owner_id) ?? "—"}</td>
                  {cols.map((c) => <td key={c.key} className="tabular py-1.5 pr-3 text-right">{l.counts[c.key] ? usd0(l[c.key]) : "—"}</td>)}
                  <td className={`tabular py-1.5 text-right ${l.counts.uncalled ? "text-amber-800" : ""}`}>{l.counts.uncalled || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
