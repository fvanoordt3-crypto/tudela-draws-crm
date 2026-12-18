"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/session";
import { COLLAB_STATUSES, LOST_STAGE, SERVICE_KINDS, SERVICE_STAGES } from "@/lib/services";

const str = (v: FormDataEntryValue | null, max = 4000) => { const s = String(v ?? "").trim(); return s ? s.slice(0, max) : null; };
const money = (v: FormDataEntryValue | null) => {
  const s = String(v ?? "").replace(/[^\d.,]/g, "").replace(",", ".");
  const n = s ? Number(s) : NaN;
  return Number.isFinite(n) ? n : null;
};
const date = (v: FormDataEntryValue | null) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v ?? "")) ? String(v) : null);
const STAGES = [...SERVICE_STAGES.map((s) => s.value), LOST_STAGE.value];

/** Create or update a service project (mural, collab, licensing...). */
export async function saveService(form: FormData) {
  const me = await requireProfile();
  if (me.role === "viewer") return { error: "Solo lectura." };
  const name = str(form.get("name"), 200);
  if (!name) return { error: "Ponle un nombre al proyecto." };
  const kind = String(form.get("kind") ?? "");
  const stage = String(form.get("stage") ?? "request");
  const row = {
    name,
    kind: SERVICE_KINDS.some((k) => k.value === kind) ? kind : "other",
    stage: STAGES.includes(stage) ? stage : "request",
    value: money(form.get("value")),
    deposit: money(form.get("deposit")),
    due_date: date(form.get("due_date")),
    location: str(form.get("location"), 200),
    company_id: str(form.get("company_id")),
    contact_id: str(form.get("contact_id")),
    notes: str(form.get("notes")),
  };
  const supabase = await createClient();
  const id = str(form.get("id"));
  const { error } = id
    ? await supabase.from("service_projects").update(row).eq("id", id)
    : await supabase.from("service_projects").insert(row);
  if (error) return { error: error.message };
  revalidatePath("/services");
  revalidatePath("/proyectos");
  return { ok: true };
}

export async function moveService(id: string, stage: string) {
  const me = await requireProfile();
  if (me.role === "viewer") return { error: "Solo lectura." };
  if (!STAGES.includes(stage)) return { error: "Etapa no válida." };
  const supabase = await createClient();
  const { error } = await supabase.from("service_projects").update({ stage, stage_changed_at: new Date().toISOString() }).eq("id", id);
  if (error) return { error: error.message };
  revalidatePath("/services");
  revalidatePath("/proyectos");
  return { ok: true };
}

export async function archiveService(id: string) {
  const me = await requireProfile();
  if (me.role === "viewer") return { error: "Solo lectura." };
  const supabase = await createClient();
  const { error } = await supabase.from("service_projects").update({ deleted_at: new Date().toISOString() }).eq("id", id);
  if (error) return { error: error.message };
  revalidatePath("/services");
  revalidatePath("/proyectos");
  return { ok: true };
}

/** Create or update a brand collaboration. */
export async function saveCollab(form: FormData) {
  const me = await requireProfile();
  if (me.role === "viewer") return { error: "Solo lectura." };
  const brand = str(form.get("brand"), 120);
  if (!brand) return { error: "Escribe la marca." };
  const status = String(form.get("status") ?? "prospect");
  const year = Number(form.get("year"));
  const ig = str(form.get("instagram"), 120);
  const row = {
    brand,
    status: COLLAB_STATUSES.some((s) => s.value === status) ? status : "prospect",
    collection: str(form.get("collection"), 200),
    year: Number.isInteger(year) && year >= 2000 && year <= 2100 ? year : null,
    products: str(form.get("products"), 500),
    instagram: ig ? `@${ig.replace(/^@/, "").replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").replace(/[/?].*$/, "")}` : null,
    link: str(form.get("link"), 500),
    company_id: str(form.get("company_id")),
    notes: str(form.get("notes")),
  };
  const supabase = await createClient();
  const id = str(form.get("id"));
  const { error } = id
    ? await supabase.from("collaborations").update(row).eq("id", id)
    : await supabase.from("collaborations").insert(row);
  if (error) return { error: error.code === "23505" ? "Esa colaboración ya está en la lista." : error.message };
  revalidatePath("/collabs");
  return { ok: true };
}

export async function archiveCollab(id: string) {
  const me = await requireProfile();
  if (me.role === "viewer") return { error: "Solo lectura." };
  const supabase = await createClient();
  const { error } = await supabase.from("collaborations").update({ deleted_at: new Date().toISOString() }).eq("id", id);
  if (error) return { error: error.message };
  revalidatePath("/collabs");
  return { ok: true };
}

/** Loyalty: after opening WhatsApp, log that the message was sent so the person leaves the list. */
export async function logLoyaltyMessage(contactId: string, kind: "reactivate" | "birthday" | "vip", text: string) {
  const me = await requireProfile();
  if (me.role === "viewer") return { error: "Solo lectura." };
  const subject = kind === "birthday" ? "WhatsApp de cumpleaños" : kind === "vip" ? "WhatsApp a cliente VIP" : "WhatsApp de reactivación";
  const supabase = await createClient();
  const { error } = await supabase.from("activities").insert({ type: "message", subject, body: text.slice(0, 4000), contact_id: contactId, owner_id: me.id });
  if (error) return { error: error.message };
  revalidatePath("/loyalty");
  return { ok: true };
}
