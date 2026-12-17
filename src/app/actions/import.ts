"use server";

import { revalidatePath } from "next/cache";
import { editionLabel } from "@/lib/show-series";
import { createClient } from "@/lib/supabase/server";
import { canWrite, isManager, requireProfile } from "@/lib/session";
import { checkEmails } from "@/lib/email-check.server";
import { scanBounceText, type EmailCheck } from "@/lib/email-check";
import { headerSignature, type ImportField } from "@/lib/column-mapping";
import { companyKey } from "@/lib/normalize";
import { isRoleInbox } from "@/lib/dedupe";
import { showTag } from "@/lib/shows";
import { checkFlags, classify, isEmptyRow, rowToDraft, summarize, type ContactDraft, type ExistingContact, type FieldChange, type ReviewRow } from "@/lib/import-pipeline";
import { ensureCompany } from "./contacts";

const MAX_ROWS = 5000;
const CACHE_DAYS = 90;

export async function getSavedMapping(headers: string[]): Promise<ImportField[] | null> {
  const me = await requireProfile();
  const supabase = await createClient();
  const { data } = await supabase.from("import_mappings").select("mapping").eq("owner_id", me.id).eq("header_signature", headerSignature(headers)).maybeSingle();
  return (data?.mapping as ImportField[]) ?? null;
}

/** Load every contact once, in pages, with just the columns matching needs. */
async function loadExisting(supabase: Awaited<ReturnType<typeof createClient>>): Promise<ExistingContact[]> {
  const out: ExistingContact[] = [];
  const cols = "id, first_name, last_name, email, email_personal, phone, mobile, linkedin_url, company_name, owner_id, job_title, channel, status, relationship, buying_role, city, province, lead_source, next_step, next_step_at, last_contacted_at, profiles!contacts_owner_id_fkey(full_name)";
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from("contacts").select(cols).is("deleted_at", null).range(from, from + 999);
    if (error) throw new Error(error.message);
    for (const c of data ?? []) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const row = c as any;
      out.push({ ...row, company_key: companyKey(row.company_name), owner_name: row.profiles?.full_name ?? null, last_contacted_at: row.last_contacted_at?.slice(0, 10) ?? null });
    }
    if (!data || data.length < 1000) break;
  }
  return out;
}

/** Email checks with a 90-day cache, so the same address is never checked twice in a row. */
async function checkWithCache(supabase: Awaited<ReturnType<typeof createClient>>, emails: string[]): Promise<Map<string, EmailCheck>> {
  const uniq = Array.from(new Set(emails.filter(Boolean)));
  const result = new Map<string, EmailCheck>();
  const since = new Date(Date.now() - CACHE_DAYS * 86400000).toISOString();
  for (let i = 0; i < uniq.length; i += 500) {
    const { data } = await supabase.from("email_checks").select("*").in("email", uniq.slice(i, i + 500)).gte("checked_at", since);
    for (const r of data ?? []) result.set(r.email, { email: r.email, status: r.status, reason: r.reason, suggestion: r.suggestion ?? undefined });
  }
  const fresh = await checkEmails(uniq.filter((e) => !result.has(e)));
  const rows = [...fresh.values()].filter((c) => c.status !== "unchecked").map((c) => ({ email: c.email, status: c.status, reason: c.reason, suggestion: c.suggestion ?? null, checked_at: new Date().toISOString() }));
  for (let i = 0; i < rows.length; i += 500) await supabase.from("email_checks").upsert(rows.slice(i, i + 500));
  fresh.forEach((v, k) => result.set(k, v));
  return result;
}

export interface AnalyzeInput {
  fileName: string;
  headers: string[];
  rows: unknown[][];
  mapping: ImportField[];
}

export async function analyzeImport(input: AnalyzeInput): Promise<{ review: ReviewRow[]; summary: ReturnType<typeof summarize>; truncated: boolean } | { error: string }> {
  const me = await requireProfile();
  if (!canWrite(me)) return { error: "read only" };
  const supabase = await createClient();

  await supabase.from("import_mappings").upsert({ owner_id: me.id, header_signature: headerSignature(input.headers), mapping: input.mapping, updated_at: new Date().toISOString() });

  const truncated = input.rows.length > MAX_ROWS;
  const drafts = input.rows
    .slice(0, MAX_ROWS)
    .map((r, i) => ({ r, n: i + 2 }))
    .filter(({ r }) => !isEmptyRow(r))
    .map(({ r, n }) => rowToDraft(r, input.headers, input.mapping, n));

  const [existing, emailChecks] = await Promise.all([
    loadExisting(supabase),
    checkWithCache(supabase, drafts.map((d) => d.email ?? "")),
  ]);
  const review = classify(drafts, existing, { currentUserId: me.id, canEditOthers: isManager(me), emailChecks });
  return { review, summary: summarize(review), truncated };
}

export type Decision =
  | { action: "create"; draft: ContactDraft; email?: EmailCheck }
  | { action: "update"; matchId: string; changes: FieldChange[]; draft: ContactDraft; email?: EmailCheck }
  | { action: "claim"; matchId: string; ownerId: string; draft: ContactDraft };

export interface CommitInput {
  fileName: string;
  headers: string[];
  mapping: ImportField[];
  decisions: Decision[];
  stats: Record<string, number>;
  /** "consumer" = individual e-commerce customers, kept apart from the reps' company contacts. */
  audience?: "business" | "consumer";
  /** Tags added to every new contact of this file (e.g. "vegan, mia"). */
  extraTags?: string[];
  /** Managers/admins importing a rep's file: the rep's user id, or a sales seat key when the rep has no login yet. */
  forOwnerId?: string;
  forSeatKey?: string;
  /** Where these contacts came from, chosen before importing; saved on every new contact. */
  origin?: ImportOrigin;
}

export type ImportOrigin =
  | { kind: "clients" }
  | { kind: "trip"; name: string }
  | { kind: "show"; showId?: string; showName: string; year: number }
  | { kind: "list"; name: string };


export async function commitImport(input: CommitInput): Promise<{ batchId?: string; created: number; updated: number; claimed: number; errors: { row: number; message: string }[] }> {
  const me = await requireProfile();
  const supabase = await createClient();
  const errors: { row: number; message: string }[] = [];
  if (!canWrite(me)) return { created: 0, updated: 0, claimed: 0, errors: [{ row: 0, message: "read only" }] };

  const { data: batch, error: bErr } = await supabase
    .from("import_batches")
    .insert({ owner_id: me.id, file_name: input.fileName, header_signature: headerSignature(input.headers), mapping: input.mapping, stats: input.stats })
    .select("id")
    .single();
  if (bErr || !batch) return { created: 0, updated: 0, claimed: 0, errors: [{ row: 0, message: bErr?.message ?? "batch" }] };

  // Whose contacts these are. A rep without a login yet: owned by me until they join, then handed over (claim_sales_seat).
  const onBehalf = isManager(me) && (input.forOwnerId || input.forSeatKey) && input.forOwnerId !== me.id;
  const ownerId = onBehalf && input.forOwnerId ? input.forOwnerId : me.id;
  const seatCustom: Record<string, unknown> = onBehalf && input.forSeatKey && !input.forOwnerId ? { sales_manager: input.forSeatKey, seat_pending: true } : {};

  const companyCache = new Map<string, string | null>();
  const companyFor = async (d: ContactDraft) => {
    if (!d.company_name) return null;
    const key = companyKey(d.company_name);
    if (!companyCache.has(key)) {
      try {
        companyCache.set(key, await ensureCompany(supabase, d.company_name, ownerId, { ...(Object.keys(seatCustom).length ? { custom: seatCustom } : {}), vat_number: d.vat_number, website: d.website, channel: d.channel, city: d.city, province: d.province, address: d.address }));
      } catch (e) {
        errors.push({ row: d.row, message: (e as Error).message });
        companyCache.set(key, null);
      }
    }
    return companyCache.get(key) ?? null;
  };

  const createdIds: string[] = [];
  const updatedIds: string[] = [];
  const previous: Record<string, Record<string, unknown>> = {};
  const notes: { contact_id: string; company_id: string | null; body: string | null; type: string; at: string | null }[] = [];
  const noteFor = (contactId: string, companyId: string | null, d: ContactDraft) => {
    // The rep's last contact (call/visit/email on a date) becomes a logged activity with their note.
    if (d.last_contact_type || d.notes) notes.push({ contact_id: contactId, company_id: companyId, body: d.notes, type: d.last_contact_type ?? "note", at: d.last_contacted_at });
  };
  let claimed = 0;
  const source = (row: number) => `Import: ${input.fileName}, ${me.full_name}, riga ${row}`;
  // Where the contacts came from. A show: check it is a real show, take its name and year.
  const o = input.origin;
  let originShow: { id: string; name: string; year: number } | null = null;
  if (o?.kind === "show" && o.showId) {
    const { data: sh } = await supabase.from("trade_shows").select("id, name, starts_on").eq("id", o.showId).maybeSingle();
    if (sh) originShow = { id: sh.id, name: sh.name, year: Number(String(sh.starts_on).slice(0, 4)) || o.year };
  }
  const originTags = !o ? [] : o.kind === "show" ? [showTag(originShow?.name ?? o.showName, originShow?.year ?? o.year)] : o.kind === "trip" && o.name.trim() ? [`trip: ${o.name.trim().toLowerCase().slice(0, 40)}`] : o.kind === "list" && o.name.trim() ? [o.name.trim().toLowerCase().slice(0, 40)] : [];
  const originSource = !o ? null : o.kind === "show" ? "trade_fair" : o.kind === "trip" ? "trip" : o.kind === "clients" ? "existing_customer" : null;
  const originDetail = !o ? null : o.kind === "show" ? editionLabel({ name: originShow?.name ?? o.showName, starts_on: `${originShow?.year ?? o.year}-01-01` }) : o.kind === "trip" ? `Trip: ${o.name.trim()}` : o.kind === "clients" ? "My own clients" : o.name.trim() || null;

  for (const d of input.decisions) {
    const draft = d.draft;
    try {
      if (d.action === "create") {
        const companyId = await companyFor(draft);
        // Never guess: a field that wasn't read for sure was left empty; the contact is flagged to check.
        const emailBad = d.email?.reason === "syntax";
        const flags = checkFlags(draft, emailBad);
        const needsCheck = Object.keys(flags).length > 0;
        const custom = { ...draft.custom, ...seatCustom, ...(originDetail ? { origin: originDetail } : {}), ...(needsCheck ? { card: { flags, raw: draft.custom["Text read"] ?? "", source: "import", file: input.fileName } } : {}) };
        if (emailBad) draft.email = null;
        const row = {
            first_name: draft.first_name,
            last_name: draft.last_name,
            email: draft.email,
            email_status: d.email?.status ?? (draft.email ? "unchecked" : "unchecked"),
            email_reason: d.email?.reason ?? null,
            email_checked_at: d.email ? new Date().toISOString() : null,
            email_personal: draft.email_personal,
            phone: draft.phone,
            mobile: draft.mobile,
            linkedin_url: draft.linkedin_url,
            job_title: draft.job_title,
            company_id: companyId,
            company_name: companyId ? undefined : draft.company_name,
            channel: draft.channel,
            status: draft.status ?? (input.audience === "consumer" ? "lead" : "prospect"),
            audience: input.audience === "consumer" ? "consumer" : "business",
            relationship: draft.relationship,
            buying_role: draft.buying_role,
            city: draft.city,
            province: draft.province,
            tags: Array.from(new Set([...draft.tags, ...(input.extraTags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean).slice(0, 12), ...originTags, ...(needsCheck ? ["check-card"] : []), ...(input.audience === "consumer" ? ["e-commerce"] : [])])),
            lead_source: originSource ?? draft.lead_source ?? (input.audience === "consumer" ? "inbound" : "spreadsheet_import"),
            trade_show_id: originShow?.id ?? null,
            last_contacted_at: draft.last_contacted_at,
            next_step: draft.next_step,
            next_step_at: draft.next_step_at,
            custom,
            owner_id: ownerId,
            import_batch_id: batch.id,
            source_detail: source(draft.row),
          };
        let { data, error } = await supabase.from("contacts").insert(row).select("id").single();
        // Colleagues sharing a team inbox (sales@...): the second one keeps it as a team email.
        if (error?.code === "23505" && draft.email && isRoleInbox(draft.email)) {
          ({ data, error } = await supabase.from("contacts").insert({ ...row, email: null, email_status: "unchecked", custom: { ...custom, team_email: draft.email } }).select("id").single());
        }
        if (error || !data) throw new Error(error?.code === "23505" ? "email already in CRM" : error?.message ?? "insert");
        createdIds.push(data.id);
        noteFor(data.id, companyId, draft);
      } else if (d.action === "update") {
        const patch: Record<string, unknown> = {};
        for (const ch of d.changes) patch[ch.field] = ch.to;
        if (patch.email) {
          patch.email_status = d.email?.status ?? "unchecked";
          patch.email_reason = d.email?.reason ?? null;
        }
        if (Object.keys(patch).length) {
          const { data: before } = await supabase.from("contacts").select(Object.keys(patch).join(",")).eq("id", d.matchId).single();
          const { error } = await supabase.from("contacts").update(patch).eq("id", d.matchId);
          if (error) throw new Error(error.message);
          previous[d.matchId] = before as unknown as Record<string, unknown>;
          updatedIds.push(d.matchId);
        }
        noteFor(d.matchId, null, draft);
      } else if (d.action === "claim") {
        await supabase.from("contact_known_by").upsert({ contact_id: d.matchId, user_id: me.id }, { ignoreDuplicates: true });
        await supabase.from("ownership_conflicts").upsert(
          { contact_id: d.matchId, claimed_by: me.id, current_owner: d.ownerId, import_batch_id: batch.id },
          { onConflict: "contact_id,claimed_by", ignoreDuplicates: true },
        );
        claimed++;
      }
    } catch (e) {
      errors.push({ row: draft.row, message: (e as Error).message });
    }
  }

  // Spreadsheet notes become private entries on the contact's timeline, dated on the rep's last contact when known.
  const subject = `Import: ${input.fileName}`;
  for (let i = 0; i < notes.length; i += 500) {
    // Activities can only be inserted as myself; a manager then hands them to the rep.
    const { data: acts, error } = await supabase
      .from("activities")
      .insert(
        notes.slice(i, i + 500).map((n) => ({
          type: n.type, subject, body: n.body, private: true, contact_id: n.contact_id, company_id: n.company_id, owner_id: me.id,
          occurred_at: n.at ? `${n.at}T12:00:00Z` : new Date().toISOString(),
        })),
      )
      .select("id");
    if (error) errors.push({ row: 0, message: `notes: ${error.message}` });
    else if (ownerId !== me.id && acts?.length) {
      const { error: e2 } = await supabase.from("activities").update({ owner_id: ownerId }).in("id", acts.map((a) => a.id));
      if (e2) errors.push({ row: 0, message: `notes owner: ${e2.message}` });
    }
  }

  await supabase
    .from("import_batches")
    .update({ created_contact_ids: createdIds, updated_contact_ids: updatedIds, previous_values: previous, stats: { ...input.stats, created: createdIds.length, updated: updatedIds.length, claimed, errors: errors.length } })
    .eq("id", batch.id);

  revalidatePath("/", "layout");
  return { batchId: batch.id, created: createdIds.length, updated: updatedIds.length, claimed, errors };
}

/** Undo an import within 7 days: archive the contacts it created and restore the fields it changed. */
export async function undoImport(batchId: string): Promise<{ ok?: boolean; error?: string }> {
  await requireProfile();
  const supabase = await createClient();
  const { data: b } = await supabase.from("import_batches").select("*").eq("id", batchId).single();
  if (!b) return { error: "not found" };
  if (b.status === "undone") return { ok: true };
  if (Date.now() - Date.parse(b.created_at) > 7 * 86400000) return { error: "older than 7 days" };
  if (b.created_contact_ids.length) {
    await supabase.from("contacts").update({ deleted_at: new Date().toISOString() }).in("id", b.created_contact_ids);
  }
  for (const [id, values] of Object.entries(b.previous_values as Record<string, Record<string, unknown>>)) {
    await supabase.from("contacts").update(values).eq("id", id);
  }
  // Restaurant-lead imports (menu search tool) also add companies and change menu facts on existing ones.
  const stats = (b.stats ?? {}) as { company_ids?: string[]; company_prev?: Record<string, unknown> };
  const companyIds = stats.company_ids ?? [];
  for (let i = 0; i < companyIds.length; i += 200) {
    await supabase.from("companies").update({ deleted_at: new Date().toISOString() }).in("id", companyIds.slice(i, i + 200));
  }
  for (const [id, custom] of Object.entries(stats.company_prev ?? {})) await supabase.from("companies").update({ custom }).eq("id", id);
  await supabase.from("ownership_conflicts").delete().eq("import_batch_id", batchId).eq("status", "open");
  await supabase.from("import_batches").update({ status: "undone", undone_at: new Date().toISOString() }).eq("id", batchId);
  revalidatePath("/", "layout");
  return { ok: true };
}

/**
 * Bounce scan: mark bounced addresses, and raise a job change alert when an
 * auto-reply says the person left the company.
 */
export async function scanBounces(text: string): Promise<{ bounced: number; left: number; unknown: string[] }> {
  const me = await requireProfile();
  const supabase = await createClient();
  const own = (process.env.OWN_EMAIL_DOMAINS ?? "").split(",").map((d) => d.trim()).filter(Boolean);
  const { bounced, leftCompany } = scanBounceText(text, own);
  const unknown: string[] = [];
  let b = 0, l = 0;
  for (const email of bounced) {
    await supabase.from("email_checks").upsert({ email, status: "bounced", reason: "bounced", checked_at: new Date().toISOString() });
    const { data } = await supabase.rpc("mark_email_bounced", { p_email: email });
    if (data?.length) {
      b++;
      // A bounce from a known person's work address often means they left: let the owner confirm.
      await supabase.from("job_change_alerts").insert({ contact_id: data[0].id, source: "bounce", detail: `${email}: ${me.full_name} — bounce`, confidence: "medium" });
    } else unknown.push(email);
  }
  for (const email of leftCompany) {
    const { data } = await supabase.from("contacts").select("id").eq("email", email).is("deleted_at", null);
    if (data?.length) {
      l++;
      await supabase.from("job_change_alerts").insert({ contact_id: data[0].id, source: "auto_reply", detail: `${email}: respuesta automática "ya no trabaja aquí"`, confidence: "high" });
    } else unknown.push(email);
  }
  revalidatePath("/", "layout");
  return { bounced: b, left: l, unknown };
}
