"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { canWrite, isManager, requireProfile } from "@/lib/session";
import { stateOwners } from "@/lib/territories";
import { localDate } from "@/lib/dates";
import { cleanWeights, findExisting, focusScore, focusTier, menuTerms, mergeProfile, ownerFor, type ExistingCompany, type FocusWeights, type MenuLead } from "@/lib/menu-leads";
import { daysAgo } from "@/lib/dates";

const MAX_LEADS = 3000;
const WEIGHTS_COOKIE = "focus_weights";

/** The focus-list weights a manager last used (price / menu / locations), kept in this browser. */
export async function getFocusWeights(): Promise<FocusWeights> {
  const raw = (await cookies()).get(WEIGHTS_COOKIE)?.value;
  try { return cleanWeights(raw ? JSON.parse(raw) : null); } catch { return cleanWeights(null); }
}

async function saveWeights(w: FocusWeights) {
  (await cookies()).set(WEIGHTS_COOKIE, JSON.stringify(w), { maxAge: 60 * 60 * 24 * 365, sameSite: "lax", path: "/" });
}

// The weights go on the account too, so a rep editing it later re-scores it the way the manager chose.
const withFocus = (custom: Record<string, unknown>, w: FocusWeights): Record<string, unknown> => ({ ...custom, focus_score: focusScore(custom, w), focus_weights: w });
const SOURCE = "Restaurant menu search";

export interface MenuImportResult {
  batchId?: string;
  created: number;
  updated: number;
  people: number;
  byOwner: { name: string; n: number }[];
  noState: number;
  tiers: { a: number; b: number; c: number };
  errors: { row: number; message: string }[];
  error?: string;
}

async function loadCompanies(supabase: Awaited<ReturnType<typeof createClient>>): Promise<ExistingCompany[]> {
  const out: ExistingCompany[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from("companies").select("id, name, province, city, domain, custom").is("deleted_at", null).range(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...((data ?? []) as ExistingCompany[]));
    if (!data || data.length < 1000) break;
  }
  return out;
}

/** How many leads in the file are already in the CRM, before anything is written. */
export interface KnownLead { name: string; city: string; owner: string; ago: number | null }

export async function previewMenuLeads(leads: MenuLead[]): Promise<{ known: number; knownList: KnownLead[]; owners: { name: string; n: number }[]; noState: number } | { error: string }> {
  const me = await requireProfile();
  if (!isManager(me)) return { error: "Solo un administrador puede importar esta lista." };
  const supabase = await createClient();
  const [existing, { data: people }] = await Promise.all([
    loadCompanies(supabase),
    supabase.from("profiles").select("id, full_name, territory").eq("active", true).not("territory", "is", null),
  ]);
  const owners = stateOwners(people ?? []);
  const names = new Map((people ?? []).map((p) => [p.id, p.full_name as string]));
  const count = new Map<string, number>();
  let known = 0, noState = 0;
  const knownIds: string[] = [];
  for (const l of leads.slice(0, MAX_LEADS)) {
    const hit = findExisting(l, existing);
    if (hit) { known++; knownIds.push(hit.id); continue; }
    if (!l.state || !owners.get(l.state)) noState++;
    const n = names.get(ownerFor(l, owners, me.id)) ?? me.full_name;
    count.set(n, (count.get(n) ?? 0) + 1);
  }
  // Who already works these restaurants, and when we last spoke to them: so nobody calls an account a colleague is on.
  const knownList: KnownLead[] = [];
  if (knownIds.length) {
    const { data } = await supabase.from("companies").select("name, city, profiles!companies_owner_id_fkey(full_name), contacts(last_contacted_at), activities(occurred_at)")
      .in("id", knownIds.slice(0, 200)).order("occurred_at", { referencedTable: "activities", ascending: false }).limit(1, { referencedTable: "activities" });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const c of (data ?? []) as any[]) {
      const last = [...(c.contacts ?? []).map((p: { last_contacted_at: string | null }) => p.last_contacted_at), c.activities?.[0]?.occurred_at].filter(Boolean).sort().pop() ?? null;
      knownList.push({ name: c.name, city: c.city ?? "", owner: c.profiles?.full_name ?? "", ago: daysAgo(last) });
    }
    knownList.sort((a, b) => (a.ago ?? 99999) - (b.ago ?? 99999));
  }
  return { known, knownList, noState, owners: [...count].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n) };
}

/**
 * Adds the restaurants as prospect accounts, each given to the rep who has its state.
 * A restaurant already in the CRM keeps its owner; only its menu facts are added.
 * When the file has an email or phone, a "Front desk" contact is added so reps can call or email.
 */
export async function importMenuLeads(fileName: string, leads: MenuLead[], rawWeights?: unknown): Promise<MenuImportResult> {
  const me = await requireProfile();
  const w = rawWeights ? cleanWeights(rawWeights) : await getFocusWeights();
  const res: MenuImportResult = { created: 0, updated: 0, people: 0, byOwner: [], noState: 0, tiers: { a: 0, b: 0, c: 0 }, errors: [] };
  if (!canWrite(me) || !isManager(me)) return { ...res, error: "Solo un administrador puede importar esta lista." };
  const supabase = await createClient();
  const today = localDate();
  const [existing, { data: people }] = await Promise.all([
    loadCompanies(supabase),
    supabase.from("profiles").select("id, full_name, territory").eq("active", true).not("territory", "is", null),
  ]);
  const owners = stateOwners(people ?? []);
  const names = new Map((people ?? []).map((p) => [p.id, p.full_name as string]));
  const tag = fileName.replace(/\.[a-z]+$/i, "").slice(0, 60);

  const { data: batch, error: bErr } = await supabase.from("import_batches")
    .insert({ owner_id: me.id, file_name: fileName, stats: { kind: "menu" } }).select("id").single();
  if (bErr || !batch) return { ...res, error: bErr?.message ?? "batch" };

  const createdCompanies: string[] = [];
  const createdContacts: string[] = [];
  const previous: Record<string, unknown> = {};
  const perOwner = new Map<string, number>();

  for (const l of leads.slice(0, MAX_LEADS)) {
    const row = l.rows[0] ?? 0;
    try {
      const hit = findExisting(l, existing);
      if (hit) {
        if (!(hit.id in previous)) previous[hit.id] = hit.custom ?? {};
        const custom = withFocus(mergeProfile(hit.custom, l, SOURCE, today), w);
        const { error } = await supabase.from("companies").update({ custom, tier: focusTier(custom, w) }).eq("id", hit.id);
        if (error) throw new Error(error.message);
        hit.custom = custom;
        res.updated++;
        continue;
      }
      const ownerId = ownerFor(l, owners, me.id);
      if (!l.state || !owners.get(l.state)) res.noState++;
      const custom = withFocus({ ...mergeProfile(null, l, SOURCE, today), lead: true, import_batch: batch.id, import_tag: tag }, w);
      const tier = focusTier(custom, w);
      res.tiers[tier]++;
      const { data: co, error } = await supabase.from("companies").insert({
        name: l.name, address: l.address || null, city: l.city || null, province: l.state, country: "PE",
        website: l.website || null, domain: l.domain || null, channel: "food_service", account_type: "prospect", owner_id: ownerId, custom, tier,
      }).select("id").single();
      if (error || !co) throw new Error(error?.message ?? "insert");
      createdCompanies.push(co.id);
      existing.push({ id: co.id, name: l.name, province: l.state, city: l.city || null, domain: l.domain || null, custom });
      res.created++;
      const n = names.get(ownerId) ?? me.full_name;
      perOwner.set(n, (perOwner.get(n) ?? 0) + 1);

      if (l.email || l.phone) {
        const { data: ct, error: cErr } = await supabase.from("contacts").insert({
          first_name: "Front desk", last_name: "", email: l.email || null, phone: l.phone || null,
          company_id: co.id, company_name: l.name, owner_id: ownerId, channel: "food_service", city: l.city || null, province: l.state,
          language: "en", status: "prospect", tags: ["menu-tool"], lead_source: "menu_tool",
          source_detail: `Import: ${fileName}, row ${row}`, import_batch_id: batch.id,
        }).select("id").single();
        if (cErr) res.errors.push({ row, message: cErr.message });
        else if (ct) { createdContacts.push(ct.id); res.people++; }
      }
    } catch (e) {
      res.errors.push({ row, message: e instanceof Error ? e.message : String(e) });
    }
  }

  if (rawWeights) await saveWeights(w);
  res.byOwner = [...perOwner].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n);
  await supabase.from("import_batches").update({
    created_contact_ids: createdContacts,
    stats: { kind: "menu", created: res.created, updated: res.updated, people: res.people, company_ids: createdCompanies, company_prev: previous },
  }).eq("id", batch.id);
  revalidatePath("/companies");
  revalidatePath("/import");
  return { ...res, batchId: batch.id };
}

/** The restaurant facts on an account page: what's on their menu, chain size, dish price, who supplies them. */
export async function saveRestaurantProfile(id: string, form: FormData): Promise<{ ok?: boolean; error?: string }> {
  const me = await requireProfile();
  if (!canWrite(me)) return { error: "read only" };
  const supabase = await createClient();
  const { data: co } = await supabase.from("companies").select("custom").eq("id", id).maybeSingle();
  if (!co) return { error: "not found" };
  const custom = { ...((co.custom ?? {}) as Record<string, unknown>) };
  const num = (k: string, max: number) => {
    const n = Number(String(form.get(k) ?? "").replace(/[^\d.]/g, ""));
    if (Number.isFinite(n) && n > 0 && n <= max) custom[k] = Math.round(n); else delete custom[k];
  };
  custom.menu = menuTerms(form.get("menu"));
  if (!(custom.menu as string[]).length) delete custom.menu;
  num("locations", 10000);
  num("dish_price", 999);
  const buys = String(form.get("wholesaler_id") ?? "");
  const wholesaler_id = /^[0-9a-f-]{36}$/.test(buys) && buys !== id ? buys : null;
  // Keep the focus tier in step with what the rep just typed (only for accounts with menu facts).
  const hasFacts = Array.isArray(custom.menu) || typeof custom.dish_price === "number" || typeof custom.locations === "number";
  const w = custom.focus_weights ? cleanWeights(custom.focus_weights) : await getFocusWeights();
  const patch: Record<string, unknown> = { custom: hasFacts ? withFocus(custom, w) : custom, wholesaler_id };
  // A tier picked by hand (keep-in-touch rhythm) wins over the menu score.
  if (hasFacts && !custom.tier_by_hand) patch.tier = focusTier(custom, w);
  const { error } = await supabase.from("companies").update(patch).eq("id", id);
  if (error) return { error: error.message.includes("row-level") ? "Only the account owner or a manager can change this." : error.message };
  revalidatePath(`/companies/${id}`);
  revalidatePath("/companies");
  return { ok: true };
}

/**
 * Re-scores every restaurant with menu data using the weights a manager chose, and sets its focus tier (A/B/C).
 * Accounts without menu data keep whatever tier they have.
 */
export async function recalcFocus(raw: unknown): Promise<{ a: number; b: number; c: number; changed: number; error?: string }> {
  const me = await requireProfile();
  const out = { a: 0, b: 0, c: 0, changed: 0 };
  if (!isManager(me)) return { ...out, error: "Solo un administrador puede cambiar la lista de foco." };
  const w = cleanWeights(raw);
  await saveWeights(w);
  const supabase = await createClient();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from("companies").select("id, tier, custom").is("deleted_at", null).not("custom->menu", "is", null).range(from, from + 999);
    if (error) return { ...out, error: error.message };
    for (const c of data ?? []) {
      const custom = (c.custom ?? {}) as Record<string, unknown>;
      const score = focusScore(custom, w), tier = focusTier(custom, w);
      out[tier]++;
      const same = JSON.stringify(custom.focus_weights) === JSON.stringify(w);
      if ((tier !== c.tier && !custom.tier_by_hand) || score !== custom.focus_score || !same) {
        await supabase.from("companies").update({ ...(custom.tier_by_hand ? {} : { tier }), custom: withFocus(custom, w) }).eq("id", c.id);
        out.changed++;
      }
    }
    if (!data || data.length < 1000) break;
  }
  revalidatePath("/companies");
  return out;
}
