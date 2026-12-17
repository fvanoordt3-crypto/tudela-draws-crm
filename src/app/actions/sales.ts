"use server";

import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/session";
import { loadAccountSales } from "@/lib/sales.server";
import { salesRange, type AccountSales } from "@/lib/sales";
import { localDate } from "@/lib/dates";

/** The account page's Sales card asks for another period without reloading the page. */
export async function accountSalesFor(companyId: string, range: string): Promise<{ data: AccountSales | null; ready: boolean }> {
  await requireProfile();
  if (!/^[0-9a-f-]{36}$/i.test(companyId)) return { data: null, ready: true };
  const supabase = await createClient();
  return loadAccountSales(supabase, companyId, salesRange(range, localDate()));
}
