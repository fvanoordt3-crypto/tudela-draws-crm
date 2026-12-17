import { createClient } from "@supabase/supabase-js";
import { readSheetBuffer } from "@/lib/read-sheet.server";
import { saleFromStoreOrder, salesFromSheet, type SaleRow } from "@/lib/sales-import";

/**
 * Sales arriving by themselves (sync key from Ventas > Conectar una carpeta):
 *   POST /api/sales-import?key=...&file=Ventas%20diciembre.xlsx   body = the Excel / CSV file (scripts/folder-sync)
 *   POST /api/sales-import?key=...                                body = Shopify / WooCommerce "order created" JSON (webhook)
 *   POST /api/sales-import?key=...                                body = {"file": "...", "rows": [SaleRow, ...]}
 * The key is checked inside the database (import_sales_key); a wrong key saves nothing.
 */
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

export async function GET() {
  return json({ ok: true, hint: "POST sales files or store orders here. See Ventas > Conectar una carpeta in the CRM." });
}

export async function POST(req: Request) {
  const url = new URL(req.url);
  const key = url.searchParams.get("key") || req.headers.get("x-sync-key") || "";
  if (!key) return json({ ok: false, error: "missing key" }, 401);
  const type = req.headers.get("content-type") ?? "";
  const buf = await req.arrayBuffer();
  if (buf.byteLength > 8_000_000) return json({ ok: false, error: "file too large (max 8 MB)" }, 413);

  let file = url.searchParams.get("file") || "";
  let sales: SaleRow[] = [];
  let source = "folder";
  if (type.includes("json")) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let body: any;
    try { body = JSON.parse(new TextDecoder().decode(buf)); } catch { return json({ ok: false, error: "unreadable body" }, 400); }
    if (Array.isArray(body?.rows)) { sales = body.rows; file = file || String(body.file ?? "api"); }
    else {
      const s = saleFromStoreOrder(body);
      if (!s) return json({ ok: true, saved: 0, skipped: "not an order" });
      sales = [s]; source = "webhook"; file = file || `Tienda web ${s.ref ?? ""}`.trim();
    }
  } else {
    if (!file) return json({ ok: false, error: "add ?file=<name.xlsx|name.csv>" }, 400);
    try {
      const sheet = await readSheetBuffer(buf, file);
      const r = salesFromSheet(sheet.headers, sheet.rows, file);
      if (r.missing.includes("items") && r.missing.includes("total")) return json({ ok: false, error: "no product or total column found", headers: sheet.headers }, 422);
      sales = r.sales;
    } catch {
      return json({ ok: false, error: "could not read the file" }, 400);
    }
  }

  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  const total = { saved: 0, duplicates: 0, new_contacts: 0, matched: 0, skipped: 0 };
  for (let i = 0; i < sales.length; i += 300) {
    const { data, error } = await supabase.rpc("import_sales_key", { p_key: key, p_source: source, p_file: file, p_rows: sales.slice(i, i + 300) });
    if (error) return json({ ok: false, error: "not saved" }, 500);
    if (!data?.ok) return json({ ok: false, error: data?.error ?? "not saved" }, data?.error === "bad key" ? 401 : 422);
    for (const k of Object.keys(total) as (keyof typeof total)[]) total[k] += Number(data[k] ?? 0);
  }
  return json({ ok: true, file, sales: sales.length, ...total });
}
