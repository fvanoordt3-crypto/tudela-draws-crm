import type { createClient } from "@/lib/supabase/server";
import { readAccountSales, readRanking, type AccountSales, type SalesRange, type SalesRanking } from "@/lib/sales";

type Supa = Awaited<ReturnType<typeof createClient>>;
/** ready=false until the sales_summary migration (crm-import/29-sales-summary.sql) is run. */
const missing = (m: string) => /does not exist|schema cache|Could not find the function/i.test(m);

/** One account's sales for a period, added up in the database from ALL invoices (one trip, small answer). */
export async function loadAccountSales(supabase: Supa, companyId: string, r: SalesRange): Promise<{ data: AccountSales | null; ready: boolean }> {
  const { data, error } = await supabase.rpc("account_sales", {
    p_company: companyId, p_from: r.from, p_to: r.to, p_prev_from: r.prevFrom, p_prev_to: r.prevTo, p_bucket: r.bucket,
  });
  if (error) return { data: null, ready: !missing(error.message) };
  return { data: readAccountSales(data), ready: true };
}

/** Every client ranked for a period (admin/manager only; the database refuses anyone else). */
export async function loadSalesRanking(supabase: Supa, r: SalesRange): Promise<{ data: SalesRanking | null; ready: boolean }> {
  const { data, error } = await supabase.rpc("sales_ranking", { p_from: r.from, p_to: r.to, p_prev_from: r.prevFrom, p_prev_to: r.prevTo });
  if (error) return { data: null, ready: !missing(error.message) };
  return { data: readRanking(data), ready: true };
}
