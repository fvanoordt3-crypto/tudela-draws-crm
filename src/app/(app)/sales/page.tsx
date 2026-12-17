import Link from "@/components/link";
import { redirect } from "next/navigation";
import clsx from "clsx";
import { createClient } from "@/lib/supabase/server";
import { getT, isManager, loadTeamTerritory, requireProfile } from "@/lib/session";
import { Card, Empty } from "@/components/ui";
import { PeriodPicker } from "@/components/period-picker";
import { ClearFilters } from "@/components/clear-filters";
import { DownloadReport } from "@/components/download-report";
import { localDate } from "@/lib/dates";
import { parsePeriod } from "@/lib/period";
import { assignedTo } from "@/lib/assignment";
import { loadSalesRanking } from "@/lib/sales.server";
import { SALES_FIRST_YEAR, change, int0, pointLabel, rangeLabel, rankingReport, salesRange, usd0, usdShort, type RankedClient } from "@/lib/sales";

/**
 * Client sales (joe, 15 Dec 2026), admin and manager only: every client ranked by what they bought in a
 * week / month / year, the items that sell, the monthly line and who stopped buying. All added up in the
 * database (sales_ranking); this page only lays it out.
 */
export default async function SalesPage({ searchParams }: { searchParams: Promise<{ range?: string }> }) {
  const me = await requireProfile();
  if (!isManager(me)) redirect("/");
  const { lang } = await getT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const sp = await searchParams;
  const today = localDate();
  const defRange = today.slice(0, 4);
  const r = salesRange(sp.range && sp.range !== "all" ? sp.range : defRange, today);
  const picker = parsePeriod(r.key, defRange, today);
  const thisYear = Number(today.slice(0, 4));
  const years = Array.from({ length: thisYear - SALES_FIRST_YEAR + 1 }, (_, i) => SALES_FIRST_YEAR + i);

  const supabase = await createClient();
  const [ranking, territory] = await Promise.all([loadSalesRanking(supabase, r), loadTeamTerritory()]);
  const { label, prev } = rangeLabel(r, lang);

  if (!ranking.ready || !ranking.data) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold tracking-tight">{L("Client sales", "Ventas por cliente")}</h1>
        <Card><Empty>{ranking.ready ? L("Could not load sales. Try again.", "No se cargaron las ventas. Intenta de nuevo.") : L("Switches on once the database update (crm-import/29-sales-summary.sql) is run.", "Se activa después de actualizar la base de datos (sales-summary).")}</Empty></Card>
      </div>
    );
  }
  const s = ranking.data;
  const repOf = (c: RankedClient) => {
    const id = assignedTo({ province: c.province, owner_id: c.owner_id, custom: c.assigned_to ? { assigned_to: c.assigned_to } : null }, territory);
    return id ? territory.names.get(id) ?? "" : L("Unassigned", "Sin asignar");
  };
  const report = rankingReport(s, r, lang, repOf);

  // By rep: the clients' totals added up by who the account is assigned to.
  const reps = new Map<string, { amount: number; prev: number; clients: number; lbs: number }>();
  for (const c of s.clients) {
    const k = repOf(c);
    const x = reps.get(k) ?? { amount: 0, prev: 0, clients: 0, lbs: 0 };
    x.amount += c.amount; x.prev += c.prev_amount; x.clients++; x.lbs += c.lbs;
    reps.set(k, x);
  }
  const repRows = [...reps.entries()].sort((a, b) => b[1].amount - a[1].amount);

  const Trend = ({ cur, before }: { cur: number; before: number }) => {
    const c = change(cur, before);
    if (c == null || !prev) return <span className="text-muted">{prev && cur > 0 ? L("new", "nuevo") : ""}</span>;
    return <span className={clsx("font-medium", c > 0 ? "text-emerald-700" : c < 0 ? "text-red-700" : "text-muted")}>{c > 0 ? "▲" : c < 0 ? "▼" : "="} {Math.abs(c)}%</span>;
  };
  const max = Math.max(1, ...s.months.map((m) => m.amount ?? 0));
  const tiles = [
    { k: L("Sales", "Ventas"), v: usd0(s.totals.amount), cur: s.totals.amount, b: s.prev.amount, was: usdShort(s.prev.amount) },
    { k: L("Clients buying", "Clientes que compran"), v: int0(s.totals.clients), cur: s.totals.clients, b: s.prev.clients, was: int0(s.prev.clients) },
    { k: L("Cases", "Unidades"), v: int0(s.totals.cases), cur: s.totals.cases, b: s.prev.cases, was: int0(s.prev.cases) },
    { k: L("Pounds", "Kilos"), v: `${int0(s.totals.lbs)} lb`, cur: s.totals.lbs, b: s.prev.lbs, was: `${int0(s.prev.lbs)} lb` },
  ];
  const th = "py-1.5 pr-3 font-medium";

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{L("Client sales", "Ventas por cliente")}</h1>
          <p className="text-sm text-muted">{label}{prev && <>, {L("compared with", "comparado con")} {prev}</>}. {L("From invoices; credits subtracted. Admin and managers only.", "Desde facturas; notas de crédito restadas. Solo administradores y encargados.")}</p>
        </div>
        <div className="flex min-w-0 max-w-full flex-wrap items-start gap-2">
          <PeriodPicker basePath="/sales" period={picker} years={years} today={today} lang={lang} quick={["week"]} />
          {r.key !== defRange && <ClearFilters lang={lang} href="/sales" />}
          <DownloadReport lang={lang} report={report} big label={L("Download report", "Descargar reporte")} />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map((t) => (
          <div key={t.k} className="rounded-2xl border border-line bg-white p-4">
            <p className="text-xs uppercase tracking-wide text-muted">{t.k}</p>
            <p className="tabular text-2xl font-semibold">{t.v}</p>
            {prev && <p className="text-xs text-muted"><Trend cur={t.cur} before={t.b} /> {L("was", "era")} {t.was}</p>}
          </div>
        ))}
      </div>

      {s.months.length > 1 && (
        <Card title={L("Sales $ by month", "Ventas S/ por mes")}>
          <div className="flex h-32 items-end gap-1">
            {s.months.map((m) => (
              <div key={m.d} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1" title={`${pointLabel(m.d, "month", lang)}: ${usd0(m.amount)} · ${int0(m.cases)} ${L("cases", "unidades")}`}>
                <div className="w-full rounded-t bg-brand-600/80" style={{ height: `${Math.max(2, ((m.amount ?? 0) / max) * 100)}%` }} />
                <span className="truncate text-[10px] text-muted">{pointLabel(m.d, "month", lang).split(" ")[0]}</span>
              </div>
            ))}
          </div>
        </Card>
      )}

      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-2" title={`${L("Clients ranked", "Clientes en el ranking")} (${s.clients.length})`}>
          {s.clients.length === 0 ? <Empty>{L(`Nothing invoiced in ${label}.`, `Nada facturado en ${label}.`)}</Empty> : (
            <div className="max-h-[36rem] overflow-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-white text-left text-xs text-muted">
                  <tr><th className={th}>#</th><th className={th}>{L("Client", "Cliente")}</th><th className={th}>{L("AE", "Vend.")}</th><th className={`${th} text-right`}>$</th><th className={`${th} text-right`}>{L("Share", "Participación")}</th>{prev && <th className={`${th} text-right`}>{L("vs before", "vs antes")}</th>}<th className={`${th} text-right`}>{L("Cases", "Unidades")}</th><th className={`${th} text-right`}>lb</th><th className="py-1.5 text-right font-medium">{L("Last", "Última")}</th></tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {s.clients.map((c, i) => (
                    <tr key={c.company_id}>
                      <td className="tabular py-1.5 pr-3 text-muted">{i + 1}</td>
                      <td className="py-1.5 pr-3"><Link href={`/companies/${c.company_id}`} className="font-medium hover:text-brand-700">{c.name}</Link>{c.province && <span className="ml-1 text-xs text-muted">{c.province}</span>}</td>
                      <td className="py-1.5 pr-3 text-xs">{repOf(c)}</td>
                      <td className="tabular py-1.5 pr-3 text-right">{usd0(c.amount)}</td>
                      <td className="tabular py-1.5 pr-3 text-right text-xs text-muted">{s.totals.amount ? `${((c.amount / s.totals.amount) * 100).toFixed(1)}%` : ""}</td>
                      {prev && <td className="py-1.5 pr-3 text-right text-xs"><Trend cur={c.amount} before={c.prev_amount} /></td>}
                      <td className="tabular py-1.5 pr-3 text-right">{int0(c.cases)}</td>
                      <td className="tabular py-1.5 pr-3 text-right">{int0(c.lbs)}</td>
                      <td className="py-1.5 text-right text-xs text-muted">{c.last_date ?? ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <div className="space-y-5">
          <Card title={L("By Account Executive (assigned accounts)", "Por vendedor (clientes asignados)")}>
            <table className="w-full text-sm">
              <tbody className="divide-y divide-line">
                {repRows.map(([name, x]) => (
                  <tr key={name}><td className="py-1.5 pr-2">{name}<span className="block text-xs text-muted">{L(`${x.clients} clients`, `${x.clients} clientes`)}</span></td><td className="tabular py-1.5 pr-2 text-right">{usdShort(x.amount)}</td><td className="py-1.5 text-right text-xs"><Trend cur={x.amount} before={x.prev} /></td></tr>
                ))}
              </tbody>
            </table>
          </Card>
          {s.lost.length > 0 && (
            <Card title={`${L("Stopped buying", "Dejaron de comprar")} (${s.lost.length})`}>
              <p className="mb-2 text-xs text-muted">{L(`Bought in ${prev}, nothing invoiced in ${label}.`, `Compraron en ${prev}, nada en ${label}.`)}</p>
              <ul className="divide-y divide-line text-sm">
                {s.lost.slice(0, 15).map((c) => <li key={c.company_id} className="flex justify-between gap-2 py-1.5"><Link href={`/companies/${c.company_id}`} className="truncate hover:text-brand-700">{c.name}</Link><span className="tabular text-muted">{usdShort(c.prev_amount)}</span></li>)}
              </ul>
            </Card>
          )}
        </div>
      </div>

      <Card title={`${L("Items that sell", "Artículos más vendidos")} (${s.items.length})`}>
        {s.items.length === 0 ? <Empty>{L("No items.", "Ningún artículo.")}</Empty> : (
          <div className="max-h-[32rem] overflow-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-white text-left text-xs text-muted">
                <tr><th className={th}>{L("Item", "Artículo")}</th><th className={`${th} text-right`}>$</th>{prev && <th className={`${th} text-right`}>{L("vs before", "vs antes")}</th>}<th className={`${th} text-right`}>{L("Cases", "Unidades")}</th><th className={`${th} text-right`}>lb</th><th className="py-1.5 text-right font-medium">{L("Clients", "Clientes")}</th></tr>
              </thead>
              <tbody className="divide-y divide-line">
                {s.items.map((i) => (
                  <tr key={(i.sku ?? "") + i.description}>
                    <td className="py-1.5 pr-3"><span className="block max-w-[26rem] truncate">{i.description}</span>{i.sku && <span className="text-xs text-muted">{i.sku}</span>}</td>
                    <td className="tabular py-1.5 pr-3 text-right">{usd0(i.amount)}</td>
                    {prev && <td className="py-1.5 pr-3 text-right text-xs"><Trend cur={i.amount} before={i.prev_amount} /></td>}
                    <td className="tabular py-1.5 pr-3 text-right">{int0(i.cases)}</td>
                    <td className="tabular py-1.5 pr-3 text-right">{int0(i.lbs)}</td>
                    <td className="tabular py-1.5 text-right">{i.clients}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
