import Link from "@/components/link";
import { createClient } from "@/lib/supabase/server";
import { getT, getTz, isManager, requireProfile } from "@/lib/session";
import { localDate } from "@/lib/dates";
import { monthName } from "@/lib/period";
import { soles } from "@/lib/services";
import { MONTHLY_PROFIT_GOAL } from "@/lib/business";
import { Expenses, type Expense } from "./expenses";

export const dynamic = "force-dynamic";

type Sale = { purchased_on: string; total: number | null; cost: number | null; quantity: number | null; product: string | null; items: string; origin: string | null };

/**
 * Utilidad: profit (price minus production cost) per month, against the monthly goal in src/lib/business.ts.
 * Only sales marked "Concretado" count. A sale's cost comes from the sales Excel (EGRESO × CANTIDAD) or,
 * when the file has none, from the product's cost in Productos y stock.
 */
export default async function ProfitPage() {
  const me = await requireProfile();
  const { lang } = await getT();
  const tz = await getTz();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const lg = lang === "it" ? "it" : "en";
  const today = localDate(new Date(), tz);
  const [y, m, d] = today.split("-").map(Number);
  const monthStart = `${today.slice(0, 7)}-01`;
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const daysLeft = daysInMonth - d;
  const from12 = new Date(Date.UTC(y, m - 12, 1)).toISOString().slice(0, 10);
  const from90 = new Date(Date.UTC(y, m - 1, d - 90)).toISOString().slice(0, 10);

  const supabase = await createClient();
  const [{ data: months }, { data: recent }, { data: products }, { data: expenses }] = await Promise.all([
    supabase.from("monthly_profit").select("month, sales, revenue, cost, profit, without_cost").gte("month", from12).order("month", { ascending: false }),
    supabase.from("purchases").select("purchased_on, total, cost, quantity, product, items, origin").eq("status", "done").gte("purchased_on", from90 < monthStart ? from90 : monthStart).limit(5000),
    supabase.from("products").select("name, unit_cost, retail_price, price").eq("active", true).not("unit_cost", "is", null),
    supabase.from("expenses").select("id, spent_on, kind, status, description, amount, tax").order("spent_on", { ascending: false }).limit(40),
  ]);
  // Monthly expenses (not stock purchases: each sale already carries its product cost).
  const monthExpenses = ((expenses ?? []) as Expense[]).filter((e) => e.spent_on >= monthStart && e.kind !== "purchase").reduce((a, e) => a + Number(e.amount) + Number(e.tax), 0);

  // Sales without a cost in the file: use the product's cost from the catalog when the names match.
  const costOf = new Map((products ?? []).map((p) => [String(p.name).toLowerCase(), Number(p.unit_cost)]));
  const saleCost = (s: Sale) => (s.cost != null ? Number(s.cost) : s.product && costOf.has(s.product.toLowerCase()) ? costOf.get(s.product.toLowerCase())! * Number(s.quantity ?? 1) : null);
  const sales = (recent ?? []) as Sale[];
  const thisMonth = sales.filter((s) => s.purchased_on >= monthStart);
  const revenue = thisMonth.reduce((a, s) => a + Number(s.total ?? 0), 0);
  const cost = thisMonth.reduce((a, s) => a + (saleCost(s) ?? 0), 0);
  const noCost = thisMonth.filter((s) => saleCost(s) == null).length;
  const profit = revenue - cost;
  const pct = Math.max(0, Math.min(100, (profit / MONTHLY_PROFIT_GOAL) * 100));
  const pace = d > 0 ? (profit / d) * daysInMonth : 0;
  const missing = Math.max(0, MONTHLY_PROFIT_GOAL - profit);

  // Profit per product, last 90 days: which ones to push when the month is short.
  const per = new Map<string, { units: number; revenue: number; cost: number; known: number }>();
  for (const s of sales.filter((x) => x.purchased_on >= from90)) {
    const k = s.product || s.items || "—";
    const g = per.get(k) ?? { units: 0, revenue: 0, cost: 0, known: 0 };
    const c = saleCost(s);
    g.units += Number(s.quantity ?? 1);
    g.revenue += Number(s.total ?? 0);
    if (c != null) { g.cost += c; g.known += Number(s.quantity ?? 1); }
    per.set(k, g);
  }
  const productRows = [...per.entries()].map(([name, g]) => ({ name, ...g, profit: g.revenue - g.cost, perUnit: g.known ? (g.revenue * (g.known / g.units) - g.cost) / g.known : null }))
    .sort((a, b) => (b.perUnit ?? -1) - (a.perUnit ?? -1));
  const best = productRows.filter((p) => p.perUnit != null && p.perUnit > 0).slice(0, 3);
  const unitsNeeded = best[0]?.perUnit ? Math.ceil(missing / best[0].perUnit) : null;

  const monthLabel = (iso: string) => `${monthName(Number(iso.slice(5, 7)), lg, true)} ${iso.slice(0, 4)}`;
  const tile = (label: string, value: string, hint?: string) => (
    <div className="rounded-2xl border border-line bg-white px-4 py-3">
      <p className="text-xs text-muted">{label}</p>
      <p className="tabular mt-0.5 text-xl font-semibold tracking-tight">{value}</p>
      {hint && <p className="text-[11px] text-muted">{hint}</p>}
    </div>
  );

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{L("Profit", "Utilidad")}</h1>
        <p className="text-sm text-muted">{L("Price minus production cost, sales marked done only. Not gross sales.", "Precio menos costo de producción, solo ventas concretadas. No es la facturación bruta.")}</p>
      </div>

      <section className="rounded-2xl border border-line bg-white p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold capitalize">{monthName(m, lg)} {y}: {soles(profit)} {L("of", "de")} {soles(MONTHLY_PROFIT_GOAL)}</h2>
          <span className="text-xs text-muted">{daysLeft === 0 ? L("Last day of the month", "Último día del mes") : L(`${daysLeft} days left`, `Quedan ${daysLeft} días`)}</span>
        </div>
        <div className="mt-2 h-3 overflow-hidden rounded-full bg-stone-100">
          <div className={`h-full rounded-full ${pct >= 100 ? "bg-emerald-500" : "bg-brand-500"}`} style={{ width: `${pct}%` }} />
        </div>
        <p className="mt-2 text-sm">
          {profit >= MONTHLY_PROFIT_GOAL
            ? L("Goal reached this month.", "Meta cumplida este mes.")
            : <>{L(`Missing ${soles(missing)}.`, `Faltan ${soles(missing)}.`)} {L(`At this pace the month closes at ${soles(pace)}.`, `A este ritmo el mes cierra en ${soles(pace)}.`)}
              {unitsNeeded != null && best[0] && <> {L(`That is about ${unitsNeeded} × ${best[0].name}.`, `Equivale a unas ${unitsNeeded} × ${best[0].name}.`)}</>}</>}
        </p>
        {noCost > 0 && <p className="mt-1 text-xs text-amber-800">{L(`${noCost} sales this month have no cost: add it in the Excel or in Products & stock.`, `${noCost} ventas de este mes no tienen costo: agrégalo en el Excel o en Productos y stock.`)}</p>}
      </section>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tile(L("Sales (gross)", "Ventas (bruto)"), soles(revenue), L(`${thisMonth.length} sales`, `${thisMonth.length} ventas`))}
        {tile(L("Production cost", "Costo de producción"), soles(cost))}
        {tile(L("Profit", "Utilidad"), soles(profit))}
        {tile(L("Margin", "Margen"), revenue ? `${Math.round((profit / revenue) * 100)}%` : "—", monthExpenses ? L(`After expenses: ${soles(profit - monthExpenses)}`, `Después de gastos: ${soles(profit - monthExpenses)}`) : undefined)}
      </div>

      <section className="rounded-2xl border border-line bg-white p-4">
        <h2 className="text-sm font-semibold">{L("Profit per product, last 90 days", "Utilidad por producto, últimos 90 días")}</h2>
        <p className="mb-2 text-xs text-muted">{L("Highest profit per unit first: the ones to push when the month is short.", "Primero los que más dejan por unidad: los que conviene empujar si falta para la meta.")}</p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-muted"><th className="py-1 pr-3 font-normal">{L("Product", "Producto")}</th><th className="py-1 pr-3 text-right font-normal">{L("Units", "Unidades")}</th><th className="py-1 pr-3 text-right font-normal">{L("Sales", "Ventas")}</th><th className="py-1 pr-3 text-right font-normal">{L("Cost", "Costo")}</th><th className="py-1 pr-3 text-right font-normal">{L("Profit", "Utilidad")}</th><th className="py-1 text-right font-normal">{L("Per unit", "Por unidad")}</th></tr></thead>
            <tbody>
              {productRows.map((p) => (
                <tr key={p.name} className="border-t border-line">
                  <td className="py-1.5 pr-3">{p.name}</td>
                  <td className="tabular py-1.5 pr-3 text-right">{p.units}</td>
                  <td className="tabular py-1.5 pr-3 text-right">{soles(p.revenue)}</td>
                  <td className="tabular py-1.5 pr-3 text-right">{p.known ? soles(p.cost) : "—"}</td>
                  <td className="tabular py-1.5 pr-3 text-right font-medium">{p.known ? soles(p.profit) : "—"}</td>
                  <td className="tabular py-1.5 text-right">{p.perUnit != null ? soles(p.perUnit) : "—"}</td>
                </tr>
              ))}
              {!productRows.length && <tr><td colSpan={6} className="py-3 text-stone-400">{L("No sales in the last 90 days.", "Sin ventas en los últimos 90 días.")}</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <Expenses rows={(expenses ?? []) as Expense[]} canEdit={isManager(me)} />

      <section className="rounded-2xl border border-line bg-white p-4">
        <h2 className="mb-2 text-sm font-semibold">{L("Month by month", "Mes a mes")}</h2>
        <ul className="space-y-1.5 text-sm">
          {(months ?? []).map((r) => {
            const p = Number(r.profit);
            return (
              <li key={r.month} className="grid grid-cols-[5.5rem_1fr_6rem] items-center gap-2">
                <span className="capitalize">{monthLabel(r.month)}</span>
                <span className="relative h-2 rounded-full bg-stone-100">
                  <span className={`absolute inset-y-0 left-0 rounded-full ${p >= MONTHLY_PROFIT_GOAL ? "bg-emerald-500" : "bg-brand-500/80"}`} style={{ width: `${Math.max(2, Math.min(100, (p / MONTHLY_PROFIT_GOAL) * 100))}%` }} />
                </span>
                <span className="tabular text-right text-xs">{soles(p)}<span className="block text-[11px] text-muted">{r.sales} {L("sales", "ventas")}</span></span>
              </li>
            );
          })}
          {!(months ?? []).length && <li className="text-stone-400">{L("No sales yet: upload the Excel in ", "Aún no hay ventas: sube el Excel en ")}<Link href="/ventas" className="text-brand-700">{L("Sales", "Ventas")}</Link>.</li>}
        </ul>
        <p className="mt-2 text-[11px] text-muted">{L(`Green = goal of ${soles(MONTHLY_PROFIT_GOAL)} reached. The goal is set in src/lib/business.ts.`, `Verde = meta de ${soles(MONTHLY_PROFIT_GOAL)} cumplida.`)}</p>
      </section>
    </div>
  );
}
