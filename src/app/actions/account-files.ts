"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { canWrite, isManager, requireProfile, getTz } from "@/lib/session";
import { whenToIso } from "@/lib/when";
import { eventMarker } from "@/lib/calendar-import";
import { heldBody, inviteMarker } from "@/lib/invite-log";
import { appendRecording, joinNotes } from "@/lib/meeting-summary";
import { FILE_KINDS, MAX_ACCOUNT_FILE_BYTES, MAX_MEETING_NOTES, needsSetup, type AccountFile } from "@/lib/account-files";

const SETUP = "This needs a one-time database update by the admin (crm-import/19-account-files.sql). / Requiere una actualización única de la base de datos (paso 19).";
const name1 = (v: unknown) => (Array.isArray(v) ? v[0] : v) as { full_name?: string } | null;

const FILE_COLS = "id, name, kind, path, size_bytes, mime, activity_id, uploaded_by, created_at, profiles!account_files_uploaded_by_fkey(full_name)";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const toFile = (f: any): AccountFile => ({ id: f.id, name: f.name, kind: f.kind, path: f.path, size: f.size_bytes ?? null, mime: f.mime ?? null, activity_id: f.activity_id ?? null, uploaded_by: f.uploaded_by ?? null, uploader: name1(f.profiles)?.full_name ?? null, created_at: f.created_at });

export interface ActivityExtras {
  companyId: string | null;
  notes: string;
  files: AccountFile[];
  setup?: boolean;
}

/** Opened from a meeting in the feed: its notes and files, loaded only when someone opens them. */
export async function loadActivityExtras(activityId: string): Promise<ActivityExtras | { error: string }> {
  await requireProfile();
  const supabase = await createClient();
  const { data: a, error } = await supabase.from("activities").select("id, company_id, contact_id, meeting_notes").eq("id", activityId).maybeSingle();
  if (error && needsSetup(error.message)) {
    const { data: b } = await supabase.from("activities").select("id, company_id, contact_id").eq("id", activityId).maybeSingle();
    return { companyId: (b?.company_id as string) ?? null, notes: "", files: [], setup: true };
  }
  if (!a) return { error: "Activity not found. / Actividad no encontrada." };
  let companyId = (a.company_id as string | null) ?? null;
  if (!companyId && a.contact_id) {
    const { data: c } = await supabase.from("contacts").select("company_id").eq("id", a.contact_id).maybeSingle();
    companyId = (c?.company_id as string | null) ?? null;
  }
  const { data: files, error: fe } = await supabase.from("account_files").select(FILE_COLS).eq("activity_id", activityId).is("deleted_at", null).order("created_at", { ascending: false });
  return { companyId, notes: (a.meeting_notes as string | null) ?? "", files: (files ?? []).map(toFile), ...(fe && needsSetup(fe.message) ? { setup: true } : {}) };
}

export async function saveMeetingNotes(activityId: string, text: string): Promise<{ ok?: true; error?: string }> {
  const me = await requireProfile();
  if (!canWrite(me)) return { error: "not allowed" };
  const supabase = await createClient();
  const notes = text.replace(/\r\n/g, "\n").trim().slice(0, MAX_MEETING_NOTES) || null;
  const { data, error } = await supabase.from("activities").update({ meeting_notes: notes }).eq("id", activityId).select("id, contact_id, company_id");
  if (error) return { error: needsSetup(error.message) ? SETUP : error.message };
  if (!data?.length) return { error: "Not saved. / No se guardó." };
  if (data[0].company_id) revalidatePath(`/companies/${data[0].company_id}`);
  if (data[0].contact_id) revalidatePath(`/contacts/${data[0].contact_id}`);
  return { ok: true };
}

/** Records a file already uploaded to storage (the browser uploads it straight to the private bucket). */
export async function addAccountFile(input: { companyId: string; activityId?: string | null; name: string; path: string; size: number; mime?: string | null; kind: string }): Promise<{ file?: AccountFile; error?: string }> {
  const me = await requireProfile();
  if (!canWrite(me)) return { error: "not allowed" };
  // The browser chose the path; make sure it is in this person's folder for this account.
  if (!input.path.startsWith(`accounts/${input.companyId}/${me.id}/`) || input.path.includes("..")) return { error: "Bad file path." };
  if (!(input.size >= 0 && input.size <= MAX_ACCOUNT_FILE_BYTES)) return { error: "File over 10 MB. / Archivo de más de 10 MB." };
  const kind = FILE_KINDS.some((k) => k.value === input.kind) ? input.kind : "other";
  const supabase = await createClient();
  const { data, error } = await supabase.from("account_files").insert({
    company_id: input.companyId, activity_id: input.activityId || null, name: input.name.replace(/[\r\n]+/g, " ").trim().slice(0, 160) || "file",
    kind, path: input.path, size_bytes: Math.round(input.size), mime: input.mime?.slice(0, 100) || null, uploaded_by: me.id,
  }).select(FILE_COLS).single();
  if (error) return { error: needsSetup(error.message) ? SETUP : error.message };
  revalidatePath(`/companies/${input.companyId}`);
  return { file: toFile(data) };
}

export async function setAccountFileKind(id: string, kind: string): Promise<{ ok?: true; error?: string }> {
  const me = await requireProfile();
  if (!canWrite(me) || !FILE_KINDS.some((k) => k.value === kind)) return { error: "not allowed" };
  const supabase = await createClient();
  const { data, error } = await supabase.from("account_files").update({ kind }).eq("id", id).select("company_id");
  if (error) return { error: error.message };
  if (!data?.length) return { error: isManager(me) ? "Not found." : "Only the person who added it (or a manager) can change it. / Solo quien lo subió (o un manager) puede cambiarlo." };
  revalidatePath(`/companies/${data[0].company_id}`);
  return { ok: true };
}

/** Hides the file (kept in storage and the audit log, so a manager can bring it back). */
export async function removeAccountFile(id: string): Promise<{ ok?: true; error?: string }> {
  const me = await requireProfile();
  if (!canWrite(me)) return { error: "not allowed" };
  const supabase = await createClient();
  const { data, error } = await supabase.from("account_files").update({ deleted_at: new Date().toISOString(), deleted_by: me.id }).eq("id", id).select("company_id");
  if (error) return { error: error.message };
  if (!data?.length) return { error: "Only the person who added it (or a manager) can remove it. / Solo quien lo subió (o un manager) puede quitarlo." };
  revalidatePath(`/companies/${data[0].company_id}`);
  return { ok: true };
}

/** A short-lived link to open or download a file from the private bucket. */
export async function openAccountFile(path: string): Promise<{ url?: string; error?: string }> {
  await requireProfile();
  if (!path.startsWith("accounts/") || path.includes("..")) return { error: "Bad file path." };
  const supabase = await createClient();
  // Only files the person may see (the table's rules decide), not any path in the bucket.
  const { data: row } = await supabase.from("account_files").select("id, name").eq("path", path).is("deleted_at", null).maybeSingle();
  if (!row) return { error: "File not found. / Archivo no encontrado." };
  const { data, error } = await supabase.storage.from("sales-files").createSignedUrl(path, 600, { download: false });
  if (error || !data) return { error: error?.message ?? "Could not open the file." };
  return { url: data.signedUrl };
}

/** "Follow up" chip in meeting notes: my own task on that day, linked to the meeting's contact and company. */
export async function addNoteFollowUp(activityId: string, title: string, day: string, time: string | null): Promise<{ ok?: true; error?: string }> {
  const tz = await getTz();
  const me = await requireProfile();
  if (!canWrite(me)) return { error: "not allowed" };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || (time && !/^\d{2}:\d{2}$/.test(time))) return { error: "bad date" };
  const supabase = await createClient();
  const { data: a } = await supabase.from("activities").select("contact_id, company_id").eq("id", activityId).maybeSingle();
  if (!a) return { error: "Activity not found. / Actividad no encontrada." };
  const clean = title.replace(/\s+/g, " ").trim().slice(0, 200);
  if (!clean) return { error: "empty" };
  const { error } = await supabase.from("tasks").insert({ title: clean, due_at: whenToIso(day, time ?? "09:00", tz), kind: "follow_up", assignee_id: me.id, contact_id: a.contact_id ?? null, company_id: a.company_id ?? null });
  if (error) return { error: error.message };
  revalidatePath("/", "layout");
  return { ok: true };
}

/**
 * "Record meeting": the transcript is typed out on the rep's own device and only the text comes here
 * (never the audio). Saves it as the meeting's notes and puts each next step the rep kept on My day.
 * With `activityId` it goes on a meeting already logged; otherwise a new meeting/call/visit is logged.
 */
export async function saveRecording(input: {
  activityId?: string | null; contactId?: string | null; companyId?: string | null;
  kind: "meeting" | "call" | "visit"; headline: string; transcript: string; startedAt: string;
  /** Summary + next steps, shown first; the transcript is folded under it */
  summary?: string;
  steps: { title: string; date: string; time: string | null }[];
  /** Recorded from a calendar meeting: saved as that meeting's own entry, so it is never logged twice */
  calendar?: { uid: string; start: string; title: string; location: string } | null;
}): Promise<{ ok?: true; activityId?: string; tasks?: number; error?: string }> {
  const tz = await getTz();
  const me = await requireProfile();
  if (!canWrite(me)) return { error: "not allowed" };
  if (!["meeting", "call", "visit"].includes(input.kind)) return { error: "bad type" };
  const supabase = await createClient();
  const text = input.transcript.replace(/\r\n/g, "\n").trim();
  const block = (input.summary ?? "").replace(/\r\n/g, "\n").trim().slice(0, 6000);
  // Never cut the summary: a too-long transcript loses its end instead.
  const fit = (t: string) => (t.length > MAX_MEETING_NOTES ? `${t.slice(0, MAX_MEETING_NOTES - 1)}…` : t);
  // Until SQL 30 is run the database still holds 20,000 characters: keep the start rather than lose it all.
  const writeNotes = async (id: string, t: string | null) => {
    let { error } = await supabase.from("activities").update({ meeting_notes: t }).eq("id", id);
    if (error && /meeting_notes_len/.test(error.message) && t) {
      ({ error } = await supabase.from("activities").update({ meeting_notes: `${t.slice(0, 19990)}…` }).eq("id", id));
    }
    return { error };
  };
  let activityId = input.activityId ?? null;
  let contactId = input.contactId ?? null, companyId = input.companyId ?? null;
  const cal = input.calendar && input.calendar.uid && !Number.isNaN(Date.parse(input.calendar.start)) ? input.calendar : null;
  if (!activityId && cal && contactId) {
    // The meeting may already be logged (auto-log, Log button) or have its "invite sent" entry: use that one.
    const marker = eventMarker(cal.uid, cal.start);
    const { data: had } = await supabase.from("activities").select("id, subject, occurred_at").eq("owner_id", me.id).eq("contact_id", contactId)
      .in("subject", [marker, inviteMarker(cal.uid)]).limit(5);
    const held = (had ?? []).find((a) => a.subject === marker) ?? null;
    const inv = (had ?? []).find((a) => a.subject !== marker) ?? null;
    if (held) activityId = held.id as string;
    else if (inv) {
      const { error } = await supabase.from("activities").update({
        type: input.kind, subject: marker, outcome: "reached", body: heldBody(cal.title, cal.location, inv.occurred_at as string), occurred_at: new Date(cal.start).toISOString(),
      }).eq("id", inv.id).eq("owner_id", me.id);
      if (!error) activityId = inv.id as string;
    } else {
      if (!companyId) companyId = (await supabase.from("contacts").select("company_id").eq("id", contactId).maybeSingle()).data?.company_id ?? null;
      const { data, error } = await supabase.from("activities").insert({
        type: input.kind, outcome: "reached", subject: marker, body: heldBody(cal.title, cal.location, null),
        contact_id: contactId, company_id: companyId, owner_id: me.id, occurred_at: new Date(cal.start).toISOString(),
      }).select("id").single();
      if (error || !data) return { error: error?.message ?? "Not saved. / No se guardó." };
      activityId = data.id as string;
    }
  }
  if (activityId) {
    const { data: a } = await supabase.from("activities").select("contact_id, company_id, meeting_notes").eq("id", activityId).maybeSingle();
    if (!a) return { error: "Activity not found. / Actividad no encontrada." };
    contactId = a.contact_id ?? null; companyId = a.company_id ?? null;
    // Notes already typed stay on top; the transcript goes under them.
    const notes = fit(appendRecording(a.meeting_notes as string | null, block, text)) || null;
    const { error } = await writeNotes(activityId, notes);
    if (error) return { error: needsSetup(error.message) ? SETUP : error.message };
  } else {
    if (!companyId && contactId) companyId = (await supabase.from("contacts").select("company_id").eq("id", contactId).maybeSingle()).data?.company_id ?? null;
    if (!contactId && !companyId) return { error: "Missing contact or company." };
    const at = Number.isNaN(Date.parse(input.startedAt)) ? new Date().toISOString() : new Date(input.startedAt).toISOString();
    const { data, error } = await supabase.from("activities").insert({
      type: input.kind, outcome: "reached", body: input.headline.slice(0, 300), contact_id: contactId, company_id: companyId, owner_id: me.id, occurred_at: at,
    }).select("id").single();
    if (error || !data) return { error: error?.message ?? "Not saved. / No se guardó." };
    activityId = data.id as string;
    const { error: ne } = await writeNotes(activityId, fit(joinNotes(block, text)) || null);
    if (ne) return { activityId, error: needsSetup(ne.message) ? SETUP : ne.message };
  }
  const tasks = input.steps
    .filter((s) => /^\d{4}-\d{2}-\d{2}$/.test(s.date) && (!s.time || /^\d{2}:\d{2}$/.test(s.time)))
    .map((s) => ({ title: s.title.replace(/\s+/g, " ").trim().slice(0, 200), due_at: whenToIso(s.date, s.time ?? "09:00", tz), kind: "follow_up", assignee_id: me.id, contact_id: contactId, company_id: companyId }))
    .filter((t) => t.title)
    .slice(0, 12);
  if (tasks.length) {
    const { error } = await supabase.from("tasks").insert(tasks);
    if (error) return { activityId, error: error.message };
  }
  revalidatePath("/", "layout");
  if (companyId) revalidatePath(`/companies/${companyId}`);
  if (contactId) revalidatePath(`/contacts/${contactId}`);
  return { ok: true, activityId, tasks: tasks.length };
}
