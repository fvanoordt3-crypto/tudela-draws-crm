"use server";

import { COLD_BATCH, isCold } from "@/lib/cold-outreach";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { canWrite, getTz, requireProfile } from "@/lib/session";
import { localDate } from "@/lib/dates";
import { whenToIso } from "@/lib/when";
import { getAccessToken, isConnection, markConnection } from "@/lib/oauth";
import { sendViaMailbox } from "@/lib/mailbox-send";
import { withSignature, type Signature } from "@/lib/signature";
import { getSignature } from "@/lib/signature.server";
import { personalEmail } from "@/lib/personal-email";
import { fillTemplate } from "@/lib/email-templates";
import { mailConfig } from "@/lib/mail.server";
import { cleanSteps, dueAt, stepSubject, stopReason, STARTER_SEQUENCES, type SeqStep } from "@/lib/sequences";

const TABLE_MISSING = "Sequences are not switched on yet: the database change (4-sequences.sql) has to be run once in Supabase.";
const missingTable = (e: { code?: string; message?: string } | null) => !!e && (e.code === "42P01" || e.code === "PGRST205" || /sequence/.test(e.message ?? "") && /does not exist|schema cache/.test(e.message ?? ""));

export async function saveSequence(id: string | null, name: string, rawSteps: unknown, shared: boolean): Promise<{ id?: string; error?: string }> {
  const me = await requireProfile();
  if (!canWrite(me)) return { error: "not allowed" };
  const steps = cleanSteps(rawSteps);
  if (!name.trim()) return { error: "Ponle un nombre a la secuencia." };
  if (!steps.length) return { error: "Agrega al menos un paso." };
  const firstEmail = steps.find((s) => s.type === "email");
  if (firstEmail && !firstEmail.subject) return { error: "El primer correo necesita asunto (los siguientes pueden usar “Re:”)." };
  const supabase = await createClient();
  const row = { name: name.trim().slice(0, 120), steps, shared, updated_at: new Date().toISOString() };
  const res = id
    ? await supabase.from("sequences").update(row).eq("id", id).select("id").single()
    : await supabase.from("sequences").insert({ ...row, owner_id: me.id }).select("id").single();
  if (res.error) return { error: missingTable(res.error) ? TABLE_MISSING : res.error.message };
  revalidatePath("/sequences");
  return { id: res.data.id };
}

/** Create the ready-made sequences that are not there yet (matched by name), shared with the team. */
export async function addStarterSequences(lang: "en" | "it" = "en"): Promise<{ added: number; error?: string }> {
  const me = await requireProfile();
  if (!canWrite(me)) return { added: 0, error: "not allowed" };
  const supabase = await createClient();
  const { data: have, error } = await supabase.from("sequences").select("name").eq("archived", false);
  if (error) return { added: 0, error: missingTable(error) ? TABLE_MISSING : error.message };
  const names = new Set((have ?? []).map((s) => s.name.trim().toLowerCase()));
  const rows = STARTER_SEQUENCES[lang].filter((s) => !names.has(s.name.toLowerCase())).map((s) => ({ name: s.name, steps: cleanSteps(s.steps), shared: true, owner_id: me.id }));
  if (rows.length) {
    const { error: e2 } = await supabase.from("sequences").insert(rows);
    if (e2) return { added: 0, error: e2.message };
  }
  revalidatePath("/sequences");
  return { added: rows.length };
}

export async function archiveSequence(id: string) {
  await requireProfile();
  const supabase = await createClient();
  await supabase.from("sequence_enrollments").update({ status: "stopped", stop_reason: "sequence archived", next_at: null }).eq("sequence_id", id).eq("status", "active");
  await supabase.from("sequences").update({ archived: true }).eq("id", id);
  revalidatePath("/sequences");
}

/** Put people in a sequence. People already in one, without an email (when it starts with an email) or marked do-not-contact are skipped. */
export async function enroll(sequenceId: string, contactIds: string[]): Promise<{ added: number; skipped: { name: string; why: string }[]; error?: string }> {
  const me = await requireProfile();
  if (!canWrite(me)) return { added: 0, skipped: [], error: "not allowed" };
  const supabase = await createClient();
  const tz = await getTz();
  const { data: seq, error: e1 } = await supabase.from("sequences").select("id, steps, archived").eq("id", sequenceId).single();
  if (e1 || !seq) return { added: 0, skipped: [], error: missingTable(e1) ? TABLE_MISSING : "Sequence not found." };
  const steps = cleanSteps(seq.steps);
  const ids = Array.from(new Set(contactIds)).slice(0, 200);
  const [{ data: people }, { data: active }] = await Promise.all([
    supabase.from("contacts").select("id, full_name, email, email_status, do_not_contact").in("id", ids).is("deleted_at", null),
    supabase.from("sequence_enrollments").select("contact_id, owner_id").in("contact_id", ids).eq("status", "active"),
  ]);
  const busy = new Set((active ?? []).map((a) => a.contact_id));
  const skipped: { name: string; why: string }[] = [];
  const rows: Record<string, unknown>[] = [];
  const today = localDate(new Date(), tz);
  for (const p of people ?? []) {
    if (busy.has(p.id)) { skipped.push({ name: p.full_name, why: "already in a sequence" }); continue; }
    if (p.do_not_contact) { skipped.push({ name: p.full_name, why: "do not contact" }); continue; }
    if (steps.some((s) => s.type === "email") && (!p.email || ["bounced", "invalid"].includes(p.email_status))) { skipped.push({ name: p.full_name, why: "no working email" }); continue; }
    rows.push({ sequence_id: sequenceId, contact_id: p.id, owner_id: me.id, step: 0, next_at: dueAt(today, steps, 0, tz), status: "active" });
  }
  if (rows.length) {
    const { error } = await supabase.from("sequence_enrollments").insert(rows);
    if (error) return { added: 0, skipped, error: error.message };
  }
  revalidatePath("/sequences");
  for (const id of ids) revalidatePath(`/contacts/${id}`);
  return { added: rows.length, skipped };
}

export async function stopEnrollment(id: string, replied = false) {
  await requireProfile();
  const supabase = await createClient();
  const { data } = await supabase.from("sequence_enrollments").update({ status: replied ? "replied" : "stopped", stop_reason: replied ? "marked replied" : "stopped by hand", next_at: null }).eq("id", id).select("contact_id").single();
  revalidatePath("/sequences");
  if (data?.contact_id) revalidatePath(`/contacts/${data.contact_id}`);
}

export interface RunResult { emails: number; tasks: number; stopped: number; finished: number; waiting: number; needsMailbox?: string }

/**
 * Run my sequence steps that are due: send the emails from my own mailbox, put call and
 * task steps on My Day, stop for anyone we are already talking to. Called when the rep
 * opens the app (so emails leave from their own mailbox, with their own sign-in), and by "Run now".
 */
export async function runDueSteps(): Promise<RunResult> {
  const me = await requireProfile();
  const out: RunResult = { emails: 0, tasks: 0, stopped: 0, finished: 0, waiting: 0 };
  if (!canWrite(me)) return out;
  const supabase = await createClient();
  const tz = await getTz();
  const now = new Date();
  const { data: due, error } = await supabase.from("sequence_enrollments")
    .select("id, sequence_id, contact_id, step, started_at, sequences(name, steps), contacts(id, first_name, full_name, company_name, company_id, email, email_status, do_not_contact, status, last_contacted_at)")
    .eq("owner_id", me.id).eq("status", "active").lte("next_at", now.toISOString()).order("next_at").limit(20);
  if (error || !due?.length) return out;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows = due as any[];
  const contactIds = rows.map((r) => r.contact_id);
  const emails = rows.map((r) => (r.contacts?.email ?? "").toLowerCase()).filter(Boolean);
  const oldest = rows.map((r) => r.started_at).sort()[0];
  const [{ data: acts }, { data: optouts }] = await Promise.all([
    supabase.from("activities").select("contact_id, outcome, occurred_at").in("contact_id", contactIds).gte("occurred_at", oldest).not("outcome", "is", null),
    emails.length ? supabase.from("email_optouts").select("email").in("email", emails) : Promise.resolve({ data: [] as { email: string }[] }),
  ]);
  const opted = new Set((optouts ?? []).map((o) => o.email));

  let mailbox: { provider: "google" | "microsoft"; email: string; token: string } | null | undefined;
  const getMailbox = async () => {
    if (mailbox !== undefined) return mailbox;
    const a = await getAccessToken(supabase);
    if (!a) out.needsMailbox = "Connect your Gmail or Outlook in My account so sequence emails can go out.";
    else if (!isConnection(a)) out.needsMailbox = a.error;
    else if (!a.canSend) out.needsMailbox = "Tu correo está conectado solo para el calendario. Vuelve a conectarlo en Configuración y permite “Enviar correo”.";
    mailbox = isConnection(a) && a.canSend ? { provider: a.provider, email: a.email || me.email, token: a.token } : null;
    return mailbox;
  };
  const address = mailConfig().address;
  // First emails to new people: at most COLD_BATCH a day per rep (see cold-outreach.ts); the rest wait for tomorrow.
  const { count: firstSent } = await supabase.from("activities").select("id", { count: "exact", head: true })
    .eq("owner_id", me.id).eq("type", "email").gte("occurred_at", new Date(now.getTime() - 86400000).toISOString()).like("body", "% · step 1\n%");
  let coldLeft = COLD_BATCH - (firstSent ?? 0);
  let sig: Signature | null | undefined; // read once, the first time an email step goes out

  for (const r of rows) {
    const c = r.contacts;
    const steps: SeqStep[] = cleanSteps(r.sequences?.steps);
    const stepNo: number = r.step;
    const step = steps[stepNo];
    const finish = async (status: string, reason: string) => {
      await supabase.from("sequence_enrollments").update({ status, stop_reason: reason, next_at: null }).eq("id", r.id);
    };
    if (!c || !step) { await finish("finished", "no more steps"); out.finished++; continue; }
    const stop = stopReason({
      doNotContact: !!c.do_not_contact, emailStatus: c.email_status, optedOut: opted.has((c.email ?? "").toLowerCase()),
      outcomesSince: (acts ?? []).filter((a) => a.contact_id === c.id && a.occurred_at >= r.started_at).map((a) => a.outcome),
    });
    if (stop) { await finish(stop.status, stop.reason); out.stopped++; continue; }

    const vars = { first: c.first_name || c.full_name?.split(" ")[0], company: c.company_name, me: me.full_name };
    const seqName = r.sequences?.name ?? "Sequence";
    if (step.type === "email") {
      const mb = await getMailbox();
      if (!mb) { out.waiting++; continue; } // stays due; goes out once the mailbox is connected
      const first = stepNo === 0 && isCold(c);
      if (first && coldLeft <= 0) { out.waiting++; continue; } // stays due; goes out tomorrow
      const subject = fillTemplate(stepSubject(steps, stepNo), vars);
      const optOut = "If you'd rather not hear from me, just reply “no thanks” and I won't write again.";
      if (sig === undefined) sig = await getSignature(supabase, me.id);
      const { html, text } = withSignature(personalEmail(`${fillTemplate(step.body, vars)}\n\n${optOut}${address ? `\n${address}` : ""}`), sig);
      const sent = await sendViaMailbox(mb, { to: c.email, subject, html, text, fromName: me.full_name });
      if (!sent.ok) {
        if (sent.authFailed) { await markConnection(supabase, me.id, false, sent.error); out.needsMailbox = sent.error; }
        out.waiting++;
        if (sent.authFailed || sent.retryLater) break; // try again next time
        continue;
      }
      await supabase.from("activities").insert({ type: "email", subject: subject.slice(0, 300), body: `${seqName} · step ${stepNo + 1}\n${text.trim()}`.slice(0, 4000), contact_id: c.id, company_id: c.company_id, owner_id: me.id });
      out.emails++;
      if (first) coldLeft--;
    } else {
      // Call and task steps: a to-do on My Day today; the rep's logged outcome decides whether the sequence goes on.
      const title = step.type === "call" ? `${seqName}: call ${c.full_name}` : `${seqName}: ${fillTemplate(step.body || "follow up", vars)}`;
      await supabase.from("tasks").insert({ title: title.slice(0, 200), due_at: whenToIso(localDate(new Date(), tz), "09:00", tz), kind: step.type === "call" ? "call" : "follow_up", assignee_id: me.id, contact_id: c.id, company_id: c.company_id });
      out.tasks++;
    }
    const startDay = new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date(r.started_at));
    const next = dueAt(startDay, steps, stepNo + 1, tz, now);
    await supabase.from("sequence_enrollments").update(next ? { step: stepNo + 1, next_at: next, last_step_at: now.toISOString() } : { step: stepNo + 1, next_at: null, last_step_at: now.toISOString(), status: "finished", stop_reason: "all steps done" }).eq("id", r.id);
    if (!next) out.finished++;
  }
  if (out.emails || out.tasks || out.stopped) { revalidatePath("/"); revalidatePath("/sequences"); }
  return out;
}

/** Sequences I can use, for the "Add to sequence" pickers. */
export async function listSequences(): Promise<{ id: string; name: string; steps: number }[]> {
  await requireProfile();
  const supabase = await createClient();
  const { data } = await supabase.from("sequences").select("id, name, steps").eq("archived", false).order("name");
  return (data ?? []).map((s) => ({ id: s.id, name: s.name, steps: cleanSteps(s.steps).length }));
}
