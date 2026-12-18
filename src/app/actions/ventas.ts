"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/session";
import type { SaleRow } from "@/lib/sales-import";

export type ImportResult = { ok?: boolean; error?: string; rows?: number; saved?: number; duplicates?: number; updated?: number; new_contacts?: number; matched?: number; skipped?: number; errors?: { row: number; error: string }[] };

/** Save the sales read from an uploaded file (already parsed in the browser). */
export async function importSalesFile(fileName: string, sales: SaleRow[]): Promise<ImportResult> {
  const me = await requireProfile();
  if (me.role === "viewer") return { error: "Solo lectura." };
  if (!sales.length) return { error: "No se encontraron ventas en el archivo." };
  const supabase = await createClient();
  const sum: ImportResult = { ok: true, rows: 0, saved: 0, duplicates: 0, updated: 0, new_contacts: 0, matched: 0, skipped: 0, errors: [] };
  for (let i = 0; i < sales.length; i += 400) {
    const { data, error } = await supabase.rpc("import_sales", { p_file: fileName.slice(0, 300), p_rows: sales.slice(i, i + 400) });
    if (error) return { error: error.message };
    for (const k of ["rows", "saved", "duplicates", "updated", "new_contacts", "matched", "skipped"] as const) sum[k] = (sum[k] ?? 0) + Number(data?.[k] ?? 0);
    sum.errors = [...(sum.errors ?? []), ...((data?.errors ?? []) as { row: number; error: string }[]).map((e) => ({ ...e, row: e.row + i }))];
  }
  revalidatePath("/ventas");
  revalidatePath("/loyalty");
  revalidatePath("/utilidad");
  return sum;
}

/** Admins: a new key for a PC folder or the web store. Shown once. */
export async function newSyncKey(label: string): Promise<{ key?: string; error?: string }> {
  const me = await requireProfile();
  if (me.role !== "admin") return { error: "Solo administradores." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_sync_key", { p_label: label.slice(0, 80) });
  if (error) return { error: error.message };
  return { key: data as string };
}
