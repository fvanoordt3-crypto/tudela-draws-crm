"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { canWrite, isManager, requireProfile, getTz } from "@/lib/session";
import { getAccessToken, isConnection, markConnection } from "@/lib/oauth";
import { sendViaMailbox } from "@/lib/mailbox-send";
import { personalEmail } from "@/lib/personal-email";
import { withSignature } from "@/lib/signature";
import { getSignature } from "@/lib/signature.server";
import { cleanAttachments } from "@/lib/email-attachments";
import { linkAttachments } from "@/lib/attachments.server";
import { localDate } from "@/lib/dates";
import { whenToIso } from "@/lib/when";
import { isCallOutcome, outcomeClearsFollowUp } from "@/lib/call-outcome";
import { renderMerge } from "@/lib/merge";

const appUrl = () => process.env.APP_URL?.replace(/\/$/, "") || "https://tudela-crm.fvanoordt3.workers.dev";

/** Sends one email to one contact from the rep's own Gmail/Outlook and logs it on the contact. */
export async function sendDirectEmail(contactId: string, subject: string, body: string, attachments: unknown = [], opts: { signature?: boolean } = {}): Promise<{ ok?: true; from?: string; error?: string; logError?: string }> {
  const me = await requireProfile();
  if (!canWrite(me)) return { error: "not allowed" };
  if (!subject.trim()) return { error: "Agrega un asunto." };
  if (!body.trim()) return { error: "Primero escribe un mensaje." };
  const supabase = await createClient();
  const { data: c } = await supabase.from("contacts").select("id, email, email_status, company_id").eq("id", contactId).is("deleted_at", null).maybeSingle();
  const to = (c?.email ?? "").trim();
  if (!c || !to) return { error: "Este contacto no tiene correo." };
  if (c.email_status === "bounced") return { error: "Los correos a esta dirección rebotaron antes. Revisa la dirección." };
  const a = await getAccessToken(supabase);
  if (!a) return { error: "Primero conecta tu Gmail u Outlook (Configuración)." };
  if (!isConnection(a)) return { error: a.error };
  if (!a.canSend) return { error: "Tu correo está conectado solo para el calendario. Vuelve a conectarlo en Configuración y permite “Enviar correo”." };
  const from = a.email || me.email;
  const { files, error: fileError } = await linkAttachments(supabase, cleanAttachments(attachments), appUrl());
  if (fileError) return { error: fileError };
  const plain = personalEmail(body, files);
  // The rep's saved signature goes underneath, unless they untick "Add my signature" on this email.
  const { html, text } = withSignature(plain, opts.signature === false ? null : await getSignature(supabase, me.id));
  const r = await sendViaMailbox({ provider: a.provider, email: from, token: a.token }, { to, subject: subject.trim(), html, text, fromName: me.full_name });
  if (!r.ok) {
    if (r.authFailed) await markConnection(supabase, me.id, false, r.error);
    return { error: r.error ?? "Could not send." };
  }
  const logged = await logEmail(supabase, me.id, c, subject, plain.text);
  revalidateContact(c);
  // The email went out either way; only say so if the CRM couldn't write it down.
  if ("error" in logged) return { ok: true, from, logError: logged.error };
  return { ok: true, from };
}

type Supa = Awaited<ReturnType<typeof createClient>>;
type Who = { id: string; company_id: string | null };

/** Writes one email on the contact (and so on its company). Every email path goes through here. */
async function logEmail(supabase: Supa, ownerId: string, c: Who, subject: string | null, body: string | null): Promise<{ id: string } | { error: string }> {
  const { data, error } = await supabase.from("activities").insert({
    type: "email", subject: subject?.trim().slice(0, 300) || null, body: body?.trim().slice(0, 4000) || null,
    contact_id: c.id, company_id: c.company_id, owner_id: ownerId,
  }).select("id").single();
  if (error || !data) return { error: error?.message ?? "Could not log the email." };
  return { id: data.id as string };
}

function revalidateContact(c: Who) {
  revalidatePath("/");
  revalidatePath(`/contacts/${c.id}`);
  if (c.company_id) revalidatePath(`/companies/${c.company_id}`);
}

/**
 * The rep tapped an email button that opens their own mail app (Outlook, Gmail, phone).
 * The CRM can't see that app, so the email is logged the moment they tap; the screen offers Undo.
 */
export async function logEmailOpened(contactId: string, subject?: string | null, note?: string | null): Promise<{ id?: string; error?: string }> {
  const me = await requireProfile();
  if (!canWrite(me)) return { error: "not allowed" };
  const supabase = await createClient();
  const { data: c } = await supabase.from("contacts").select("id, company_id").eq("id", contactId).is("deleted_at", null).maybeSingle();
  if (!c) return { error: "No se encontró el contacto." };
  const r = await logEmail(supabase, me.id, c as Who, subject ?? null, note ?? null);
  if ("error" in r) return { error: r.error };
  revalidateContact(c as Who);
  return { id: r.id };
}

export type TapKind = "email" | "call" | "text" | "whatsapp";

/**
 * Texts and WhatsApp: the button opens Messages or WhatsApp, which the CRM can't see, so the touch is logged
 * on the contact (and its company) the moment the rep taps, with Undo.
 * Calls are different (joe, 15 Dec): a call is logged only when the rep says how it went (see logCall), so a
 * Call tap that never turned into a call is never counted.
 */
export async function logTapOpened(contactId: string, kind: TapKind, subject?: string | null, note?: string | null, outcome?: string | null): Promise<{ id?: string; error?: string }> {
  if (kind === "email") return logEmailOpened(contactId, subject, note);
  const me = await requireProfile();
  if (!canWrite(me)) return { error: "not allowed" };
  const supabase = await createClient();
  const { data: c } = await supabase.from("contacts").select("id, company_id, owner_id").eq("id", contactId).is("deleted_at", null).maybeSingle();
  if (!c) return { error: "No se encontró el contacto." };
  const via = kind === "whatsapp" ? "WhatsApp" : kind === "text" ? "Text / iMessage" : null;
  const body = [via, note?.trim()].filter(Boolean).join(": ").slice(0, 4000) || null;
  const { data, error } = await supabase.from("activities").insert({
    type: kind === "call" ? "call" : "message", subject: subject?.trim().slice(0, 300) || null, body,
    ...(outcome ? { outcome } : {}),
    contact_id: c.id, company_id: c.company_id, owner_id: me.id,
  }).select("id").single();
  if (error || !data) return { error: error?.message ?? "Could not log it." };
  // Reaching out to a colleague's contact means I know them too ("Known by" on the contact).
  if (c.owner_id && c.owner_id !== me.id) await supabase.from("contact_known_by").upsert({ contact_id: c.id, user_id: me.id }, { onConflict: "contact_id,user_id", ignoreDuplicates: true });
  revalidateContact(c as Who);
  return { id: data.id as string };
}

/**
 * The rep came back from the phone and picked how the call went: only now is the call logged (with its outcome),
 * so "last contacted", My day and the dashboards count real calls only. The browser can't see the dialer itself.
 */
export async function logCall(contactId: string, outcome: string, note?: string | null): Promise<{ id?: string; error?: string }> {
  const tz = await getTz();
  if (!isCallOutcome(outcome)) return { error: "Resultado desconocido." };
  const r = await logTapOpened(contactId, "call", null, note, outcome);
  if (!r.id) return r;
  if (outcomeClearsFollowUp(outcome)) {
    const me = await requireProfile();
    const supabase = await createClient();
    await supabase.from("contacts").update({ next_step: null, next_step_at: null }).eq("id", contactId).eq("owner_id", me.id).lte("next_step_at", localDate(new Date(), tz));
  }
  return r;
}

/** How the call went, on a call already logged (no second entry). An optional short note is added. */
export async function setTapOutcome(id: string, outcome: string | null, note?: string | null): Promise<{ ok?: true; error?: string }> {
  const tz = await getTz();
  const me = await requireProfile();
  if (!canWrite(me)) return { error: "not allowed" };
  if (outcome && !isCallOutcome(outcome)) return { error: "Resultado desconocido." };
  const supabase = await createClient();
  const { data: a } = await supabase.from("activities").select("id, body, contact_id, company_id").eq("id", id).eq("owner_id", me.id).maybeSingle();
  if (!a) return { error: "Actividad no encontrada." };
  const extra = note?.trim();
  const { error } = await supabase.from("activities").update({ outcome, ...(extra ? { body: [a.body, extra].filter(Boolean).join(": ").slice(0, 4000) } : {}) }).eq("id", id).eq("owner_id", me.id);
  if (error) return { error: error.message };
  // They were actually reached: a follow-up that was due on my own contact is done, so it leaves My Day.
  // No answer / voicemail / call back keep it there (the rep still has to reach them).
  if (a.contact_id && outcomeClearsFollowUp(outcome)) await supabase.from("contacts").update({ next_step: null, next_step_at: null }).eq("id", a.contact_id).eq("owner_id", me.id).lte("next_step_at", localDate(new Date(), tz));
  if (a.contact_id) revalidateContact({ id: a.contact_id, company_id: a.company_id });
  return { ok: true };
}

/**
 * Optional next step picked on the call-outcome sheet. On my own contact it becomes the contact's next step
 * (as the Log box does); on a colleague's contact it becomes my own task on My Day, so their plan is untouched.
 */
export async function setCallNextStep(activityId: string, day: string, title: string): Promise<{ ok?: true; error?: string }> {
  const tz = await getTz();
  const me = await requireProfile();
  if (!canWrite(me)) return { error: "not allowed" };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return { error: "Elige una fecha." };
  if (day < localDate(new Date(), tz)) return { error: "Elige hoy o una fecha posterior." };
  const supabase = await createClient();
  const { data: a } = await supabase.from("activities").select("id, contact_id, company_id").eq("id", activityId).eq("owner_id", me.id).maybeSingle();
  if (!a?.contact_id) return { error: "Actividad no encontrada." };
  const { data: c } = await supabase.from("contacts").select("id, owner_id").eq("id", a.contact_id).maybeSingle();
  if (!c) return { error: "No se encontró el contacto." };
  const step = title.trim().slice(0, 200) || "Follow up";
  const mine = !c.owner_id || c.owner_id === me.id || isManager(me);
  const { error } = mine
    ? await supabase.from("contacts").update({ next_step: step, next_step_at: day }).eq("id", c.id)
    : await supabase.from("tasks").insert({ title: step, due_at: whenToIso(day, "09:00", tz), kind: "follow_up", assignee_id: me.id, contact_id: c.id, company_id: a.company_id });
  if (error) return { error: error.message };
  revalidateContact({ id: c.id, company_id: a.company_id });
  return { ok: true };
}

/**
 * For reps whose mailbox isn't connected yet: the download links of the picked files, so the
 * email can open in their own mail app (Outlook, Gmail, phone) with everything filled in.
 */
export async function attachmentLinksText(attachments: unknown): Promise<{ text?: string; error?: string }> {
  const me = await requireProfile();
  if (!canWrite(me)) return { error: "not allowed" };
  const supabase = await createClient();
  const { files, error } = await linkAttachments(supabase, cleanAttachments(attachments), appUrl());
  if (error) return { error };
  return { text: personalEmail("x", files).text.replace(/^x\n\n?/, "") };
}

/* ---------------- Quick "New → Email" (top bar, any page) ---------------- */

const EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
/** Most people a quick email goes to; more is a campaign (paced, unsubscribe link). */
const QUICK_MAX = 20; // same number in components/quick-email.tsx
type QuickContact = { id: string; email: string | null; email_status: string | null; company_id: string | null; first_name: string | null; last_name: string | null; full_name: string | null; company_name: string | null; city: string | null; province: string | null };
const QUICK_COLS = "id, email, email_status, company_id, first_name, last_name, full_name, company_name, city, province";

/** The rep's own mailbox address when it can send; null means the email opens in their mail app instead. */
export async function quickEmailFrom(): Promise<{ from: string | null }> {
  const me = await requireProfile();
  if (!canWrite(me)) return { from: null };
  const supabase = await createClient();
  const a = await getAccessToken(supabase);
  if (!a || !isConnection(a) || !a.canSend) return { from: null };
  return { from: a.email || me.email };
}

/** Each typed address matched to its CRM contact (picked ones by id, typed ones by email). */
async function matchRecipients(supabase: Supa, list: { email: string; contactId?: string | null }[]) {
  const ids = [...new Set(list.map((r) => r.contactId).filter((x): x is string => !!x))];
  const emails = [...new Set(list.map((r) => r.email.trim().toLowerCase()))];
  const [{ data: byId }, { data: byEmail }] = await Promise.all([
    ids.length ? supabase.from("contacts").select(QUICK_COLS).in("id", ids).is("deleted_at", null) : Promise.resolve({ data: [] }),
    emails.length ? supabase.from("contacts").select(QUICK_COLS).in("email", emails).is("deleted_at", null).order("updated_at", { ascending: false }) : Promise.resolve({ data: [] }),
  ]);
  const idMap = new Map(((byId ?? []) as QuickContact[]).map((c) => [c.id, c]));
  const emailMap = new Map<string, QuickContact>();
  for (const c of (byEmail ?? []) as QuickContact[]) { const e = (c.email ?? "").toLowerCase(); if (e && !emailMap.has(e)) emailMap.set(e, c); }
  return list.map((r) => {
    const email = r.email.trim().toLowerCase();
    const c = (r.contactId && idMap.get(r.contactId)) || emailMap.get(email) || null;
    return { email, contact: c };
  });
}

/** Cleans the To list: valid, unique, at most QUICK_MAX. */
function cleanTo(raw: unknown): { list: { email: string; contactId?: string | null }[]; error?: string } {
  const arr = Array.isArray(raw) ? raw : [];
  const seen = new Set<string>();
  const list: { email: string; contactId?: string | null }[] = [];
  for (const r of arr) {
    const email = String((r as { email?: unknown })?.email ?? "").trim().toLowerCase();
    if (!EMAIL_RE.test(email) || seen.has(email)) continue;
    seen.add(email);
    const id = (r as { contactId?: unknown })?.contactId;
    list.push({ email, contactId: typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id) ? id : null });
  }
  if (!list.length) return { list, error: "Agrega al menos un correo." };
  if (list.length > QUICK_MAX) return { list, error: `Up to ${QUICK_MAX} people at a time. For more, use the Email tab (campaign).` };
  return { list };
}

export type QuickResult = { ok?: true; from?: string; error?: string; sent?: { email: string; contactId: string | null; name: string | null }[]; failed?: { email: string; error: string }[]; logErrors?: number };

/**
 * A quick email to anyone: CRM contacts or any address typed in. Each person gets their own copy
 * (nobody sees the others' addresses; {first} and the other fields are filled per person),
 * sent from the rep's own Gmail/Outlook. Copies to CRM contacts are logged on them automatically.
 */
export async function sendQuickEmail(to: unknown, subject: string, body: string, attachments: unknown = [], opts: { signature?: boolean } = {}): Promise<QuickResult> {
  const me = await requireProfile();
  if (!canWrite(me)) return { error: "not allowed" };
  const { list, error: toError } = cleanTo(to);
  if (toError) return { error: toError };
  if (!subject.trim()) return { error: "Agrega un asunto." };
  if (!body.trim()) return { error: "Primero escribe un mensaje." };
  const supabase = await createClient();
  const a = await getAccessToken(supabase);
  if (!a) return { error: "Primero conecta tu Gmail u Outlook (Configuración)." };
  if (!isConnection(a)) return { error: a.error };
  if (!a.canSend) return { error: "Tu correo está conectado solo para el calendario. Vuelve a conectarlo en Configuración y permite “Enviar correo”." };
  const from = a.email || me.email;
  const { files, error: fileError } = await linkAttachments(supabase, cleanAttachments(attachments), appUrl());
  if (fileError) return { error: fileError };
  const people = await matchRecipients(supabase, list);
  // The rep's saved signature goes under every copy, unless they untick "Add my signature".
  const sig = opts.signature === false ? null : await getSignature(supabase, me.id);
  const sent: NonNullable<QuickResult["sent"]> = [];
  const failed: NonNullable<QuickResult["failed"]> = [];
  let logErrors = 0;
  const touched: Who[] = [];
  for (const p of people) {
    const c = p.contact;
    if (c?.email_status === "bounced" && (c.email ?? "").toLowerCase() === p.email) { failed.push({ email: p.email, error: "bounced before" }); continue; }
    const vars = { first: c?.first_name, last: c?.last_name, full: c?.full_name || [c?.first_name, c?.last_name].filter(Boolean).join(" "), company: c?.company_name, city: c?.city, state: c?.province, me: me.full_name };
    const subj = renderMerge(subject, vars).trim();
    const plain = personalEmail(renderMerge(body, vars), files);
    const { html, text } = withSignature(plain, sig);
    const r = await sendViaMailbox({ provider: a.provider, email: from, token: a.token }, { to: p.email, subject: subj, html, text, fromName: me.full_name });
    if (!r.ok) {
      if (r.authFailed) { await markConnection(supabase, me.id, false, r.error); return { error: r.error ?? "Your mailbox sign-in expired. Reconnect it in My account.", sent, failed }; }
      failed.push({ email: p.email, error: r.error ?? "could not send" });
      continue;
    }
    if (c) {
      const logged = await logEmail(supabase, me.id, c, subj, plain.text);
      if ("error" in logged) logErrors++;
      touched.push(c);
    }
    sent.push({ email: p.email, contactId: c?.id ?? null, name: c?.full_name ?? null });
  }
  for (const c of touched) revalidateContact(c);
  if (!sent.length) return { error: failed[0] ? `Not sent: ${failed[0].email} (${failed[0].error}).` : "Nothing was sent.", failed };
  return { ok: true, from, sent, failed, logErrors };
}

/**
 * No mailbox connected: the quick email opened in the rep's own mail app. The CRM can't see that app,
 * so it's logged on the CRM contacts among the recipients the moment they tap (the screen offers Undo).
 */
export async function logQuickEmailOpened(to: unknown, subject: string, body: string): Promise<{ ids?: string[]; unknown?: string[]; error?: string }> {
  const me = await requireProfile();
  if (!canWrite(me)) return { error: "not allowed" };
  const { list, error } = cleanTo(to);
  if (error) return { error };
  const supabase = await createClient();
  const people = await matchRecipients(supabase, list);
  const ids: string[] = [];
  for (const p of people) {
    if (!p.contact) continue;
    const r = await logEmail(supabase, me.id, p.contact, subject || null, body || null);
    if ("id" in r) { ids.push(r.id); revalidateContact(p.contact); }
  }
  return { ids, unknown: people.filter((p) => !p.contact).map((p) => p.email) };
}
