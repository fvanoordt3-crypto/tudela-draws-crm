"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { canWrite, requireProfile } from "@/lib/session";
import { companyAddr, formatAddress, offerReason, parseStreetAddress, type OfferReason } from "@/lib/address-offer";
import { US_STATE, US_ZIP, type Addr } from "@/lib/orders";

export interface AddressOffer { companyId: string; name: string; current: string | null; next: Addr; nextText: string; reason: OfferReason }

/**
 * The accounts a typed address could belong to (the account itself, or the accounts of the people
 * being met) that have no address yet or a different one. Empty when the text is not a street address.
 */
export async function addressOffers(input: { text: string; contactIds?: string[]; companyIds?: (string | null)[] }): Promise<AddressOffer[]> {
  const me = await requireProfile();
  if (!canWrite(me)) return [];
  const typed = parseStreetAddress(input.text);
  if (!typed) return [];
  const supabase = await createClient();
  const ids = new Set((input.companyIds ?? []).filter((x): x is string => !!x));
  const contactIds = (input.contactIds ?? []).filter(Boolean).slice(0, 20);
  if (contactIds.length) {
    const { data } = await supabase.from("contacts").select("company_id").in("id", contactIds);
    for (const c of data ?? []) if (c.company_id) ids.add(c.company_id as string);
  }
  if (!ids.size) return [];
  const { data } = await supabase.from("companies").select("id, name, address, city, province, custom").in("id", Array.from(ids).slice(0, 5)).is("deleted_at", null);
  const out: AddressOffer[] = [];
  for (const co of data ?? []) {
    const cur = companyAddr(co);
    const reason = offerReason(cur.street ? cur : null, typed);
    if (reason) out.push({ companyId: co.id as string, name: co.name as string, current: cur.street ? formatAddress(cur) : null, next: typed, nextText: formatAddress(typed), reason });
  }
  return out.slice(0, 3);
}

/** The rep said Yes: keep this address on the account (street in address, ZIP in custom.zip, city, state). */
export async function saveCompanyAddress(companyId: string, a: Addr): Promise<{ ok?: true; error?: string }> {
  const me = await requireProfile();
  if (!canWrite(me)) return { error: "not allowed" };
  const street = (a.street ?? "").trim(), city = (a.city ?? "").trim(), state = (a.state ?? "").trim().toUpperCase(), zip = (a.zip ?? "").trim();
  if (!street || !city || !US_STATE.test(state) || (zip && !US_ZIP.test(zip))) return { error: "Dirección incompleta." };
  const supabase = await createClient();
  const { data: co } = await supabase.from("companies").select("custom").eq("id", companyId).maybeSingle();
  if (!co) return { error: "No se encontró la empresa." };
  const custom = { ...((co.custom ?? {}) as Record<string, unknown>) };
  if (zip) custom.zip = zip; else delete custom.zip;
  delete custom.geo; // the map pin belonged to the old address: found again from the new one
  const { data, error } = await supabase.from("companies").update({ address: street, city, province: state, custom }).eq("id", companyId).select("id");
  if (error) return { error: error.message };
  if (!data?.length) return { error: "No puedes cambiar esta empresa." };
  revalidatePath(`/companies/${companyId}`);
  return { ok: true };
}
