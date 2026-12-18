"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { isManager, requireProfile } from "@/lib/session";
import { parseMoney, type Product, type ProductInput } from "@/lib/catalog";
import { FORMATS } from "@/lib/catalog-format";
import type { Profile } from "@/lib/session";
import { mergeClientHits, type ClientHit } from "@/lib/price-list-client";
import { PROMO_FIELDS } from "@/lib/promo";

/** Only admins change the catalog: a wrong price reaches every rep at once. */
const isAdmin = (p: Profile) => p.role === "admin";
const ADMIN_ONLY = "Only admins can change the catalog.";
const PRICE_FIELDS = ["price", "dist_delivered", "retail_fob", "retail_delivered", "retail_price"] as const;
/** Database without the format column yet (crm-import SQL not run). */
const noFormatColumn = (e: { message?: string; code?: string } | null) => !!e && /format/.test(e.message ?? "") && (e.code === "PGRST204" || e.code === "42703");

const str = (v: FormDataEntryValue | null) => {
  const s = v == null ? "" : String(v).trim();
  return s ? s : null;
};

function fields(form: FormData): ProductInput {
  return {
    sku: str(form.get("sku")),
    name: str(form.get("name")) ?? "",
    category: str(form.get("category")),
    description: str(form.get("description")),
    pack_size: str(form.get("pack_size")),
    unit: str(form.get("unit")),
    price: parseMoney(form.get("price")),
    dist_delivered: parseMoney(form.get("dist_delivered")),
    retail_fob: parseMoney(form.get("retail_fob")),
    retail_delivered: parseMoney(form.get("retail_delivered")),
    retail_price: parseMoney(form.get("retail_price")),
    unit_cost: parseMoney(form.get("unit_cost")),
    stock: String(form.get("stock") ?? "").trim() === "" ? null : Math.max(0, Math.round(Number(form.get("stock"))) || 0),
    sold_out_message: str(form.get("sold_out_message"))?.slice(0, 300) ?? null,
    shelf_life: str(form.get("shelf_life")),
    upc: str(form.get("upc")),
    notes: str(form.get("notes")),
    brand: str(form.get("brand")),
    format: FORMATS.includes(String(form.get("format")) as never) ? String(form.get("format")) : null,
    // A new photo, uploaded by the browser to the sales-files bucket (products/...). Left out = keep the current one.
    image_path: /^products\/[\w.-]+$/.test(String(form.get("image_path") ?? "")) ? String(form.get("image_path")) : undefined,
  };
}

export async function saveProduct(id: string | null, form: FormData): Promise<{ error?: string; confirmPrices?: boolean }> {
  const me = await requireProfile();
  if (!isAdmin(me)) return { error: ADMIN_ONLY };
  const p = fields(form);
  if (!p.name) return { error: "Falta el nombre del producto." };
  const supabase = await createClient();
  // A price change needs a second, explicit yes.
  if (id && form.get("confirm_prices") !== "yes") {
    const { data: before } = await supabase.from("products").select(PRICE_FIELDS.join(", ")).eq("id", id).single();
    const old = (before ?? {}) as unknown as Record<string, unknown>;
    const changed = PRICE_FIELDS.some((f) => (old[f] == null ? null : Number(old[f])) !== (p[f] ?? null));
    if (changed) return { confirmPrices: true, error: "Confirma el cambio de precio." };
  }
  // Promotion (admin only, like every catalog change): a price per price list and the dates it runs.
  const promo: Record<string, number | string | null> = {};
  if (form.has("promo_price")) {
    for (const f of PROMO_FIELDS) promo[f] = parseMoney(form.get(f));
    const d = (k: string) => { const v = str(form.get(k)); return v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null; };
    promo.promo_start = d("promo_start"); promo.promo_end = d("promo_end");
    if (promo.promo_start && promo.promo_end && promo.promo_end < promo.promo_start) return { error: "La promoción termina antes de empezar." };
    if (PROMO_FIELDS.some((f) => promo[f] != null) && !promo.promo_end) return { error: "Ponle fecha de fin a la promoción." };
  }
  const write = (row: Partial<ProductInput>) => (id ? supabase.from("products").update(row).eq("id", id) : supabase.from("products").insert(row));
  let { error } = await write({ ...p, ...promo } as Partial<ProductInput>);
  if (error && /promo_/.test(error.message ?? "")) {
    if (Object.values(promo).some((v) => v != null)) return { error: "Las promociones necesitan una actualización de la base de datos." };
    ({ error } = await write(p));
  }
  if (noFormatColumn(error)) {
    const rest: Partial<ProductInput> = { ...p };
    delete rest.format;
    ({ error } = await write(rest));
  }
  if (error) return { error: error.code === "23505" ? "Another product already has this SKU." : error.message };
  revalidatePath("/catalog");
  return {};
}

export async function archiveProduct(id: string, active: boolean) {
  const me = await requireProfile();
  if (!isAdmin(me)) return;
  const supabase = await createClient();
  await supabase.from("products").update({ active }).eq("id", id);
  revalidatePath("/catalog");
}

/** Price list upload: update products with the same SKU (or name), add the rest. */
export async function importProducts(rows: ProductInput[]): Promise<{ created: number; updated: number; error?: string }> {
  const me = await requireProfile();
  if (!isAdmin(me)) return { created: 0, updated: 0, error: ADMIN_ONLY };
  const supabase = await createClient();
  const { data: existing } = await supabase.from("products").select("id, sku, name");
  const bySku = new Map((existing ?? []).filter((e) => e.sku).map((e) => [String(e.sku).toLowerCase(), e.id as string]));
  const byName = new Map((existing ?? []).map((e) => [String(e.name).toLowerCase(), e.id as string]));
  let created = 0, updated = 0;
  const inserts: ProductInput[] = [];
  for (const r of rows.slice(0, 5000)) {
    if (!r.name) continue;
    // Only overwrite fields the file actually has.
    const patch = Object.fromEntries(Object.entries(r).filter(([, v]) => v !== null && v !== ""));
    const id = (r.sku && bySku.get(r.sku.toLowerCase())) || byName.get(r.name.toLowerCase());
    if (id) {
      const { error } = await supabase.from("products").update({ ...patch, active: true }).eq("id", id);
      if (!error) updated++;
    } else inserts.push(r);
  }
  for (let i = 0; i < inserts.length; i += 500) {
    const { error, count } = await supabase.from("products").insert(inserts.slice(i, i + 500), { count: "exact" });
    if (error) return { created, updated, error: error.message };
    created += count ?? 0;
  }
  revalidatePath("/catalog");
  return { created, updated };
}

export async function registerFile(name: string, kind: string, path: string, size: number, mime: string): Promise<{ error?: string }> {
  const me = await requireProfile();
  if (!isManager(me)) return { error: "Solo un administrador puede agregar archivos." };
  const supabase = await createClient();
  const { error } = await supabase.from("sales_files").insert({ name, kind, path, size_bytes: size, mime });
  if (error) return { error: error.message };
  revalidatePath("/catalog");
  return {};
}

export async function deleteFile(id: string) {
  const me = await requireProfile();
  if (!isManager(me)) return;
  const supabase = await createClient();
  const { data } = await supabase.from("sales_files").select("path").eq("id", id).single();
  if (data?.path && !data.path.startsWith("/")) await supabase.storage.from("sales-files").remove([data.path]);
  await supabase.from("sales_files").delete().eq("id", id);
  revalidatePath("/catalog");
}

/** Active products for the sample request picker: code, name, group and pack. */
export async function sampleProducts() {
  await requireProfile();
  const supabase = await createClient();
  const { data } = await supabase.from("products").select("sku, name, category, pack_size").eq("active", true).order("category").order("name").limit(1000);
  return (data ?? []).map((p) => ({ sku: (p.sku as string | null) ?? "", name: p.name as string, category: (p.category as string | null) ?? "", pack: (p.pack_size as string | null) ?? "" }));
}

/**
 * Products a rep can put on a price list from the email composer: everything except items that are
 * no longer sold. Photos get 12-hour links so the PDF built in the browser can show them.
 */
export async function quoteProducts(): Promise<{ products: Product[]; rep: { name: string; email: string } }> {
  const me = await requireProfile();
  const supabase = await createClient();
  const { data } = await supabase.from("products").select("*").order("category", { nullsFirst: false }).order("name").limit(2000);
  const rows = ((data ?? []) as Product[]).filter((p) => p.active !== false && p.status !== "not_active");
  const shipped = (p: string) => p.startsWith("/");
  const paths = rows.map((p) => p.image_path).filter((p): p is string => !!p && !shipped(p));
  const { data: signed } = paths.length ? await supabase.storage.from("sales-files").createSignedUrls(paths, 60 * 60 * 12) : { data: [] };
  const urlFor = new Map((signed ?? []).map((s) => [s.path, s.signedUrl]));
  return {
    products: rows.map((p) => ({ ...p, image_url: p.image_path ? (shipped(p.image_path) ? p.image_path : urlFor.get(p.image_path) ?? null) : null })),
    rep: { name: me.full_name ?? "", email: me.email ?? "" },
  };
}

/** "Prepared for" suggestions on a price list: people (with their company and email) and accounts. Reps see everyone. */
export async function searchPriceListClients(q: string): Promise<ClientHit[]> {
  await requireProfile();
  const term = q.trim().replace(/[%,()]/g, " ").trim();
  if (term.length < 2) return [];
  const supabase = await createClient();
  const [people, accounts] = await Promise.all([
    supabase.from("contacts").select("id, full_name, company_name, email").is("deleted_at", null).ilike("search_text", `%${term.toLowerCase()}%`).limit(8),
    supabase.from("companies").select("id, name, city, province").is("deleted_at", null).ilike("name", `%${term}%`).limit(5),
  ]);
  type P = { id: string; full_name: string | null; company_name: string | null; email: string | null };
  type C = { id: string; name: string | null; city: string | null; province: string | null };
  const ppl: ClientHit[] = ((people.data ?? []) as P[]).filter((c) => c.full_name?.trim()).map((c) => ({ kind: "contact", id: c.id, name: c.full_name!.trim(), company: c.company_name, email: c.email, place: null }));
  const cos: ClientHit[] = ((accounts.data ?? []) as C[]).filter((c) => c.name?.trim()).map((c) => ({ kind: "company", id: c.id, name: c.name!.trim(), company: null, email: null, place: [c.city, c.province].filter(Boolean).join(", ") || null }));
  return mergeClientHits(ppl, cos, term);
}
