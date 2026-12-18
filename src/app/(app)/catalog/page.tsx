import { createClient } from "@/lib/supabase/server";
import { getT, isManager, requireProfile } from "@/lib/session";
import type { Product } from "@/lib/catalog";
import { CatalogView, type PriceCustomer, type SalesFile } from "./catalog-view";
import { csvUrl, matchStock, parseCsv, readStock } from "@/lib/stock-sheet";
import type { SheetStatus } from "./stock-sheet";

export const dynamic = "force-dynamic";

export default async function CatalogPage({ searchParams }: { searchParams: Promise<{ q?: string; for?: string }> }) {
  const { q, for: forId } = await searchParams;
  const me = await requireProfile();
  const { lang } = await getT();
  const supabase = await createClient();
  const [{ data: products }, { data: files }, { data: customers }] = await Promise.all([
    // "*" so the page keeps working before and after the format column is added (crm-import SQL).
    supabase.from("products").select("*").order("category", { nullsFirst: false }).order("name"),
    supabase.from("sales_files").select("id, name, kind, path, size_bytes, mime, created_at").order("created_at", { ascending: false }),
    // Customers with a price list type, mine first, for "show prices for…".
    supabase.from("companies").select("id, name, price_list, owner_id").is("deleted_at", null).not("price_list", "is", null).order("name").limit(1000),
  ]);
  // Live stock from their inventory Google Sheet (cached 5 minutes): the sheet wins over the CRM's number.
  const { data: sheetSetting } = await supabase.from("app_settings").select("value").eq("key", "stock_sheet_url").maybeSingle();
  const sheet: SheetStatus = { url: (sheetSetting?.value as string) || null, matched: 0, unknown: [], error: null, at: null };
  if (sheet.url && products) {
    try {
      const res = await fetch(csvUrl(sheet.url), { next: { revalidate: 300 } });
      if (!res.ok) throw new Error(res.status === 404 || res.status === 401 ? "la hoja no está compartida con 'cualquiera con el enlace'" : `error ${res.status}`);
      const text = await res.text();
      if (/^\s*<!doctype html/i.test(text)) throw new Error("la hoja no está compartida con 'cualquiera con el enlace'");
      const { found, unknown } = matchStock(products as { id: string; sku: string | null; name: string }[], readStock(parseCsv(text)));
      if (!found.size) throw new Error("no encontré columnas de código/nombre y stock");
      sheet.matched = found.size;
      sheet.unknown = unknown;
      sheet.at = new Date().toLocaleTimeString("es-PE", { hour: "2-digit", minute: "2-digit", timeZone: "America/Lima" });
      for (const p of products) {
        const units = found.get(p.id as string);
        if (units != null && units !== p.stock) {
          p.stock = units;
          if (me.role === "admin" || me.role === "manager") await supabase.from("products").update({ stock: units }).eq("id", p.id);
        }
      }
    } catch (e) {
      sheet.error = e instanceof Error ? e.message : "no se pudo leer";
    }
  }
  const accounts: PriceCustomer[] = (customers ?? [])
    .map((c) => ({ id: c.id as string, name: c.name as string, price_list: c.price_list as string, mine: c.owner_id === me.id }))
    .sort((a, b) => Number(b.mine) - Number(a.mine) || a.name.localeCompare(b.name));
  // Links valid for 12 hours, so a rep can keep the page open all day on the road.
  // Paths starting with "/" are files shipped with the app (catalog PDFs, product photos); the rest live in private storage.
  const shipped = (p: string) => p.startsWith("/") || p.startsWith("https://"); // "https://" = a link (e.g. the catalog on Google Drive)
  const paths = (files ?? []).map((f) => f.path).filter((p) => !shipped(p));
  // Product photos live in the same private bucket.
  const photoPaths = ((products ?? []).map((p) => p.image_path).filter(Boolean) as string[]).filter((p) => !shipped(p));
  const bucket = supabase.storage.from("sales-files");
  const none = Promise.resolve({ data: [] as { path: string | null; signedUrl: string }[] });
  // The three sets of links are asked for together (one wait instead of three).
  const [{ data: signed }, { data: signedDl }, { data: photoSigned }] = await Promise.all([
    paths.length ? bucket.createSignedUrls(paths, 60 * 60 * 12) : none,
    // Same files, but the link saves the file instead of opening it.
    paths.length ? bucket.createSignedUrls(paths, 60 * 60 * 12, { download: true }) : none,
    photoPaths.length ? bucket.createSignedUrls(photoPaths, 60 * 60 * 12) : none,
  ]);
  const urlFor = new Map((signed ?? []).map((s) => [s.path, s.signedUrl]));
  const downloadFor = new Map((signedDl ?? []).map((s) => [s.path, s.signedUrl]));
  const photoFor = new Map((photoSigned ?? []).map((s) => [s.path, s.signedUrl]));
  const withPhotos = (products ?? []).map((p) => ({ ...p, image_url: p.image_path ? (shipped(p.image_path) ? p.image_path : photoFor.get(p.image_path) ?? null) : null }));
  const withUrls: SalesFile[] = (files ?? []).map((f) => ({ ...f, url: shipped(f.path) ? f.path : urlFor.get(f.path) ?? null, downloadUrl: shipped(f.path) ? f.path : downloadFor.get(f.path) ?? null }));
  return <CatalogView products={withPhotos as Product[]} files={withUrls} manager={isManager(me)} admin={me.role === "admin"} rep={{ name: me.full_name, email: me.email }} lang={lang} initialQuery={(q ?? "").slice(0, 80)} customers={accounts} initialCustomer={accounts.some((a) => a.id === forId) ? forId! : ""} sheet={sheet} />;
}
