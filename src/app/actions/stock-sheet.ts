"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/session";

/** Save (or clear) the link of the inventory Google Sheet that Catálogo reads the stock from. */
export async function saveStockSheet(link: string) {
  const me = await requireProfile();
  if (me.role !== "admin") return { error: "Solo un administrador puede conectar la hoja." };
  const url = link.trim();
  if (url && !/^https:\/\/docs\.google\.com\/spreadsheets\/d\/[\w-]+/.test(url)) return { error: "Pega el enlace de una hoja de Google Sheets." };
  const supabase = await createClient();
  const { error } = await supabase.from("app_settings").upsert({ key: "stock_sheet_url", value: url || null, updated_by: me.id, updated_at: new Date().toISOString() });
  if (error) return { error: error.message };
  revalidatePath("/catalog");
  return { ok: true };
}
