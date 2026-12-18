"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/session";

/**
 * A sale made at a feria, with the buyer's details: the buyer becomes (or is matched to) a contact,
 * exactly like a row of the sales Excel, and the sale counts for the feria.
 */
export async function addFairSale(showId: string, form: FormData) {
  const me = await requireProfile();
  if (me.role === "viewer") return { error: "Solo lectura." };
  const text = (k: string, max = 200) => String(form.get(k) ?? "").trim().slice(0, max);
  const name = text("name");
  const items = text("items", 500);
  if (!name || !items) return { error: "Escribe quién compró y qué compró." };
  const total = Number(text("total").replace(",", ".").replace(/[^\d.]/g, "")) || null;
  const supabase = await createClient();
  const { data: show } = await supabase.from("trade_shows").select("name, starts_on").eq("id", showId).maybeSingle();
  if (!show) return { error: "No encontré la feria." };
  const row = {
    name, phone: text("phone"), email: text("email"), dni: text("dni"), instagram: text("instagram"),
    items, total, date: text("date") || new Date().toISOString().slice(0, 10), channel: "popup",
    payment: text("payment", 60), delivery: `En la feria ${show.name}`.slice(0, 300), status: "done",
  };
  const { data, error } = await supabase.rpc("import_sales", { p_file: `Feria: ${show.name}`, p_rows: [row] });
  if (error) return { error: error.message };
  const run = (data as { run_id?: string; skipped?: number } | null);
  if (run?.run_id) await supabase.from("purchases").update({ trade_show_id: showId }).eq("run_id", run.run_id);
  if (run?.skipped) return { error: "No se guardó: revisa los datos." };
  revalidatePath(`/shows/${showId}`);
  revalidatePath("/ventas");
  return { ok: true };
}
