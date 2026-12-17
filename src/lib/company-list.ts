// The Accounts list query, shared by the page and its Excel export (so the file is exactly what's on screen).
import { loadTeamTerritory } from "./session";
import type { createClient } from "@/lib/supabase/server";
import type { Profile } from "@/lib/session";
import { daysAgo } from "@/lib/dates";
import { menuTerms } from "@/lib/menu-leads";
import { applyUnassigned, assignedOr, assignedTo, sellsTerritory } from "@/lib/assignment";

type Supa = Awaited<ReturnType<typeof createClient>>;

export interface CompanyListParams {
  q?: string; channel?: string; type?: string; sort?: string; owner?: string; seat?: string;
  /** assigned to: "me", a rep id, or "none" (nobody covers it) */ assigned?: string;
  /** menu words: all must be on the menu */ has?: string;
  /** menu words: none may be on the menu */ not?: string;
  minloc?: string; minprice?: string;
  /** focus tier a/b/c */ tier?: string;
}

const num = (v: unknown) => (typeof v === "number" ? v : 0);
const TIER_ORDER: Record<string, number> = { a: 0, b: 1, c: 2, d: 3 };

export async function loadCompanyList(supabase: Supa, me: Profile, sp: CompanyListParams, limit = 1000) {
  let q = supabase
    .from("companies")
    .select("id, name, address, city, province, owner_id, website, channel, account_type, customer_code, tier, custom, wholesaler_id, profiles!companies_owner_id_fkey(full_name), contacts(last_contacted_at, status, deleted_at, email, phone), deals!deals_company_id_fkey(value, stage, deleted_at), activities(occurred_at)", { count: "exact" })
    .order("occurred_at", { referencedTable: "activities", ascending: false })
    .limit(1, { referencedTable: "activities" })
    .is("deleted_at", null)
    .order("name")
    .limit(limit);
  const terr = await loadTeamTerritory();
  // Reps open on the accounts in their territory; everyone can switch to the whole list.
  const assigned = sp.assigned ?? (!sp.seat && !sp.owner && sellsTerritory(me) ? "me" : undefined);
  const mine = assigned === "me";
  if (assigned === "none") q = applyUnassigned(q, terr);
  else if (assigned === "me" || (assigned && /^[0-9a-f-]{36}$/.test(assigned))) q = q.or(assignedOr(assigned === "me" ? me.id : assigned, terr));
  // Added by: ?owner=me, or a colleague's id.
  if (sp.owner === "me") q = q.eq("owner_id", me.id).is("custom->seat_pending", null);
  else if (sp.owner && /^[0-9a-f-]{36}$/.test(sp.owner)) q = q.eq("owner_id", sp.owner);
  // Accounts held for a rep who hasn't joined yet (link from the Team page).
  if (sp.seat) q = q.eq("custom->>sales_manager", sp.seat).not("custom->seat_pending", "is", null);
  if (sp.q) {
    const term = sp.q.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[%,()]/g, " ").trim();
    if (term) q = q.or(`name_key.ilike.%${term}%,customer_code.ilike.%${term}%,city.ilike.%${term}%`); // a town too, to plan a day there
  }
  if (sp.channel) q = q.eq("channel", sp.channel);
  if (sp.type) q = q.eq("account_type", sp.type);
  if (sp.tier && /^[abc]$/.test(sp.tier)) q = q.eq("tier", sp.tier);
  // Menu filter: "has carbonara, amatriciana" and "not guanciale" finds places likely to adopt guanciale.
  const has = menuTerms(sp.has), not = menuTerms(sp.not);
  if (has.length) q = q.contains("custom", { menu: has });
  for (const t of not) q = q.not("custom", "cs", JSON.stringify({ menu: [t] }));
  const minLoc = Math.floor(Number(sp.minloc) || 0), minPrice = Math.floor(Number(sp.minprice) || 0);
  if (minLoc > 0) q = q.gte("custom->locations", minLoc);
  if (minPrice > 0) q = q.gte("custom->dish_price", minPrice);
  const filtered = has.length > 0 || not.length > 0 || minLoc > 0 || minPrice > 0 || !!sp.tier;

  const [{ data, count, error }, { data: seats }] = await Promise.all([q, supabase.from("sales_seats").select("key, display_name")]);
  if (error) throw new Error(error.message);
  const seatName = new Map((seats ?? []).map((x) => [x.key as string, x.display_name as string]));

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows = ((data ?? []) as any[]).map((c) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const people = (c.contacts ?? []).filter((p: any) => !p.deleted_at);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const open = (c.deals ?? []).filter((d: any) => !d.deleted_at && !["won", "lost"].includes(d.stage));
    const last = [...people.map((p: { last_contacted_at: string | null }) => p.last_contacted_at), c.activities?.[0]?.occurred_at].filter(Boolean).sort().pop() ?? null;
    return {
      ...c,
      people: people.length,
      clients: people.filter((p: { status: string }) => p.status === "client").length,
      openValue: open.reduce((a: number, d: { value: number | null }) => a + Number(d.value ?? 0), 0),
      openDeals: open.length,
      last,
      ago: daysAgo(last),
      assignedTo: assignedTo(c, terr),
    };
  });
  if (sp.sort === "quiet") rows.sort((a, b) => (b.ago ?? 9999) - (a.ago ?? 9999));
  else if (sp.sort === "pipeline") rows.sort((a, b) => b.openValue - a.openValue);
  else if (sp.sort === "people") rows.sort((a, b) => b.people - a.people);
  else if (sp.sort === "locations") rows.sort((a, b) => num(b.custom?.locations) - num(a.custom?.locations) || num(b.custom?.dish_price) - num(a.custom?.dish_price));
  else if (sp.sort === "price") rows.sort((a, b) => num(b.custom?.dish_price) - num(a.custom?.dish_price));
  // Focus: A first, then the highest score; never-contacted before recently contacted.
  else if (sp.sort === "focus") rows.sort((a, b) => (TIER_ORDER[a.tier] ?? 4) - (TIER_ORDER[b.tier] ?? 4) || num(b.custom?.focus_score) - num(a.custom?.focus_score) || (b.ago ?? 9999) - (a.ago ?? 9999));
  return { rows, count, mine, assigned, seatName, filtered, has, terr };
}
