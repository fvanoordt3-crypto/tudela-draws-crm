import Link from "@/components/link";
import clsx from "clsx";
import { createClient } from "@/lib/supabase/server";
import { canWrite, getT, isManager, requireProfile, teamProfiles } from "@/lib/session";
import { Card, Empty } from "@/components/ui";
import { PeriodPicker } from "@/components/period-picker";
import { ClearFilters } from "@/components/clear-filters";
import { DownloadReport } from "@/components/download-report";
import { addDays, localDate } from "@/lib/dates";
import { describePeriod, parsePeriod, pickerYears } from "@/lib/period";
import { usd0 } from "@/lib/sales";
import type { Report } from "@/lib/report";
import {
  becameClient, costIndex, filterSamples, firstOrderAfter, sampleCost, stateTotals, type CostProduct, itemTotals, ledToOrder, matchFollowUp, ORDER_WINDOW_DAYS, parseSampleBody, repTotals, resultLabel,
  SAMPLE_RESULTS, sampleTotals, isSampleResult, type FollowUpTask, type OrderHit, type SampleRowView,
} from "@/lib/samples-log";
import { SampleResultCell } from "./result-cell";
import { TaskMenu } from "@/components/task-menu";

type SP = { range?: string; rep?: string; q?: string; item?: string; result?: string; how?: string; state?: string };

/**
 * Samples (joe, 16 Dec 2026): how many samples each rep sent, what, to whom, the follow-up and whether
 * they turned into an order. Reps see their own; admin and managers the whole team with a rep filter.
 * Built from the sample activities the Samples button already logs: real data only, nothing new to type.
 */
export default async function SamplesPage({ searchParams }: { searchParams: Promise<SP> }) {
  const me = await requireProfile();
  const { lang } = await getT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const sp = await searchParams;
  const today = localDate();
  const defRange = today.slice(0, 4);
  const period = parsePeriod(sp.range, defRange, today);
  const team = isManager(me) || me.role === "viewer";
  const rep = team ? (sp.rep ?? "") : me.id;

  const supabase = await createClient();
  let aq = supabase.from("activities")
    .select("id, occurred_at, owner_id, contact_id, company_id, deal_id, body, outcome, note, contacts(full_name), companies(name, province, city), deals(name, stage)")
    .eq("type", "sample").gte("occurred_at", period.fromIso).lt("occurred_at", period.toIso)
    .order("occurred_at", { ascending: false }).limit(2000);
  if (rep) aq = aq.eq("owner_id", rep);
  let tq = supabase.from("tasks").select("id, assignee_id, contact_id, company_id, status, due_at, created_at")
    .or("title.ilike.How did the samples go%,title.ilike.Com%campioni%,title.eq.Follow up on samples")
    .gte("created_at", new Date(Date.parse(period.fromIso) - 60 * 86400000).toISOString()).lt("created_at", new Date(Date.parse(period.toIso) + 3600000).toISOString())
    .limit(4000);
  if (rep) tq = tq.eq("assignee_id", rep);
  const [{ data: acts, error }, { data: tasks }, profiles] = await Promise.all([aq, tq, teamProfiles()]);
  const names = new Map(profiles.map((p) => [p.id, p.full_name ?? ""]));

  // Orders on the sampled accounts from the first sample day on (only the columns needed).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const raw = (acts ?? []) as any[];
  const companyIds = [...new Set(raw.map((a) => a.company_id).filter(Boolean))] as string[];
  let orders: OrderHit[] = [];
  // Catalog prices for the items sent, and each sampled account's first-ever order (prospect or client?).
  const parsedById = new Map(raw.map((a) => [a.id as string, parseSampleBody(a.body)]));
  const skus = [...new Set([...parsedById.values()].flatMap((p) => p.items.map((i) => i.sku)).filter(Boolean))].slice(0, 300);
  const prodCols = "sku, name, price, unit, retail_unit, notes, promo, units_per_case, case_net_lb, unit_weight";
  const [prodRes, firstRes] = await Promise.all([
    skus.length ? supabase.from("products").select(prodCols).in("sku", skus) : Promise.resolve({ data: [] }),
    companyIds.length
      ? supabase.from("companies").select("id, orders(order_date)").in("id", companyIds.slice(0, 300))
        .in("orders.kind", ["order", "invoice"]).neq("orders.status", "cancelled").is("orders.deleted_at", null)
        .order("order_date", { referencedTable: "orders", ascending: true }).limit(1, { referencedTable: "orders" })
      : Promise.resolve({ data: [] }),
  ]);
  const costs = costIndex((prodRes.data ?? []) as CostProduct[]);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const firstOrder = new Map(((firstRes.data ?? []) as any[]).map((c) => [c.id as string, (c.orders?.[0]?.order_date as string | undefined) ?? null]));
  const firstLoaded = !("error" in firstRes && firstRes.error);
  if (companyIds.length) {
    const first = raw.reduce((m, a) => (a.occurred_at < m ? a.occurred_at : m), raw[0].occurred_at).slice(0, 10);
    const { data } = await supabase.from("orders").select("company_id, order_date, total")
      .in("company_id", companyIds.slice(0, 300)).in("kind", ["order", "invoice"]).neq("status", "cancelled").is("deleted_at", null)
      .gte("order_date", first).lte("order_date", addDays(today, 1)).order("order_date").limit(5000);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    orders = ((data ?? []) as any[]).map((o) => ({ company_id: o.company_id, order_date: o.order_date, total: o.total == null ? null : Number(o.total) }));
  }

  const all: SampleRowView[] = raw.map((a) => {
    const fu = matchFollowUp(a, (tasks ?? []) as FollowUpTask[]);
    const date = String(a.occurred_at);
    const deal = Array.isArray(a.deals) ? a.deals[0] : a.deals;
    const co = Array.isArray(a.companies) ? a.companies[0] : a.companies;
    const parsed = parsedById.get(a.id) ?? parseSampleBody(a.body);
    const fo = a.company_id ? firstOrder.get(a.company_id) : undefined;
    return {
      id: a.id, date, ownerId: a.owner_id, ownerName: names.get(a.owner_id) || L("Unknown", "Desconocido"),
      contactId: a.contact_id, contactName: (Array.isArray(a.contacts) ? a.contacts[0] : a.contacts)?.full_name ?? "",
      companyId: a.company_id, companyName: co?.name ?? "",
      parsed, result: isSampleResult(a.outcome ?? "") ? (a.outcome ?? "") : "", feedback: a.note ?? "",
      followUp: fu ? { status: fu.status, due: fu.due_at } : null, followUpId: fu?.id ?? null,
      cost: sampleCost(parsed.items, costs), state: co?.province ?? null, city: co?.city ?? null,
      // A prospect = no order or invoice on the account before the sample day (from the full invoice history).
      prospect: !a.company_id || !firstLoaded || fo === undefined ? null : !fo || fo >= date.slice(0, 10),
      order: firstOrderAfter(a.company_id, date.slice(0, 10), orders),
      dealWon: deal?.stage === "won", dealName: deal?.name ?? null, dealId: a.deal_id,
    };
  });
  const rows = filterSamples(all, sp);
  const tot = sampleTotals(rows, today);
  const items = itemTotals(rows);
  const reps = team && !rep ? repTotals(rows, today) : [];
  const states = stateTotals(rows, today);
  const allStates = [...new Set(all.map((r) => (r.state ?? "").toUpperCase()).filter(Boolean))].sort();
  const deliveryText = (r: SampleRowView) => {
    if (r.parsed.how === "in_person") return L("Handed over", "Entregados");
    if (!r.parsed.arriveBy) return "";
    return r.parsed.arriveBy >= today ? L(`Expected ${fmt(r.parsed.arriveBy)}`, `Previsto ${fmt(r.parsed.arriveBy)}`) : L(`Due ${fmt(r.parsed.arriveBy)} (passed)`, `Previsto ${fmt(r.parsed.arriveBy)} (pasado)`);
  };
  const costText = (r: SampleRowView) => (r.cost ? `${usd0(r.cost.value)}${r.cost.unpriced ? "*" : ""}` : "");
  const statusText = (r: SampleRowView) => (becameClient(r) ? L("New client", "Cliente nuevo") : r.prospect === true ? L("Prospect", "Potencial") : r.prospect === false ? L("Existing client", "Ya es cliente") : "");
  const { label: periodLabel } = describePeriod(period, lang);
  const fmt = (iso: string | null | undefined) => (iso ? new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso).toLocaleDateString(lang === "it" ? "es-PE" : "en-US", { month: "short", day: "numeric", year: iso.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric" }) : "");
  const howLabel = (h: string) => (h === "request" ? L("Customer service", "Atención al cliente") : h === "in_person" ? L("In person", "En persona") : L("Logged", "Registrado"));
  const followText = (r: SampleRowView) => {
    const f = r.followUp;
    if (!f) return "";
    if (f.status === "done") return L("Done", "Hecho");
    if (f.status === "cancelled") return L("Dismissed", "Anulado");
    const due = f.due?.slice(0, 10) ?? "";
    return due && due < today ? L(`Overdue (${fmt(due)})`, `Atrasado (${fmt(due)})`) : L(`Due ${fmt(due)}`, `Antes del ${fmt(due)}`);
  };
  const orderText = (r: SampleRowView) => r.order ? `${fmt(r.order.order_date)}${r.order.total ? ` · ${usd0(r.order.total)}` : ""}` : r.dealWon ? L("Deal won", "Negocio ganado") : r.result === "order" ? L("Yes (AE)", "Sí (vendedor)") : "";

  // Filters in plain words, for the downloaded file.
  const filterWords = [
    periodLabel,
    rep ? `${L("AE", "Vend.")}: ${names.get(rep) ?? ""}` : team ? L("Whole team", "Todo el equipo") : "",
    sp.q ? `${L("Account", "Cliente")}: ${sp.q}` : "", sp.item ? `${L("Item", "Artículo")}: ${sp.item}` : "",
    sp.result ? `${L("Result", "Resultado")}: ${sp.result === "ordered" ? L("Led to an order", "Se volvieron pedido") : sp.result === "client" ? L("Prospect became a client", "Potencial que se volvió cliente") : sp.result === "prospect" ? L("Prospects", "Potenciales") : sp.result === "waiting" ? resultLabel("", lang) : resultLabel(sp.result, lang)}` : "",
    sp.how ? howLabel(sp.how) : "", sp.state ? `${L("State", "Estado")}: ${sp.state}` : "",
  ].filter(Boolean);
  const report: Report = {
    title: L("Samples sent", "Muestras enviadas"), file: "samples-sent", filters: filterWords,
    summary: [
      { label: L("Samples sent", "Muestras enviadas"), value: String(tot.shipments) },
      { label: L("Units", "Unidades"), value: String(tot.units) },
      { label: L("Accounts", "Clientes"), value: String(tot.accounts) },
      { label: L("Led to an order", "Se volvieron pedido"), value: `${tot.orders}${tot.rate != null ? ` (${tot.rate}%)` : ""}` },
      { label: L("Sample value (list price)", "Valor de muestras (lista)"), value: usd0(tot.cost) },
      { label: L("States reached", "Departamentos alcanzados"), value: tot.states.length ? `${tot.states.length} (${tot.states.join(", ")})` : "0" },
      { label: L("Prospects that became clients", "Potenciales que se volvieron clientes"), value: `${tot.converted} / ${tot.prospects}${tot.convRate != null ? ` (${tot.convRate}%)` : ""}` },
    ],
    sheets: [
      {
        name: L("Samples", "Muestras"), charts: false,
        columns: [
          { label: L("Date", "Fecha"), width: 12 }, { label: L("AE", "Vend."), width: 18 }, { label: L("Account", "Cliente"), width: 26 }, { label: L("Contact", "Contacto"), width: 20 },
          { label: L("Items", "Artículos"), width: 46 }, { label: L("Units", "Unidades"), kind: "num" }, { label: L("How", "Cómo"), width: 16 }, { label: L("Arrive by", "Llega antes del"), width: 12 },
          { label: L("Ship to", "Enviado a"), width: 20 }, { label: L("State", "Estado"), width: 8 }, { label: L("Value (list $)", "Valor (lista S/)"), kind: "num" }, { label: L("Account status", "Estado del cliente"), width: 16 }, { label: L("Follow-up", "Seguimiento"), width: 16 }, { label: L("Result", "Resultado"), width: 18 }, { label: L("Feedback", "Comentario"), width: 30 },
          { label: L("First order after", "Primer pedido después"), width: 18 }, { label: L("Note", "Nota"), width: 30 },
        ],
        rows: rows.map((r) => [
          r.date.slice(0, 10), r.ownerName, r.companyName, r.contactName,
          r.parsed.items.map((i) => `${i.sku ? `${i.sku} ` : ""}${i.name}${i.units != null ? ` × ${i.units}` : ""}`).join("; "), r.parsed.units,
          howLabel(r.parsed.how), r.parsed.arriveBy ?? "", r.parsed.recipient ?? "", r.state ?? "", r.cost?.value ?? "", statusText(r), followText(r), resultLabel(r.result, lang), r.feedback, orderText(r), r.parsed.note,
        ]),
        totals: [L("Total", "Total"), "", "", "", "", tot.units, "", "", "", "", tot.cost, `${tot.converted} / ${tot.prospects}`, "", "", "", String(tot.orders), ""],
      },
      {
        name: L("By item", "Por artículo"),
        columns: [{ label: L("Item #", "Código"), width: 12 }, { label: L("Item", "Artículo"), width: 40 }, { label: L("Units", "Unidades"), kind: "num" }, { label: L("Times sent", "Envíos"), kind: "num" }, { label: L("Accounts", "Clientes"), kind: "num" }, { label: L("Led to an order", "Se volvieron pedido"), kind: "num" }],
        rows: items.map((i) => [i.sku, i.name, i.units, i.times, i.accounts, i.orders]),
      },
      ...(reps.length ? [{
        name: L("By AE", "Por vendedor"),
        columns: [{ label: L("AE", "Vend."), width: 20 }, { label: L("Samples", "Muestras"), kind: "num" as const }, { label: L("Units", "Unidades"), kind: "num" as const }, { label: L("Accounts", "Clientes"), kind: "num" as const }, { label: L("Waiting", "En espera"), kind: "num" as const }, { label: L("Overdue follow-ups", "Seguimientos atrasados"), kind: "num" as const }, { label: L("Led to an order", "Se volvieron pedido"), kind: "num" as const }, { label: L("Value (list $)", "Valor (lista S/)"), kind: "num" as const }, { label: L("States", "Departamentos"), width: 20 }, { label: L("Prospects", "Potenciales"), kind: "num" as const }, { label: L("Became clients", "Se volvieron clientes"), kind: "num" as const }],
        rows: reps.map((x) => [x.name, x.t.shipments, x.t.units, x.t.accounts, x.t.waiting, x.t.overdue, x.t.orders, x.t.cost, x.t.states.join(", "), x.t.prospects, x.t.converted]),
      }] : []),
      ...(states.length ? [{
        name: L("By state", "Por departamento"),
        columns: [{ label: L("State", "Estado"), width: 8 }, { label: L("Samples", "Muestras"), kind: "num" as const }, { label: L("Accounts", "Clientes"), kind: "num" as const }, { label: L("Value (list $)", "Valor (lista S/)"), kind: "num" as const }, { label: L("Prospects", "Potenciales"), kind: "num" as const }, { label: L("Became clients", "Se volvieron clientes"), kind: "num" as const }],
        rows: states.map((x) => [x.state, x.t.shipments, x.t.accounts, x.t.cost, x.t.prospects, x.t.converted]),
      }] : []),
    ],
  };

  const params = { rep: team ? sp.rep : undefined, q: sp.q, item: sp.item, result: sp.result, how: sp.how, state: sp.state };
  const filtered = !!(sp.rep || sp.q || sp.item || sp.result || sp.how || sp.state || (sp.range && sp.range !== defRange));
  const tiles = [
    { k: L("Samples sent", "Muestras enviadas"), v: tot.shipments, note: tot.onTheWay ? L(`${tot.onTheWay} on the way`, `${tot.onTheWay} en camino`) : "" },
    { k: L("Units", "Unidades"), v: tot.units },
    { k: L("Accounts", "Clientes"), v: tot.accounts },
    { k: L("Waiting for feedback", "Esperando respuesta"), v: tot.waiting, warn: tot.overdue ? L(`${tot.overdue} follow-up overdue`, `${tot.overdue} seguimientos atrasados`) : "" },
    { k: L("Led to an order", "Se volvieron pedido"), v: tot.orders, sub: tot.rate != null ? `${tot.rate}%` : "" },
    { k: team && !rep ? L("Sample value, team", "Valor de muestras, equipo") : L("Your sample value", "Valor de tus muestras"), v: usd0(tot.cost),
      note: tot.unpriced ? L(`at list price · ${tot.unpriced} item(s) with no price`, `a precio de lista · ${tot.unpriced} artículos sin precio`) : L("at Distributor FOB list price", "a precio de lista mayorista") },
    { k: L("States reached", "Departamentos alcanzados"), v: tot.states.length, note: tot.states.join(", ") },
    { k: L("Prospects → clients", "Potenciales → clientes"), v: `${tot.converted} / ${tot.prospects}`, sub: tot.convRate != null ? `${tot.convRate}%` : "",
      note: L("prospect = no order before the sample", "potencial = ningún pedido antes de la muestra") },
  ] as { k: string; v: number | string; sub?: string; warn?: string; note?: string }[];
  const th = "py-1.5 pr-3 font-medium";
  const box = "rounded-lg border border-line bg-white px-2 py-1.5 text-sm";
  const reps4picker = profiles.filter((p) => p.active !== false && ["rep", "manager", "admin"].includes(p.role)).sort((a, b) => (a.full_name ?? "").localeCompare(b.full_name ?? ""));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{L("Samples", "Muestras")}</h1>
          <p className="text-sm text-muted">
            {periodLabel}. {team ? L("Every sample the team sent or handed over.", "Todas las muestras enviadas o entregadas por el equipo.") : L("Every sample you sent or handed over.", "Todas las muestras que enviaste o entregaste.")}{" "}
            {L(`An order on the account within ${ORDER_WINDOW_DAYS} days counts as "led to an order".`, `Un pedido del cliente dentro de ${ORDER_WINDOW_DAYS} días cuenta como "se volvió pedido".`)}
          </p>
        </div>
        <div className="flex min-w-0 max-w-full flex-wrap items-start gap-2">
          <PeriodPicker basePath="/samples" period={period} years={pickerYears(today)} today={today} lang={lang} quick={["week", "28d", "90d"]} params={params} />
          {filtered && <ClearFilters lang={lang} href="/samples" />}
          <DownloadReport lang={lang} report={report} big label={L("Download", "Descargar")} />
        </div>
      </div>

      <form action="/samples" className="flex flex-wrap items-end gap-2 text-sm">
        <input type="hidden" name="range" value={period.key} />
        {team && (
          <select name="rep" defaultValue={sp.rep ?? ""} className={box} aria-label={L("AE", "Vend.")}>
            <option value="">{L("Whole team", "Todo el equipo")}</option>
            {reps4picker.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
          </select>
        )}
        <input name="q" defaultValue={sp.q ?? ""} placeholder={L("Account or contact", "Cliente o contacto")} className={box} />
        <input name="item" defaultValue={sp.item ?? ""} placeholder={L("Item (name or #)", "Artículo (nombre o código)")} className={box} />
        <select name="result" defaultValue={sp.result ?? ""} className={box} aria-label={L("Result", "Resultado")}>
          <option value="">{L("Any result", "Cualquier resultado")}</option>
          <option value="waiting">{resultLabel("", lang)}</option>
          {SAMPLE_RESULTS.filter((x) => x.value).map((x) => <option key={x.value} value={x.value}>{x[lang]}</option>)}
          <option value="ordered">{L("Led to an order (any source)", "Se volvieron pedido (cualquier origen)")}</option>
          <option value="prospect">{L("Prospects (no order before)", "Potenciales (ningún pedido antes)")}</option>
          <option value="client">{L("Prospect became a client", "Potencial que se volvió cliente")}</option>
        </select>
        <select name="how" defaultValue={sp.how ?? ""} className={box} aria-label={L("How", "Cómo")}>
          <option value="">{L("Sent or handed over", "Enviados o entregados")}</option>
          <option value="request">{L("Through customer service", "Vía atención al cliente")}</option>
          <option value="in_person">{L("Handed over in person", "Entregados en persona")}</option>
        </select>
        {allStates.length > 0 && (
          <select name="state" defaultValue={sp.state ?? ""} className={box} aria-label={L("State", "Estado")}>
            <option value="">{L("Any state", "Cualquier departamento")}</option>
            {allStates.map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
        )}
        <button className="rounded-lg bg-brand-600 px-3 py-1.5 font-medium text-white hover:bg-brand-700">{L("Apply", "Aplicar")}</button>
      </form>

      {error ? <Card><Empty>{L("Could not load samples. Try again.", "No se cargaron las muestras. Intenta de nuevo.")}</Empty></Card> : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {tiles.map((t) => (
              <div key={t.k} className="rounded-2xl border border-line bg-white p-4">
                <p className="text-xs uppercase tracking-wide text-muted">{t.k}</p>
                <p className="tabular text-2xl font-semibold">{t.v}{t.sub && <span className="ml-1.5 text-sm font-medium text-emerald-700">{t.sub}</span>}</p>
                {t.warn && <p className="text-xs font-medium text-amber-700">{t.warn}</p>}
                {t.note && <p className="text-xs text-muted">{t.note}</p>}
              </div>
            ))}
          </div>

          {(reps.length > 0 || items.length > 0) && (
            <div className="grid gap-5 lg:grid-cols-2">
              {reps.length > 0 && (
                <Card title={L("By AE", "Por vendedor")}>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="text-left text-xs text-muted"><tr><th className={th}>{L("AE", "Vend.")}</th><th className={`${th} text-right`}>{L("Samples", "Muestras")}</th><th className={`${th} text-right`}>{L("Units", "Unidades")}</th><th className={`${th} text-right`}>{L("Accounts", "Clientes")}</th><th className={`${th} text-right`}>{L("Waiting", "En espera")}</th><th className={`${th} text-right`}>{L("Orders", "Pedidos")}</th><th className={`${th} text-right`}>{L("Value", "Valor")}</th><th className="py-1.5 text-right font-medium">{L("New clients", "Clientes nuevos")}</th></tr></thead>
                      <tbody className="divide-y divide-line">
                        {reps.map((x) => {
                          const q = new URLSearchParams(Object.entries({ ...params, range: period.key, rep: x.id }).filter(([, v]) => v) as [string, string][]);
                          return (
                            <tr key={x.id}>
                              <td className="py-1.5 pr-3"><Link href={`/samples?${q}`} className="font-medium hover:text-brand-700">{x.name}</Link></td>
                              <td className="tabular py-1.5 pr-3 text-right">{x.t.shipments}</td>
                              <td className="tabular py-1.5 pr-3 text-right">{x.t.units}</td>
                              <td className="tabular py-1.5 pr-3 text-right">{x.t.accounts}</td>
                              <td className="tabular py-1.5 pr-3 text-right">{x.t.waiting}{x.t.overdue > 0 && <span className="ml-1 text-xs text-amber-700">({x.t.overdue} {L("late", "atrasado")})</span>}</td>
                              <td className="tabular py-1.5 pr-3 text-right">{x.t.orders}</td>
                              <td className="tabular py-1.5 pr-3 text-right">{usd0(x.t.cost)}</td>
                              <td className="tabular py-1.5 text-right">{x.t.converted}/{x.t.prospects}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </Card>
              )}
              {items.length > 0 && (
                <Card title={L("Items sampled", "Artículos enviados como muestra")} className={reps.length ? "" : "lg:col-span-2"}>
                  <div className="max-h-80 overflow-auto">
                    <table className="w-full text-sm">
                      <thead className="sticky top-0 bg-white text-left text-xs text-muted"><tr><th className={th}>{L("Item", "Artículo")}</th><th className={`${th} text-right`}>{L("Units", "Unidades")}</th><th className={`${th} text-right`}>{L("Times", "Envíos")}</th><th className={`${th} text-right`}>{L("Accounts", "Clientes")}</th><th className="py-1.5 text-right font-medium">{L("Orders", "Pedidos")}</th></tr></thead>
                      <tbody className="divide-y divide-line">
                        {items.map((i) => (
                          <tr key={i.key}>
                            <td className="py-1.5 pr-3"><span className="block">{i.name}</span>{i.sku && <span className="text-xs text-muted">{i.sku}</span>}</td>
                            <td className="tabular py-1.5 pr-3 text-right">{i.units}</td>
                            <td className="tabular py-1.5 pr-3 text-right">{i.times}</td>
                            <td className="tabular py-1.5 pr-3 text-right">{i.accounts}</td>
                            <td className="tabular py-1.5 text-right">{i.orders}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Card>
              )}
            </div>
          )}

          {states.length > 0 && (
            <Card title={L("Where the samples went", "Adónde fueron las muestras")}>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-left text-xs text-muted"><tr><th className={th}>{L("State", "Estado")}</th><th className={`${th} text-right`}>{L("Samples", "Muestras")}</th><th className={`${th} text-right`}>{L("Accounts", "Clientes")}</th><th className={`${th} text-right`}>{L("Value", "Valor")}</th><th className={`${th} text-right`}>{L("Prospects", "Potenciales")}</th><th className="py-1.5 text-right font-medium">{L("Became clients", "Se volvieron clientes")}</th></tr></thead>
                  <tbody className="divide-y divide-line">
                    {states.map((x) => {
                      const q = new URLSearchParams(Object.entries({ ...params, range: period.key, state: x.state }).filter(([, v]) => v) as [string, string][]);
                      return (
                        <tr key={x.state}>
                          <td className="py-1.5 pr-3"><Link href={`/samples?${q}`} className="font-medium hover:text-brand-700">{x.state}</Link></td>
                          <td className="tabular py-1.5 pr-3 text-right">{x.t.shipments}</td>
                          <td className="tabular py-1.5 pr-3 text-right">{x.t.accounts}</td>
                          <td className="tabular py-1.5 pr-3 text-right">{usd0(x.t.cost)}</td>
                          <td className="tabular py-1.5 pr-3 text-right">{x.t.prospects}</td>
                          <td className="tabular py-1.5 text-right">{x.t.converted}{x.t.convRate != null && <span className="ml-1 text-xs text-emerald-700">{x.t.convRate}%</span>}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          <Card title={`${L("Samples", "Muestras")} (${rows.length})`}>
            {rows.length === 0 ? (
              <Empty>{filtered ? L("No samples match these filters.", "Ninguna muestra con estos filtros.") : L(`No samples logged in ${periodLabel}. Use the Samples button on a contact or account: every request and hand-over shows up here.`, `Ninguna muestra registrada en ${periodLabel}. Usa el botón Muestras en un contacto o cliente: cada solicitud y entrega aparece aquí.`)}</Empty>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-left text-xs text-muted">
                    <tr><th className={th}>{L("Date", "Fecha")}</th>{team && !rep && <th className={th}>{L("AE", "Vend.")}</th>}<th className={th}>{L("Account / contact", "Cliente / contacto")}</th><th className={th}>{L("Items", "Artículos")}</th><th className={`${th} text-right`}>{L("Units", "Unidades")}</th><th className={`${th} text-right`}>{L("Value", "Valor")}</th><th className={th}>{L("Delivery", "Entrega")}</th><th className={th}>{L("Follow-up", "Seguimiento")}</th><th className={th}>{L("Result", "Resultado")}</th><th className="py-1.5 font-medium">{L("Order after", "Pedido después")}</th></tr>
                  </thead>
                  <tbody className="divide-y divide-line align-top">
                    {rows.map((r) => {
                      const f = followText(r);
                      return (
                        <tr key={r.id}>
                          <td className="whitespace-nowrap py-2 pr-3">{fmt(r.date)}<span className="block text-xs text-muted">{howLabel(r.parsed.how)}</span></td>
                          {team && !rep && <td className="py-2 pr-3 text-xs">{r.ownerName}</td>}
                          <td className="py-2 pr-3">
                            {r.companyId ? <Link href={`/companies/${r.companyId}`} className="font-medium hover:text-brand-700">{r.companyName}</Link> : null}
                            {r.contactId && <Link href={`/contacts/${r.contactId}`} className="block text-xs text-muted hover:text-brand-700">{r.contactName}</Link>}
                            {r.parsed.recipient && <span className="block text-xs text-muted">{r.parsed.recipient}</span>}
                            {(r.city || r.state) && <span className="block text-xs text-muted">{[r.city, r.state].filter(Boolean).join(", ")}</span>}
                            {statusText(r) && <span className={clsx("mt-0.5 inline-block rounded-full px-1.5 py-0.5 text-[11px] font-medium", becameClient(r) ? "bg-emerald-50 text-emerald-700" : r.prospect ? "bg-sky-50 text-sky-700" : "bg-stone-100 text-stone-600")}>{statusText(r)}</span>}
                          </td>
                          <td className="py-2 pr-3">
                            {r.parsed.items.length ? (
                              <ul className="space-y-0.5">{r.parsed.items.map((i, k) => <li key={k}>{i.name}{i.units != null && <span className="text-muted"> × {i.units}</span>}{i.sku && <span className="ml-1 text-xs text-muted">{i.sku}</span>}</li>)}</ul>
                            ) : <span className="text-muted">—</span>}
                            {r.parsed.note && <p className="mt-0.5 text-xs text-muted">{r.parsed.note}</p>}
                          </td>
                          <td className="tabular py-2 pr-3 text-right">{r.parsed.units || ""}</td>
                          <td className="tabular whitespace-nowrap py-2 pr-3 text-right" title={r.cost?.unpriced ? L("Some items have no price in the catalog", "Algunos artículos no tienen precio en el catálogo") : undefined}>{costText(r) || <span className="text-muted">—</span>}</td>
                          <td className={clsx("whitespace-nowrap py-2 pr-3 text-xs", r.parsed.arriveBy && r.parsed.arriveBy < today && r.parsed.how !== "in_person" ? "text-amber-700" : "text-muted")}>{deliveryText(r) || "—"}</td>
                          <td className={clsx("whitespace-nowrap py-2 pr-3 text-xs", f.startsWith(L("Overdue", "Atrasado")) ? "font-medium text-amber-700" : "text-muted")}>
                            <span className="inline-flex items-center gap-1.5">{f || "—"}{r.followUpId && r.followUp?.status === "open" && canWrite(me) && (me.role !== "rep" || r.ownerId === me.id) && <TaskMenu id={r.followUpId} lang={lang} />}</span>
                          </td>
                          <td className="py-2 pr-3"><SampleResultCell id={r.id} result={r.result} feedback={r.feedback} lang={lang} canEdit={canWrite(me)} /></td>
                          <td className={clsx("whitespace-nowrap py-2 text-xs", ledToOrder(r) ? "font-medium text-emerald-700" : "text-muted")}>
                            {orderText(r) || "—"}
                            {r.dealId && r.dealName && <Link href={`/deals?deal=${r.dealId}`} className="block font-normal text-muted hover:text-brand-700">{r.dealName}</Link>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
