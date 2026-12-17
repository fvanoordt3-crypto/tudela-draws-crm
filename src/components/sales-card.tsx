"use client";

import { useState, useTransition } from "react";
import Link from "@/components/link";
import clsx from "clsx";
import { Loader2 } from "lucide-react";
import { DownloadReport } from "@/components/download-report";
import { accountSalesFor } from "@/app/actions/sales";
import { monthName } from "@/lib/period";
import {
  SALES_FIRST_YEAR, accountSalesReport, change, fillLine, int0, pointLabel, rangeLabel, salesRange, usd0, usdShort,
  type AccountSales,
} from "@/lib/sales";

/**
 * "Sales" on the account page (joe, 15 Dec 2026): what this client buys in total, from every invoice since
 * January 2024, added up in the database. Pick a week, month, year or all years; the card asks the server for
 * the new totals without reloading the page. Download = designed PDF / Excel like the dashboard.
 */
export function SalesCard({ companyId, account, initial, initialRange, ready, today, lang }: {
  companyId: string; account: string; initial: AccountSales | null; initialRange: string; ready: boolean; today: string; lang: "en" | "it";
}) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [rangeKey, setRangeKey] = useState(initialRange);
  const [data, setData] = useState<AccountSales | null>(initial);
  const [failed, setFailed] = useState(false);
  const [allItems, setAllItems] = useState(false);
  const [pending, start] = useTransition();
  const r = salesRange(rangeKey, today);

  if (!ready) return <p className="text-sm text-muted">{L("Sales totals switch on once the database update (crm-import/29-sales-summary.sql) is run.", "Los totales de ventas se activan después de actualizar la base de datos (sales-summary).")}</p>;
  if (!data || data.all.invoices === 0) return <p className="text-sm text-muted">{L("No invoices for this account in the sales file yet.", "Ninguna factura para este cliente en el archivo de ventas.")}</p>;

  const pick = (key: string) => {
    if (key === rangeKey) return;
    setRangeKey(key); setFailed(false);
    start(async () => {
      try {
        const res = await accountSalesFor(companyId, key);
        if (res.data) setData(res.data); else setFailed(true);
      } catch { setFailed(true); }
    });
  };

  const s = data;
  const money = s.money;
  const { label, prev } = rangeLabel(r, lang);
  const thisYear = Number(today.slice(0, 4)), thisMonth = Number(today.slice(5, 7));
  const firstYear = Math.max(SALES_FIRST_YEAR, Number((s.all.first_date ?? `${SALES_FIRST_YEAR}`).slice(0, 4)));
  const years = Array.from({ length: thisYear - firstYear + 1 }, (_, i) => firstYear + i);
  const chip = (on: boolean, off = false) => clsx("shrink-0 rounded-lg px-2.5 py-1 text-xs", on ? "bg-white font-medium shadow-sm" : off ? "text-stone-300" : "text-muted hover:text-stone-900");
  const showMonths = r.kind === "year" || r.kind === "month";

  const items = allItems ? s.items : s.items.slice(0, 8);
  const line = fillLine(s.line, r);
  const metric = (p: { amount: number | null; cases: number }) => (money ? p.amount ?? 0 : p.cases);
  const max = Math.max(1, ...line.map(metric));
  const fmtDay = (d: string | null | undefined) => (d ? new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString(lang === "it" ? "es-PE" : "en-US", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "—");

  const Trend = ({ cur, before }: { cur: number | null; before: number | null }) => {
    const c = change(cur, before);
    if (c == null || !prev) return null;
    return <span className={clsx("text-[11px] font-medium", c > 0 ? "text-emerald-700" : c < 0 ? "text-red-700" : "text-muted")}>{c > 0 ? "▲" : c < 0 ? "▼" : "="} {Math.abs(c)}%</span>;
  };
  const tiles = [
    ...(money ? [{ k: L("Sales", "Ventas"), v: usd0(s.totals.amount), cur: s.totals.amount, before: s.prev.amount, was: usdShort(s.prev.amount) }] : []),
    { k: L("Cases", "Unidades"), v: int0(s.totals.cases), cur: s.totals.cases, before: s.prev.cases, was: int0(s.prev.cases) },
    { k: L("Pounds", "Kilos"), v: `${int0(s.totals.lbs)} lb`, cur: s.totals.lbs, before: s.prev.lbs, was: `${int0(s.prev.lbs)} lb` },
    { k: L("Invoices", "Facturas"), v: int0(s.totals.invoices), cur: s.totals.invoices, before: s.prev.invoices, was: int0(s.prev.invoices) },
  ];

  return (
    <div className={clsx("space-y-3 text-sm", pending && "opacity-60")} aria-busy={pending}>
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex gap-1 overflow-x-auto rounded-xl bg-stone-100 p-1">
            <button type="button" onClick={() => pick("week")} className={chip(r.kind === "week")}>{L("This week", "Esta semana")}</button>
            <span className="mx-0.5 w-px shrink-0 self-stretch bg-stone-200" aria-hidden />
            {years.map((y) => <button key={y} type="button" onClick={() => pick(String(y))} className={chip((r.kind === "year" || r.kind === "month") && r.year === y)}>{y}</button>)}
            <button type="button" onClick={() => pick("all")} className={chip(r.kind === "all")}>{L("All years", "Todos los años")}</button>
          </div>
          {showMonths && (
            <div className="flex gap-1 overflow-x-auto rounded-xl bg-stone-100 p-1" aria-label={L("Month", "Mes")}>
              <button type="button" onClick={() => pick(String(r.year))} className={chip(r.kind === "year")}>{L("Full year", "Año completo")}</button>
              {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => {
                const future = r.year > thisYear || (r.year === thisYear && m > thisMonth);
                return future ? <span key={m} className={chip(false, true)}>{monthName(m, lang, true)}</span>
                  : <button key={m} type="button" onClick={() => pick(`${r.year}-${String(m).padStart(2, "0")}`)} className={chip(r.kind === "month" && r.month === m)}>{monthName(m, lang, true)}</button>;
              })}
            </div>
          )}
        </div>
        <div className="flex items-center gap-2">
          {pending && <Loader2 size={14} className="animate-spin text-muted" aria-label={L("Loading", "Cargando")} />}
          <DownloadReport lang={lang} make={() => accountSalesReport(account, s, r, lang)} />
        </div>
      </div>
      {failed && <p className="text-xs text-red-700">{L("Could not load that period. Try again.", "Periodo no cargado. Intenta de nuevo.")}</p>}

      <p className="text-xs text-muted">{label}{prev && <> · {L("compared with", "comparado con")} {prev}</>} · {L("from invoices, credits subtracted", "desde facturas, notas de crédito restadas")}</p>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {tiles.map((t) => (
          <div key={t.k} className="rounded-xl border border-line bg-white p-2.5">
            <p className="text-[11px] uppercase tracking-wide text-muted">{t.k}</p>
            <p className="tabular text-lg font-semibold leading-tight">{t.v}</p>
            {prev && <p className="text-[11px] text-muted"><Trend cur={t.cur} before={t.before} /> {L("was", "era")} {t.was}</p>}
          </div>
        ))}
      </div>

      {s.totals.invoices === 0 && s.totals.cases === 0 ? (
        <p className="text-muted">{L(`Nothing invoiced in ${label}.`, `Nada facturado en ${label}.`)}{s.all.last_date && <> {L("Last invoice", "Última factura")}: {fmtDay(s.all.last_date)}.</>}</p>
      ) : (
        <>
          {line.length > 1 && (
            <div>
              <p className="mb-1 text-xs font-medium text-muted">{money ? L("Sales $ over time", "Ventas S/ en el tiempo") : L("Cases over time", "Unidades en el tiempo")}</p>
              <div className="flex h-24 items-end gap-[2px]" role="img" aria-label={money ? L("Sales over time", "Ventas en el tiempo") : L("Cases over time", "Unidades en el tiempo")}>
                {line.map((p) => {
                  const v = metric(p);
                  return (
                    <div key={p.d} className="group relative flex h-full min-w-0 flex-1 items-end" title={`${pointLabel(p.d, r.bucket, lang)}: ${money ? usd0(p.amount) : int0(p.cases)} · ${int0(p.cases)} ${L("cases", "unidades")} · ${int0(p.lbs)} lb`}>
                      <div className={clsx("w-full rounded-t-sm", v < 0 ? "bg-red-300" : "bg-brand-600/80 group-hover:bg-brand-700")} style={{ height: `${Math.max(v > 0 ? 3 : 0, (Math.abs(v) / max) * 100)}%` }} />
                    </div>
                  );
                })}
              </div>
              <div className="mt-0.5 flex justify-between text-[10px] text-muted"><span>{pointLabel(line[0].d, r.bucket, lang)}</span><span>{pointLabel(line[line.length - 1].d, r.bucket, lang)}</span></div>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted">
                <tr>
                  <th className="py-1 pr-2">{L("Item", "Artículo")}</th>
                  <th className="py-1 pr-2 text-right">{L("Cases", "Unidades")}</th>
                  <th className="py-1 pr-2 text-right">lb</th>
                  {money && <th className="py-1 pr-2 text-right">$</th>}
                  {prev && <th className="py-1 pr-2 text-right">{L("vs before", "vs antes")}</th>}
                  <th className="py-1 text-right">{L("Last", "Última")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {items.map((i) => (
                  <tr key={(i.sku ?? "") + i.description}>
                    <td className="py-1.5 pr-2">
                      <span className="block max-w-[18rem] truncate">{i.product_id ? <Link href={`/catalog?q=${encodeURIComponent(i.sku ?? i.description)}`} className="hover:text-brand-700">{i.description}</Link> : i.description}</span>
                      <span className="text-xs text-muted">{[i.sku, L(`${i.invoices} invoices`, `${i.invoices} facturas`)].filter(Boolean).join(" · ")}</span>
                    </td>
                    <td className="tabular py-1.5 pr-2 text-right">{int0(i.cases)}</td>
                    <td className="tabular py-1.5 pr-2 text-right">{int0(i.lbs)}</td>
                    {money && <td className="tabular py-1.5 pr-2 text-right">{usd0(i.amount)}</td>}
                    {prev && <td className="py-1.5 pr-2 text-right"><Trend cur={i.cases || i.lbs} before={i.cases ? i.prev_cases : i.prev_lbs} />{!(i.cases ? i.prev_cases : i.prev_lbs) && <span className="text-[11px] font-medium text-emerald-700">{L("new", "nuevo")}</span>}</td>}
                    <td className="py-1.5 text-right text-xs text-muted">{fmtDay(i.last_date)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {s.items.length > 8 && <button type="button" onClick={() => setAllItems((a) => !a)} className="text-xs font-medium text-brand-700">{allItems ? L("Show fewer", "Mostrar menos") : L(`Show all ${s.items.length} items`, `Mostrar los ${s.items.length} artículos`)}</button>}
        </>
      )}

      {s.years.length > 0 && (
        <div className="overflow-x-auto rounded-xl bg-stone-50 p-2">
          <table className="w-full text-xs">
            <thead className="text-left text-muted"><tr><th className="pr-2">{L("Year", "Año")}</th><th className="pr-2 text-right">{L("Invoices", "Facturas")}</th><th className="pr-2 text-right">{L("Cases", "Unidades")}</th><th className="pr-2 text-right">lb</th>{money && <th className="text-right">$</th>}</tr></thead>
            <tbody>
              {s.years.map((y) => (
                <tr key={y.year}>
                  <td className="pr-2 font-medium"><button type="button" onClick={() => pick(String(y.year))} className="hover:text-brand-700">{y.year}</button>{y.year === thisYear && <span className="ml-1 font-normal text-muted">{L("so far", "hasta ahora")}</span>}</td>
                  <td className="tabular pr-2 text-right">{int0(y.invoices)}</td>
                  <td className="tabular pr-2 text-right">{int0(y.cases)}</td>
                  <td className="tabular pr-2 text-right">{int0(y.lbs)}</td>
                  {money && <td className="tabular text-right">{usd0(y.amount)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-1 text-[11px] text-muted">{L("Buying since", "Cliente desde")} {fmtDay(s.all.first_date)} · {L("last invoice", "última factura")} {fmtDay(s.all.last_date)}{s.last?.reference ? ` (${s.last.reference})` : ""}</p>
        </div>
      )}
    </div>
  );
}
