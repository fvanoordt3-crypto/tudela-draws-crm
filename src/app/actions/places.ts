"use server";

import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/session";
import type { PlaceHit } from "@/lib/place";

type Row = { id: string; name: string; address: string | null; city: string | null; province: string | null };
const addr = (c: Row) => [c.address?.trim(), c.city?.trim(), c.province].filter(Boolean).join(", ");
const hit = (c: Row): PlaceHit | null => {
  const a = addr(c);
  if (!a) return null;
  return { label: c.name, address: a, value: `${c.name}, ${a}`, source: "crm" };
};

/**
 * Places the CRM already knows, for a "Where" box: first the accounts of the people you're meeting
 * (or the account of the stop), then any account whose name or address matches what you type.
 */
export async function crmPlaces(input: { q?: string; contactIds?: string[]; companyIds?: string[] }): Promise<PlaceHit[]> {
  await requireProfile();
  const supabase = await createClient();
  const out: PlaceHit[] = [];
  const push = (rows: Row[] | null) => { for (const r of rows ?? []) { const h = hit(r); if (h && !out.some((o) => o.value === h.value)) out.push(h); } };
  const companyIds = new Set((input.companyIds ?? []).filter(Boolean));
  const contactIds = (input.contactIds ?? []).filter(Boolean).slice(0, 20);
  if (contactIds.length) {
    const { data } = await supabase.from("contacts").select("company_id").in("id", contactIds);
    for (const c of data ?? []) if (c.company_id) companyIds.add(c.company_id as string);
  }
  if (companyIds.size) {
    const { data } = await supabase.from("companies").select("id, name, address, city, province").in("id", Array.from(companyIds).slice(0, 20)).is("deleted_at", null);
    push(data as Row[] | null);
  }
  const term = (input.q ?? "").trim().replace(/[%,()*]/g, " ").trim();
  if (term.length >= 2) {
    const { data } = await supabase.from("companies").select("id, name, address, city, province")
      .is("deleted_at", null).or(`name.ilike.%${term}%,address.ilike.%${term}%`).not("address", "is", null).limit(6);
    push(data as Row[] | null);
  }
  return out.slice(0, 8);
}
