import { createClient } from "@/lib/supabase/server";
import { getT, requireProfile } from "@/lib/session";
import { MapTabs } from "@/components/map-tabs";
import type { NearAccount } from "@/lib/near";
import { NearMe } from "./near-me";

export const dynamic = "force-dynamic";

/** Accounts sorted by distance from the phone. The location stays on the phone; the page only sends the account list. */
export default async function NearPage() {
  await requireProfile();
  const { lang } = await getT();
  const supabase = await createClient();
  // One trip: accounts plus the towns of their contacts (for accounts with no town of their own).
  const [{ data: cos }, { data: people }] = await Promise.all([
    supabase.from("companies").select("id, name, account_type, tier, address, city, province, geo:custom->geo").is("deleted_at", null).limit(50000),
    supabase.from("contacts").select("company_id, city").is("deleted_at", null).not("company_id", "is", null).not("city", "is", null).limit(50000),
  ]);
  const townOf = new Map<string, string>();
  for (const p of (people ?? []) as { company_id: string; city: string }[]) if (p.city.trim() && !townOf.has(p.company_id)) townOf.set(p.company_id, p.city.trim());
  const accounts: NearAccount[] = ((cos ?? []) as NearAccount[]).map((c) => ({ ...c, contactCity: c.city?.trim() ? null : townOf.get(c.id) ?? null }));
  return (
    <>
      <MapTabs active="near" lang={lang} />
      <NearMe accounts={accounts} lang={lang === "it" ? "it" : "en"} />
    </>
  );
}
