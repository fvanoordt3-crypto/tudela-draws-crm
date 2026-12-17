"use server";

import { COLD_BATCH, coldMessage, isCold } from "@/lib/cold-outreach";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { canWrite, requireProfile, type Profile, loadTeamTerritory } from "@/lib/session";
import { cleanSegment, DEFAULT_SEGMENT, isPicked, MAX_PICKED, showIdsFor, type ShowEdition, type CampaignContact, type Excluded, type Segment } from "@/lib/campaign-segment";
import { applyUnassigned, assignedOr } from "@/lib/assignment";
import { applyContactFilters, type ContactFilters } from "@/lib/contact-filters";
import { lintCampaign } from "@/lib/campaign-lint";
import { buildEmail } from "@/lib/campaign-email";
import { renderMerge } from "@/lib/merge";
import { templateChoices, type TemplateChoice } from "@/lib/campaign-templates";
import { mailConfig, type OutMail } from "@/lib/mail.server";
import { withSignature, type Signature } from "@/lib/signature";
import { getSignature } from "@/lib/signature.server";
import { deliver, PACE_MS, sendRoute, sentLast24h, type SendRoute } from "@/lib/send-route.server";
import { linkAttachments } from "@/lib/attachments.server";
import type { LinkedFile } from "@/lib/email-attachments";

type Supa = Awaited<ReturnType<typeof createClient>>;

async function origin() {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
  return `https://${host}`;
}

const COLS = "id, first_name, last_name, full_name, email, company_name, city, province, status, channel, tags, audience, email_status, last_contacted_at, owner_id";

export interface Candidate { id: string; name: string; company: string; email: string; state: string; picked: boolean; matched: boolean; problem: "" | "no_email" | "bad_email" | "opted_out" | "recent" }

/**
 * Everyone the filters pick (minus the ones unticked, plus the ones added by hand), minus people with
 * no usable email, who opted out, or who got a campaign very recently.
 * Everyone (reps included) can reach every contact; the filters narrow it down.
 */
async function resolveSegment(supabase: Supa, me: Profile, raw: unknown): Promise<{ people: CampaignContact[]; excluded: Excluded; total: number; candidates: Candidate[] }> {
  const seg = cleanSegment(raw);
  const terr = await loadTeamTerritory();
  let q = supabase.from("contacts").select(COLS).is("deleted_at", null).order("full_name").limit(20000);
  if (seg.audience !== "both") q = q.eq("audience", seg.audience);
  // joe, 10 Dec 2026: reps see ALL contacts, so they can also email anyone. (Before, a rep's list
  // started from "added by me or assigned to me", which left reps with few records at 0 matches.)
  if (seg.owner === "mine") q = q.eq("owner_id", me.id);
  else if (seg.owner !== "all") q = q.eq("owner_id", seg.owner);
  if (seg.assigned === "none") q = applyUnassigned(q, terr);
  else if (seg.assigned) q = q.or(assignedOr(seg.assigned === "me" ? me.id : seg.assigned, terr));
  if (seg.q.trim()) q = q.ilike("search_text", `%${seg.q.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[%,()]/g, " ")}%`);
  if (seg.status.length) q = q.in("status", seg.status);
  if (seg.channel.length) q = q.in("channel", seg.channel);
  if (seg.relationship.length) q = q.in("relationship", seg.relationship);
  if (seg.buyingRole.length) q = q.in("buying_role", seg.buyingRole);
  if (seg.source) q = q.eq("lead_source", seg.source);
  if (seg.country === "abroad") q = q.not("custom->>country", "is", null);
  else if (seg.country === "PE") q = q.is("custom->>country", null);
  if (seg.states.length) q = q.in("province", seg.states);
  if (seg.tags.length) q = q.overlaps("tags", seg.tags);
  if (seg.show) {
    // One edition (Winter Fancy Food 2026) or every year of the same show.
    const { data: shows } = seg.show.startsWith("all:") ? await supabase.from("trade_shows").select("*").is("deleted_at", null).limit(500) : { data: [] };
    const ids = showIdsFor(seg.show, (shows ?? []) as ShowEdition[]);
    q = ids.length ? q.in("trade_show_id", ids) : q.eq("trade_show_id", "00000000-0000-0000-0000-000000000000");
  }
  if (seg.hasCompany) q = q.not("company_name", "is", null);
  if (seg.notContactedDays > 0) {
    const cutoff = new Date(Date.now() - seg.notContactedDays * 86400000).toISOString();
    q = q.or(`last_contacted_at.is.null,last_contacted_at.lt.${cutoff}`);
  }
  const { data } = await q;
  const matched = (data ?? []) as CampaignContact[];
  const matchedIds = new Set(matched.map((c) => c.id));
  // People added one by one, wherever they are.
  const extraIds = seg.include.filter((id) => !matchedIds.has(id));
  const extra: CampaignContact[] = [];
  for (let i = 0; i < extraIds.length; i += 200) {
    const { data: more } = await supabase.from("contacts").select(COLS).in("id", extraIds.slice(i, i + 200)).is("deleted_at", null);
    extra.push(...((more ?? []) as CampaignContact[]));
  }
  const ex: Excluded = { noEmail: 0, badEmail: 0, optedOut: 0, recent: 0 };
  const { data: opt } = await supabase.from("email_optouts").select("email").limit(100000);
  const out = new Set((opt ?? []).map((o) => o.email as string));
  let recent = new Set<string>();
  if (seg.skipRecentDays > 0) {
    const since = new Date(Date.now() - seg.skipRecentDays * 86400000).toISOString();
    const { data: rec } = await supabase.from("campaign_recipients").select("email").eq("status", "sent").gte("sent_at", since).limit(100000);
    recent = new Set((rec ?? []).map((r) => r.email as string));
  }
  // Someone added by hand is wanted on purpose: the "emailed recently" pause never drops them.
  const handPicked = new Set(seg.include);
  const problemOf = (c: CampaignContact): Candidate["problem"] => {
    const e = (c.email ?? "").trim().toLowerCase();
    if (!e) return "no_email";
    if (c.email_status === "invalid" || c.email_status === "bounced") return "bad_email";
    if (out.has(e)) return "opted_out";
    if (recent.has(e) && !handPicked.has(c.id)) return "recent";
    return "";
  };
  const seen = new Set<string>();
  const people: CampaignContact[] = [];
  const candidates: Candidate[] = [];
  let total = 0;
  for (const c of [...extra, ...matched]) {
    const isMatch = matchedIds.has(c.id);
    const picked = isPicked(seg, c.id, isMatch);
    const problem = problemOf(c);
    if (candidates.length < 600) candidates.push({ id: c.id, name: c.full_name ?? "", company: c.company_name ?? "", email: c.email ?? "", state: c.province ?? "", picked, matched: isMatch, problem });
    if (!picked) continue;
    total++;
    if (problem === "no_email") { ex.noEmail++; continue; }
    if (problem === "bad_email") { ex.badEmail++; continue; }
    if (problem === "opted_out") { ex.optedOut++; continue; }
    if (problem === "recent") { ex.recent++; continue; }
    const e = (c.email ?? "").trim().toLowerCase();
    if (seen.has(e)) continue;
    seen.add(e);
    people.push(c);
  }
  return { people, excluded: ex, total, candidates };
}

export async function previewSegment(raw: unknown) {
  const me = await requireProfile();
  if (!canWrite(me)) return { error: "not allowed" };
  const supabase = await createClient();
  const r = await resolveSegment(supabase, me, raw);
  return { count: r.people.length, total: r.total, excluded: r.excluded, sample: r.people.slice(0, 6).map((p) => ({ name: p.full_name ?? "", company: p.company_name ?? "", email: p.email ?? "" })), candidates: r.candidates, matched: r.candidates.filter((c) => c.matched).length };
}

/** Find people to add to a campaign one by one. */
export async function findRecipients(term: string) {
  const me = await requireProfile();
  if (!canWrite(me)) return [];
  const t = term.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[%,()]/g, " ");
  if (t.length < 2) return [];
  const supabase = await createClient();
  const { data } = await supabase.from("contacts").select("id, full_name, company_name, email, province").is("deleted_at", null).ilike("search_text", `%${t}%`).order("full_name").limit(12);
  return (data ?? []).map((c) => ({ id: c.id as string, name: (c.full_name as string) ?? "", company: (c.company_name as string) ?? "", email: (c.email as string) ?? "", state: (c.province as string) ?? "" }));
}

/** Start a campaign for people ticked in the Contacts list (or everyone in its current filter). */
export async function emailPeople(target: { ids: string[] } | { contactFilter: ContactFilters }) {
  const me = await requireProfile();
  if (!canWrite(me)) return { error: "not allowed" };
  const supabase = await createClient();
  let ids: string[] = [];
  if ("ids" in target) ids = target.ids;
  else {
    const { query } = await applyContactFilters(supabase, supabase.from("contacts").select("id"), target.contactFilter ?? {}, me.id);
    const { data } = await query.limit(MAX_PICKED);
    ids = ((data ?? []) as { id: string }[]).map((r) => r.id);
  }
  const segment = cleanSegment({ ...DEFAULT_SEGMENT, audience: "both", owner: "all", include: ids, pickOnly: true });
  if (!segment.include.length) return { error: "No elegiste a nadie." };
  const { data, error } = await supabase.from("campaigns").insert({ name: `Email to ${segment.include.length} contacts`, subject: "", body: "", segment }).select("id").single();
  if (error) return { error: error.message };
  return { id: data.id as string };
}

export async function createCampaign(templateId?: string, subject?: string, body?: string, name?: string) {
  const me = await requireProfile();
  if (!canWrite(me)) return { error: "not allowed" };
  const supabase = await createClient();
  const { data, error } = await supabase.from("campaigns").insert({ name: name || "New campaign", subject: subject ?? "", body: body ?? "", segment: {} }).select("id").single();
  void templateId;
  if (error) return { error: error.message };
  revalidatePath("/campaigns");
  return { id: data.id as string };
}

export async function saveCampaign(id: string, v: { name: string; subject: string; body: string; segment: unknown }) {
  const me = await requireProfile();
  if (!canWrite(me)) return { error: "not allowed" };
  const supabase = await createClient();
  const { error } = await supabase.from("campaigns").update({ name: v.name.trim() || "Campaign", subject: v.subject, body: v.body, segment: cleanSegment(v.segment) }).eq("id", id).eq("status", "draft");
  return error ? { error: error.message } : { ok: true };
}

export async function deleteCampaign(id: string) {
  const me = await requireProfile();
  if (!canWrite(me)) return { error: "not allowed" };
  const supabase = await createClient();
  const { error } = await supabase.from("campaigns").delete().eq("id", id).eq("status", "draft");
  revalidatePath("/campaigns");
  return error ? { error: error.message } : { ok: true };
}

const varsFor = (c: { first_name?: string | null; last_name?: string | null; full_name?: string | null; company_name?: string | null; city?: string | null; province?: string | null }, me: Profile) => ({
  first: c.first_name, last: c.last_name, full: c.full_name || [c.first_name, c.last_name].filter(Boolean).join(" "), company: c.company_name, city: c.city, state: c.province, me: me.full_name,
});

function compose(me: Profile, route: SendRoute, subject: string, body: string, c: Parameters<typeof varsFor>[0], unsubscribeUrl: string, to: string, files: LinkedFile[] = [], sig: Signature | null = null): OutMail {
  const cfg = mailConfig();
  const v = varsFor(c, me);
  const built = withSignature(buildEmail(renderMerge(body, v), { unsubscribeUrl, address: cfg.address, sender: "Tudela Draws", files }), sig);
  // From the rep's own mailbox the sender is simply the rep; through the shared service it reads "Joe at Tudela Draws".
  const fromName = route.kind === "mailbox" ? me.full_name : `${me.full_name.split(" ")[0]} at Tudela Draws`;
  return { to, subject: renderMerge(subject, v), html: built.html, text: built.text, fromName, replyTo: me.email, unsubscribeUrl, oneClickUrl: unsubscribeUrl.replace("/unsubscribe/", "/api/unsubscribe/") };
}

const NOT_READY = "Connect your Gmail or Outlook first (My account → Email and calendar). Then emails go out from your own address, for free.";
const NO_SEND_RIGHT = "Tu correo está conectado solo para el calendario. Vuelve a conectarlo en Configuración y permite “Enviar correo”.";
const NO_ADDRESS = "The company postal address is missing (MAIL_ADDRESS in the server settings). US law requires it at the bottom of every campaign email, so the owner needs to add it once.";

/** Sends one test copy to the rep's own inbox, filled in with a sample person. */
export async function sendTest(id: string) {
  const me = await requireProfile();
  if (!canWrite(me)) return { error: "not allowed" };
  const supabase = await createClient();
  const { route, needsSendPermission, brokenReason } = await sendRoute(supabase, me.email);
  if (!route) return { error: brokenReason ?? (needsSendPermission ? NO_SEND_RIGHT : NOT_READY) };
  const { data: c } = await supabase.from("campaigns").select("subject, body, segment").eq("id", id).single();
  if (!c) return { error: "No se encontró la campaña." };
  const base = await origin();
  const { files, error: fileError } = await linkAttachments(supabase, cleanSegment(c.segment).attachments, base);
  if (fileError) return { error: fileError };
  const sig = cleanSegment(c.segment).noSignature ? null : await getSignature(supabase, me.id);
  const mail = compose(me, route, `[Test] ${c.subject}`, c.body, { first_name: me.full_name.split(" ")[0], last_name: me.full_name.split(" ").slice(1).join(" "), company_name: "Sample Company", city: "Chicago", province: "IL" }, `${base}/unsubscribe/test`, me.email, files, sig);
  const { results: [r], stopped } = await deliver(route, [mail]);
  return r?.ok ? { ok: true, to: me.email, via: route.kind === "mailbox" ? route.mb.email : undefined } : { error: stopped ?? r?.error ?? "Could not send." };
}

/** Locks the list and queues one row per person. After this the campaign cannot be edited. */
export async function startCampaign(id: string) {
  const me = await requireProfile();
  if (!canWrite(me)) return { error: "not allowed" };
  const supabase = await createClient();
  const { route, needsSendPermission, brokenReason } = await sendRoute(supabase, me.email);
  if (!route) return { error: brokenReason ?? (needsSendPermission ? NO_SEND_RIGHT : NOT_READY) };
  if (!mailConfig().address) return { error: NO_ADDRESS };
  const { data: c } = await supabase.from("campaigns").select("*").eq("id", id).single();
  if (!c || c.status !== "draft") return { error: "Esta campaña ya empezó." };
  const blocks = lintCampaign(c.subject, c.body).filter((l) => l.level === "block");
  if (blocks.length) return { error: blocks[0].en };
  const { error: fileError } = await linkAttachments(supabase, cleanSegment(c.segment).attachments, await origin());
  if (fileError) return { error: fileError };
  const { people } = await resolveSegment(supabase, me, c.segment);
  if (!people.length) return { error: "Nadie cumple estos filtros." };
  const cold = people.filter(isCold).length;
  if (cold > COLD_BATCH) return { error: coldMessage(cold).en };
  const left = Math.max(0, route.cap - (await sentLast24h(supabase, me.id)));
  if (people.length > left) return { error: left < route.cap
    ? `This list has ${people.length} people, but your mailbox can send ${left} more in the next 24 hours (limit ${route.cap} a day, to keep your account safe). Narrow the filters or send tomorrow.`
    : `This list has ${people.length} people, but your mailbox can send ${route.cap} a day (to keep your account safe). Narrow the filters (for example one state) and send the rest tomorrow.` };
  const rows = people.map((p) => ({ campaign_id: id, contact_id: p.id, email: (p.email as string).toLowerCase(), first_name: p.first_name }));
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await supabase.from("campaign_recipients").insert(rows.slice(i, i + 500));
    if (error) return { error: error.message };
  }
  await supabase.from("campaigns").update({ status: "sending" }).eq("id", id);
  revalidatePath("/campaigns");
  return { ok: true, total: rows.length };
}

/** Sends the next group of queued people. The page calls this until nothing is left. */
export async function sendNextBatch(id: string) {
  const me = await requireProfile();
  if (!canWrite(me)) return { error: "not allowed" };
  const supabase = await createClient();
  const { data: c } = await supabase.from("campaigns").select("*").eq("id", id).single();
  if (!c || c.status === "draft") return { error: "La campaña no ha empezado." };
  const { route, needsSendPermission, brokenReason } = await sendRoute(supabase, me.email);
  if (!route) return { error: brokenReason ?? (needsSendPermission ? NO_SEND_RIGHT : NOT_READY) };
  const { data: queue } = await supabase.from("campaign_recipients").select("id, contact_id, email, token").eq("campaign_id", id).eq("status", "queued").limit(route.batch);
  const q = queue ?? [];
  if (!q.length) {
    await supabase.from("campaigns").update({ status: "sent", sent_at: new Date().toISOString() }).eq("id", id);
    revalidatePath("/campaigns");
    return { done: true, sent: 0, failed: 0, left: 0 };
  }
  const ids = q.map((r) => r.contact_id).filter(Boolean) as string[];
  const { data: contacts } = await supabase.from("contacts").select("id, first_name, last_name, full_name, company_id, company_name, city, province, email, email_status").in("id", ids);
  const byId = new Map((contacts ?? []).map((x) => [x.id as string, x]));
  const base = await origin();
  const { files, error: fileError } = await linkAttachments(supabase, cleanSegment(c.segment).attachments, base);
  if (fileError) return { error: fileError };
  const sig = cleanSegment(c.segment).noSignature ? null : await getSignature(supabase, me.id);
  const mails: OutMail[] = []; const sendRows: typeof q = [];
  for (const r of q) {
    const ct = byId.get(r.contact_id as string);
    // Last check right before sending: the address may have changed or been marked bad since the list was made.
    if (!ct || (ct.email ?? "").toLowerCase() !== r.email || ct.email_status === "invalid" || ct.email_status === "bounced") {
      await supabase.from("campaign_recipients").update({ status: "skipped", error: "address changed or no longer valid" }).eq("id", r.id);
      continue;
    }
    mails.push(compose(me, route, c.subject, c.body, ct, `${base}/unsubscribe/${r.token}`, r.email, files, sig));
    sendRows.push(r);
  }
  const { results, stopped } = mails.length ? await deliver(route, mails) : { results: [] as ({ ok: boolean; error?: string } | null)[], stopped: undefined };
  const now = new Date().toISOString();
  let sent = 0, failed = 0;
  const acts: { type: string; subject: string; contact_id: string; company_id: string | null; owner_id: string; body: string }[] = [];
  for (let i = 0; i < sendRows.length; i++) {
    const r = results[i], row = sendRows[i];
    if (!r) continue; // not tried: stays queued
    if (r.ok) { sent++; await supabase.from("campaign_recipients").update({ status: "sent", sent_at: now, error: null }).eq("id", row.id); if (row.contact_id) acts.push({ type: "email", subject: `Campaign: ${c.name}`, contact_id: row.contact_id as string, company_id: (byId.get(row.contact_id as string)?.company_id as string | null) ?? null, owner_id: me.id, body: `Sent: ${c.subject}` }); }
    else { failed++; await supabase.from("campaign_recipients").update({ status: "failed", error: (r.error ?? "unknown").slice(0, 300) }).eq("id", row.id); }
  }
  // Every campaign email shows on the contact and its company. If the write fails, say so instead of losing it.
  let logError: string | undefined;
  if (acts.length) { const { error } = await supabase.from("activities").insert(acts); if (error) logError = error.message; }
  const { count } = await supabase.from("campaign_recipients").select("id", { count: "exact", head: true }).eq("campaign_id", id).eq("status", "queued");
  if (!count) { await supabase.from("campaigns").update({ status: "sent", sent_at: now }).eq("id", id); revalidatePath("/campaigns"); }
  return { done: !count, sent, failed, left: count ?? 0, pauseMs: count ? PACE_MS : 0, stopped, logError, firstError: failed ? results.find((r) => r && !r.ok)?.error : undefined };
}

export async function saveTemplate(name: string, category: string, subject: string, body: string) {
  const me = await requireProfile();
  if (!canWrite(me)) return { error: "not allowed" };
  if (!name.trim()) return { error: "Ponle un nombre a la plantilla." };
  const supabase = await createClient();
  const { error } = await supabase.from("campaign_templates").insert({ name: name.trim(), category: category || "general", subject, body });
  return error ? { error: error.message } : { ok: true };
}

/** Ready-made + saved templates, for the contact page's email (same list as the Email tab). */
export async function listEmailTemplates(lang: "en" | "it"): Promise<TemplateChoice[]> {
  await requireProfile();
  const supabase = await createClient();
  const { data } = await supabase.from("campaign_templates").select("id, name, subject, body").order("name");
  return templateChoices(lang, (data ?? []).map((t) => ({ id: t.id as string, name: t.name as string, subject: (t.subject as string) ?? "", body: (t.body as string) ?? "" })));
}

export async function deleteTemplate(id: string) {
  const me = await requireProfile();
  if (!canWrite(me)) return { error: "not allowed" };
  const supabase = await createClient();
  const { error } = await supabase.from("campaign_templates").delete().eq("id", id);
  return error ? { error: error.message } : { ok: true };
}

export type { Segment };
