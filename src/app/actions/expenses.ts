"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { isManager, requireProfile } from "@/lib/session";

const KINDS = ["purchase", "shipping", "ads", "event", "services", "other"];

/** Log an expense (stock purchase, shipping, ads...) from Utilidad. */
export async function addExpense(form: FormData): Promise<{ error?: string }> {
  const me = await requireProfile();
  if (!isManager(me)) return { error: "Solo administradores." };
  const description = String(form.get("description") ?? "").trim().slice(0, 300);
  const amount = Number(String(form.get("amount") ?? "").replace(/[^\d.,]/g, "").replace(",", "."));
  if (!description || !Number.isFinite(amount) || amount <= 0) return { error: "Escribe qué se pagó y cuánto." };
  const kind = String(form.get("kind") ?? "other");
  const supabase = await createClient();
  const { error } = await supabase.from("expenses").insert({
    description, amount, kind: KINDS.includes(kind) ? kind : "other",
    spent_on: String(form.get("spent_on") || "") || undefined,
  });
  if (error) return { error: error.message };
  revalidatePath("/utilidad");
  return {};
}

export async function deleteExpense(id: string): Promise<{ error?: string }> {
  const me = await requireProfile();
  if (!isManager(me)) return { error: "Solo administradores." };
  const supabase = await createClient();
  const { error } = await supabase.from("expenses").delete().eq("id", id);
  if (error) return { error: error.message };
  revalidatePath("/utilidad");
  return {};
}
