import Link from "@/components/link";
import clsx from "clsx";
import { monthName, type Period } from "@/lib/period";

/**
 * Pick a period: quick ranges, then a year, then one of that year's months.
 * The month row is always shown (the current year's months while a quick range is on),
 * so any month is one tap away.
 * Plain links, so it works the same on a phone and a laptop and the address can be shared.
 * `params` keeps the other filters (a rep, say) when the period changes.
 */
export function PeriodPicker({ basePath, period, years, today, params = {}, lang, quick = ["7d", "28d", "90d"], param = "range" }: {
  basePath: string; period: Period; years: number[]; today: string; params?: Record<string, string | undefined>; lang: "it" | "en"; quick?: string[]; param?: string;
}) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const href = (range: string) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v) q.set(k, v);
    q.set(param, range);
    return `${basePath}?${q}`;
  };
  const quickLabel = (k: string) => (k === "week" ? L("This week", "Esta semana") : k === "7d" ? L("7 days", "7 días") : k === "28d" ? L("4 weeks", "4 semanas") : L("90 days", "90 días"));
  const chip = (on: boolean, disabled = false) => clsx("shrink-0 rounded-lg px-3 py-1.5", on ? "bg-white font-medium shadow-sm" : disabled ? "text-stone-300" : "text-muted hover:text-stone-900");
  const thisYear = Number(today.slice(0, 4));
  const thisMonth = Number(today.slice(5, 7));
  const pickedYear = period.kind === "month" || period.kind === "year";
  return (
    <div className="min-w-0 max-w-full space-y-1.5 text-sm">
      <div className="flex gap-1 overflow-x-auto rounded-xl bg-stone-100 p-1">
        {quick.map((k) => <Link key={k} href={href(k)} className={chip(period.key === k)}>{quickLabel(k)}</Link>)}
        <span className="mx-1 w-px shrink-0 self-stretch bg-stone-200" aria-hidden />
        {years.map((y) => <Link key={y} href={href(String(y))} className={chip(period.year === y && pickedYear)}>{y}</Link>)}
      </div>
      <div className="flex gap-1 overflow-x-auto rounded-xl bg-stone-100 p-1" aria-label={L("Month", "Mes")}>
          <Link href={href(String(period.year))} className={chip(period.kind === "year")}>{L("Full year", "Año completo")}</Link>
          {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => {
            const future = period.year > thisYear || (period.year === thisYear && m > thisMonth);
            return future
              ? <span key={m} className={chip(false, true)}>{monthName(m, lang, true)}</span>
              : <Link key={m} href={href(`${period.year}-${String(m).padStart(2, "0")}`)} className={chip(period.kind === "month" && period.month === m)}>{monthName(m, lang, true)}</Link>;
          })}
      </div>
    </div>
  );
}
