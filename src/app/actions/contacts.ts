"use server";

import { revalidatePath } from "next/cache";
import { showTag } from "@/lib/shows";
import { createClient } from "@/lib/supabase/server";
import { getLang, isManager, requireProfile, getTz } from "@/lib/session";
import { checkEmails } from "@/lib/email-check.server";
import { companyKey, normalizeCompanyName, normalizeDomain, tidyWebsite, normalizeEmails, normalizeLinkedIn, normalizePhone, normalizeProvince, properCase } from "@/lib/normalize";
import { CHANNELS, CONTACT_STATUSES, RELATIONSHIPS, BUYING_ROLES } from "@/lib/picklists";
import { addDays, localDate } from "@/lib/dates";
import { whenToIso } from "@/lib/when";
import { sampleFollowUpDate, sampleTaskTitle, isSampleTask } from "@/lib/sample-follow-up";
import { isAutoActivity, isScheduledEntry } from "@/lib/invite-log";
import { editDistance, isFreeMail } from "@/lib/card-parse";
import { areaFor, internationalPhone, normalizeCountry } from "@/lib/countries";

type Supa = Awaited<ReturnType<typeof createClient>>;

const pick = (list: { value: string }[], v: FormDataEntryValue | null) => {
  const s = v ? String(v) : "";
  return list.some((o) => o.value === s) ? s : null;
};
const str = (v: FormDataEntryValue | null) => {
  const s = v == null ? "" : String(v).trim();
  return s ? s : null;
};

/** Find a company by name (ignoring legal form and accents) or create it. */
export async function ensureCompany(supabase: Supa, name: string, ownerId: string, extra: Record<string, unknown> = {}): Promise<string | null> {
  const display = normalizeCompanyName(name);
  if (!display) return null;
  // Websites always saved the same way ("www.example.com"), whatever was typed or imported.
  if ("website" in extra) {
    const w = tidyWebsite(extra.website);
    extra = { ...extra, website: w || null, ...(w && !extra.domain ? { domain: normalizeDomain(w) } : {}) };
  }
  const key = companyKey(display);
  const { data: candidates } = await supabase.from("companies").select("id, name").ilike("name_key", `%${key.split(" ")[0]}%`).limit(50);
  const hit = candidates?.find((c) => companyKey(c.name) === key);
  if (hit) return hit.id;
  const { data, error } = await supabase.from("companies").insert({ name: display, owner_id: ownerId, ...extra }).select("id").single();
  if (error) {
    // VAT already used by another company: link to that one instead.
    if (error.code === "23505" && extra.vat_number) {
      const { data: byVat } = await supabase.from("companies").select("id").eq("vat_number", extra.vat_number as string).maybeSingle();
      return byVat?.id ?? null;
    }
    throw new Error(error.message);
  }
  return data.id;
}

export interface SimilarContact {
  id: string;
  full_name: string;
  company_name: string | null;
  email: string | null;
  owner_name: string;
  reason: string;
}

export async function findSimilar(first: string, last: string, email: string, phone: string): Promise<SimilarContact[]> {
  const supabase = await createClient();
  const p = phone ? normalizePhone(phone).value : null;
  const { data } = await supabase.rpc("find_similar_contacts", {
    p_first: properCase(first),
    p_last: properCase(last),
    p_email: email ? email.trim().toLowerCase() : null,
    p_phone: p,
  });
  return (data ?? []) as SimilarContact[];
}

export interface CompanyHit { id: string; name: string; city: string | null; province: string | null; channel: string | null; contacts: number; website?: string | null }

/** Companies for the picker in the New contact form: matches by name, most used first. */
export async function searchCompanies(q: string): Promise<CompanyHit[]> {
  await requireProfile();
  const supabase = await createClient();
  const term = q.trim().replace(/[%,()]/g, " ");
  let query = supabase.from("companies").select("id, name, city, province, channel, website, contacts(count)").is("deleted_at", null).limit(8);
  query = term ? query.ilike("name", `%${term}%`).order("name") : query.order("updated_at", { ascending: false });
  const { data } = await query;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (data ?? []).map((c: any) => ({ id: c.id, name: c.name, city: c.city, province: c.province, channel: c.channel, website: c.website ?? null, contacts: c.contacts?.[0]?.count ?? 0 }));
}

/**
 * The company a scanned card belongs to, if it is already in the CRM: same web
 * domain (from the website or the email), else the same name ignoring "Inc.",
 * "LLC", spacing and a letter or two misread by the scanner. Null means new.
 */
export async function matchCompany(name: string, domainOrEmail: string): Promise<CompanyHit | null> {
  await requireProfile();
  const supabase = await createClient();
  const cols = "id, name, city, province, channel, domain, website, name_key, contacts(count)";
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const hit = (c: any): CompanyHit => ({ id: c.id, name: c.name, city: c.city, province: c.province, channel: c.channel, website: c.website ?? null, contacts: c.contacts?.[0]?.count ?? 0 });
  const domain = normalizeDomain(domainOrEmail);
  if (domain.includes(".") && !isFreeMail(domain)) {
    const { data } = await supabase.from("companies").select(cols).is("deleted_at", null).or(`domain.eq.${domain},website.ilike.%${domain.replace(/[%,()]/g, "")}%`).limit(5);
    const same = (data ?? []).find((c: { domain: string | null; website: string | null }) => c.domain === domain || normalizeDomain(c.website ?? "") === domain);
    if (same) return hit(same);
  }
  const key = companyKey(name);
  if (key.length < 3) return null;
  const squash = (s: string) => s.replace(/[^a-z0-9]/g, "");
  const k = squash(key);
  // Candidates share a word of 3+ letters with the scanned name.
  const words = key.split(" ").filter((w) => w.length >= 3).slice(0, 3);
  if (!words.length) return null;
  const { data } = await supabase.from("companies").select(cols).is("deleted_at", null).or(words.map((w) => `name_key.ilike.%${w.replace(/[%,()]/g, "")}%`).join(",")).limit(60);
  let best: { c: unknown; d: number } | null = null;
  for (const c of (data ?? []) as { name: string }[]) {
    const ck = squash(companyKey(c.name));
    if (!ck) continue;
    const d = ck === k ? 0 : editDistance(ck, k, 2);
    const allowed = Math.min(2, Math.floor(Math.max(ck.length, k.length) / 6));
    if (d <= allowed && (!best || d < best.d)) best = { c, d };
  }
  return best ? hit(best.c) : null;
}

export async function quickAddContact(form: FormData): Promise<{ id?: string; error?: string }> {
  const me = await requireProfile();
  const supabase = await createClient();
  const first = properCase(form.get("first_name"));
  const last = properCase(form.get("last_name"));
  if (!first && !last) return { error: "name" };
  const { primary: email } = normalizeEmails(form.get("email"));
  // Outside the US: no US state, and numbers dialled at home get the country's code (+34, +39...).
  const country = normalizeCountry(form.get("country"));
  const phone = normalizePhone(internationalPhone(String(form.get("phone") ?? ""), country));
  const isMobile = form.get("phone_kind") === "mobile" || /^\+393/.test(phone.value);
  const phone2 = normalizePhone(internationalPhone(String(form.get("phone2") ?? ""), country));
  // From a scanned business card: fields the scanner was unsure of, kept until someone checks them.
  let cardFlags: Record<string, string> = {};
  try { cardFlags = JSON.parse(String(form.get("card_flags") ?? "{}")) ?? {}; } catch {}
  const cardRaw = str(form.get("card_raw"));
  // Which boxes came from a suggestion, and from where (CRM, email, company website, Apollo.io).
  let filledFrom: Record<string, string> | null = null;
  try { const f = JSON.parse(String(form.get("filled_from") ?? "null")); if (f && typeof f === "object") filledFrom = Object.fromEntries(Object.entries(f).filter(([k, v]) => /^[a-z_]{2,20}$/.test(k) && ["crm", "email", "website", "apollo"].includes(String(v))).slice(0, 15)) as Record<string, string>; } catch {}
  // A show badge QR code that held only a link or a badge number.
  let badge: { url?: string; code?: string } | null = null;
  try {
    const b = JSON.parse(String(form.get("badge") ?? "null"));
    const url = typeof b?.url === "string" && /^https?:\/\//i.test(b.url) ? b.url.slice(0, 500) : "";
    const code = typeof b?.code === "string" ? b.code.slice(0, 200) : "";
    if (url || code) badge = { ...(url ? { url } : {}), ...(code ? { code } : {}) };
  } catch {}
  const needsCheck = Object.keys(cardFlags).length > 0;
  const state = areaFor(country, country === "PE" ? normalizeProvince(form.get("province")) : null);
  const city = properCase(form.get("city")) || null;
  const showId = str(form.get("trade_show_id"));
  // Met at a show: tag the person with the show and its year ("iddba 2026"), like imports do.
  let showYearTag: string | null = null;
  if (showId) {
    const { data: sh } = await supabase.from("trade_shows").select("name, starts_on").eq("id", showId).maybeSingle();
    if (sh?.starts_on) showYearTag = showTag(String(sh.name), Number(String(sh.starts_on).slice(0, 4)));
  }
  // The company's website, as "www.example.com".
  const website = tidyWebsite(form.get("website")) || null;
  const domain = website ? normalizeDomain(website) : "";
  try {
    const pickedId = str(form.get("company_id"));
    const companyId = pickedId
      ? pickedId
      : str(form.get("company"))
      ? await ensureCompany(supabase, String(form.get("company")), me.id, { channel: pick(CHANNELS, form.get("channel")), city, province: state, country, website, domain: website ? domain : null })
      : null;
    // No state typed: take the account's, so the person lands in the right rep's territory.
    let province = state;
    if (!province && companyId && country === "PE") {
      const { data: co } = await supabase.from("companies").select("province").eq("id", companyId).single();
      province = co?.province ?? null;
    }
    // An existing company without a website gets this one (only where this person may edit the company).
    if (companyId && website) await supabase.from("companies").update({ website, domain }).eq("id", companyId).is("website", null);
    let emailStatus = "unchecked", emailReason: string | null = null;
    if (email) {
      const c = (await checkEmails([email])).get(email);
      if (c) {
        emailStatus = c.status;
        emailReason = c.reason;
      }
    }
    const { data, error } = await supabase
      .from("contacts")
      .insert({
        first_name: first,
        last_name: last,
        email: email || null,
        email_status: emailStatus,
        email_reason: emailReason,
        email_checked_at: email ? new Date().toISOString() : null,
        phone: phone.value && !isMobile ? phone.value : phone2.value || null,
        mobile: phone.value && isMobile ? phone.value : null,
        tags: [...(needsCheck ? ["check-card"] : []), ...(showYearTag ? [showYearTag] : [])],
        custom: { ...(cardRaw ? { card: { flags: cardFlags, raw: cardRaw.slice(0, 2000), scanned_at: new Date().toISOString() } } : {}), ...(badge ? { badge } : {}), ...(website ? { website } : {}), ...(country !== "PE" ? { country } : {}), ...(filledFrom ? { filled_from: filledFrom } : {}) },
        linkedin_url: normalizeLinkedIn(form.get("linkedin_url")) || null,
        company_id: companyId,
        channel: pick(CHANNELS, form.get("channel")),
        status: pick(CONTACT_STATUSES, form.get("status")) ?? "prospect",
        relationship: pick(RELATIONSHIPS, form.get("relationship")),
        buying_role: pick(BUYING_ROLES, form.get("buying_role")),
        job_title: str(form.get("job_title")),
        city,
        province,
        trade_show_id: showId,
        lead_source: showId ? "trade_fair" : str(form.get("lead_source")),
        next_step: str(form.get("next_step")),
        next_step_at: str(form.get("next_step_at")),
        owner_id: me.id,
        source_detail: showId ? "Trade show capture" : cardRaw ? "Business card scan" : "Quick add",
      })
      .select("id")
      .single();
    if (error) return { error: error.code === "23505" ? "duplicate_email" : error.message };
    // What was said at the booth or on the call: kept on the timeline as a team-visible note.
    const note = str(form.get("note"));
    if (note) await supabase.from("activities").insert({ type: showId ? "trade_show" : "note", body: note, contact_id: data.id, company_id: companyId, owner_id: me.id });
    if (showId) revalidatePath(`/shows/${showId}`);
    revalidatePath("/");
    revalidatePath("/contacts");
    return { id: data.id };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function updateContact(id: string, form: FormData) {
  const me = await requireProfile();
  const supabase = await createClient();
  const { primary: email } = normalizeEmails(form.get("email"));
  const { data: before } = await supabase.from("contacts").select("email, company_name, company_id, custom").eq("id", id).single();
  const patch: Record<string, unknown> = {
    first_name: properCase(form.get("first_name")),
    last_name: properCase(form.get("last_name")),
    email: email || null,
    email_personal: normalizeEmails(form.get("email_personal")).primary || null,
    phone: normalizePhone(internationalPhone(String(form.get("phone") ?? ""), normalizeCountry(form.get("country")))).value || null,
    mobile: normalizePhone(internationalPhone(String(form.get("mobile") ?? ""), normalizeCountry(form.get("country")))).value || null,
    linkedin_url: normalizeLinkedIn(form.get("linkedin_url")) || null,
    job_title: str(form.get("job_title")),
    channel: pick(CHANNELS, form.get("channel")),
    status: pick(CONTACT_STATUSES, form.get("status")) ?? "prospect",
    relationship: pick(RELATIONSHIPS, form.get("relationship")),
    buying_role: pick(BUYING_ROLES, form.get("buying_role")),
    city: str(form.get("city")) ? properCase(form.get("city")) : null,
    province: areaFor(normalizeCountry(form.get("country")), normalizeProvince(form.get("province"))),
    tags: String(form.get("tags") ?? "").split(",").map((s) => s.trim()).filter(Boolean),
    next_step: str(form.get("next_step")),
    next_step_at: str(form.get("next_step_at")),
    do_not_contact: form.get("do_not_contact") === "on",
  };
  // Birthday (for the loyalty birthday WhatsApp): only written when the form has the field.
  if (form.has("birthday")) patch.birthday = /^\d{4}-\d{2}-\d{2}$/.test(String(form.get("birthday"))) ? String(form.get("birthday")) : null;
  // Picklists that can also be changed with one tap at the top of the page: write them only when they
  // were changed in this form, so an older value on screen never undoes a newer one-tap change.
  for (const k of ["status", "relationship", "buying_role"] as const) {
    if (form.has(`orig_${k}`) && String(form.get(k) ?? "") === String(form.get(`orig_${k}`) ?? "")) delete patch[k];
  }
  // The country lives with the contact's other extra details; "US" is the default and is not stored.
  if (form.has("country")) {
    const rest = { ...((before?.custom ?? {}) as Record<string, unknown>) };
    delete rest.country;
    const country = normalizeCountry(form.get("country"));
    patch.custom = country === "PE" ? rest : { ...rest, country };
  }
  // Instagram handle (for B2C and shop buyers): kept as "name" without @ or the full link.
  if (form.has("instagram")) {
    const rest = { ...((patch.custom ?? before?.custom ?? {}) as Record<string, unknown>) };
    const ig = String(form.get("instagram") ?? "").trim().replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").replace(/^@/, "").replace(/[/?].*$/, "");
    if (/^[A-Za-z0-9._]{1,30}$/.test(ig)) rest.instagram = ig; else delete rest.instagram;
    patch.custom = rest;
  }
  // Facebook profile or page: kept as the name after facebook.com/ (or a profile.php?id= link as is).
  if (form.has("facebook")) {
    const rest = { ...((patch.custom ?? before?.custom ?? {}) as Record<string, unknown>) };
    const raw = String(form.get("facebook") ?? "").trim();
    const fb = /profile\.php\?id=\d+/i.test(raw) ? raw : raw.replace(/^https?:\/\/(www\.|m\.)?(facebook|fb)\.com\//i, "").replace(/^@/, "").replace(/[/?].*$/, "");
    if (/^[A-Za-z0-9.\-]{1,60}$/.test(fb) || /profile\.php\?id=\d+/i.test(fb)) rest.facebook = fb; else delete rest.facebook;
    patch.custom = rest;
  }
  const companyName = str(form.get("company"));
  const pickedCompany = str(form.get("company_id"));
  if (pickedCompany && pickedCompany !== (before?.company_id ?? null)) {
    // Picked from the dropdown: link that exact company.
    patch.company_id = pickedCompany;
  } else if (!pickedCompany && companyName !== (before?.company_name ?? null)) {
    patch.company_id = companyName ? await ensureCompany(supabase, companyName, me.id) : null;
    if (!companyName) patch.company_name = null;
  }
  if (email && email !== before?.email) {
    const c = (await checkEmails([email])).get(email);
    patch.email_status = c?.status ?? "unchecked";
    patch.email_reason = c?.reason ?? null;
    patch.email_checked_at = new Date().toISOString();
  }
  const { data: saved, error } = await supabase.from("contacts").update(patch).eq("id", id).select("id");
  if (error) return { error: error.code === "23505" ? "duplicate_email" : error.message };
  // Nothing changed means the database said no: say so instead of looking saved.
  if (!saved?.length) return { error: NOT_YOURS };
  revalidatePath(`/contacts/${id}`);
  return { ok: true };
}

export async function logActivity(form: FormData) {
  const tz = await getTz();
  const me = await requireProfile();
  const supabase = await createClient();
  const contactId = str(form.get("contact_id"));
  const type = String(form.get("type") ?? "call");
  // A call logged on a person also belongs to their company, so it shows on the company page.
  let companyId = str(form.get("company_id"));
  if (!companyId && contactId) companyId = (await supabase.from("contacts").select("company_id").eq("id", contactId).maybeSingle()).data?.company_id ?? null;
  if (!contactId && !companyId) return { error: "Missing contact or company." };
  // Anyone on the team can log a call with someone a colleague owns: the activity is theirs,
  // but the colleague's contact record (and its next step) stays the colleague's.
  let mine = true;
  if (contactId && !isManager(me)) {
    const owner = (await supabase.from("contacts").select("owner_id").eq("id", contactId).maybeSingle()).data?.owner_id;
    mine = !owner || owner === me.id;
  }
  const { error } = await supabase.from("activities").insert({
    type,
    deal_id: str(form.get("deal_id")),
    outcome: str(form.get("outcome")),
    body: str(form.get("body")),
    private: form.get("private") === "on",
    contact_id: contactId,
    company_id: companyId,
    owner_id: me.id,
    occurred_at: str(form.get("occurred_at")) ?? new Date().toISOString(),
  });
  if (error) return { error: error.message };
  // Talking to a colleague's contact means I know them too ("Known by" on the contact).
  if (contactId && !mine) await supabase.from("contact_known_by").upsert({ contact_id: contactId, user_id: me.id }, { onConflict: "contact_id,user_id", ignoreDuplicates: true });
  // Samples sent: a "How did the samples go?" task for whoever sent them, 10 days later (rep can pick
  // another day or dismiss it on My day). It is a task, so the contact's own next step is left alone.
  if (type === "sample") {
    const day = str(form.get("follow_up_on")) ?? sampleFollowUpDate(localDate(new Date(), tz));
    const lang = (await getLang()) === "it" ? "it" : "en";
    const task = { title: sampleTaskTitle(lang, str(form.get("body"))), due_at: whenToIso(day, "09:00", tz), kind: "follow_up", assignee_id: me.id, contact_id: contactId, company_id: companyId };
    // Second batch to the same person before the first follow-up: move that one instead of adding another.
    let q = supabase.from("tasks").select("id, title").eq("assignee_id", me.id).eq("status", "open");
    q = contactId ? q.eq("contact_id", contactId) : q.is("contact_id", null).eq("company_id", companyId!);
    const open = ((await q).data ?? []).find((x) => isSampleTask(x.title));
    if (open) await supabase.from("tasks").update({ title: task.title, due_at: task.due_at }).eq("id", open.id);
    else await supabase.from("tasks").insert(task);
    revalidatePath("/", "layout");
    if (contactId) revalidatePath(`/contacts/${contactId}`);
    if (companyId) revalidatePath(`/companies/${companyId}`);
    return { ok: true, followUpOn: day };
  }
  // Optional next step in the same form
  const next = str(form.get("next_step"));
  // A next step without a date would never come back on My Day: default to one week.
  const nextAt = str(form.get("next_step_at")) ?? (next ? addDays(localDate(new Date(), tz), 7) : null);
  // Logged on a company with nobody known yet: the next step becomes a task on My Day (9 AM that day).
  if ((!contactId || !mine) && (next || nextAt)) {
    // On a company with nobody known yet, or on a colleague's contact: the next step becomes my own task on My Day (9 AM that day).
    await supabase.from("tasks").insert({ title: next ?? (type === "visit" ? "Follow up visit" : "Follow up"), due_at: whenToIso(nextAt ?? addDays(localDate(new Date(), tz), 7), "09:00"), kind: "follow_up", assignee_id: me.id, contact_id: contactId, company_id: companyId });
  } else if (!mine) {
    // Not my contact: leave the owner's follow-up alone.
  } else if (contactId && (next || nextAt)) await supabase.from("contacts").update({ next_step: next, next_step_at: nextAt }).eq("id", contactId);
  // No new date: the follow-up that was due is done, so it leaves My Day.
  else if (contactId) await supabase.from("contacts").update({ next_step: null, next_step_at: null }).eq("id", contactId).lte("next_step_at", localDate(new Date(), tz));
  revalidatePath("/");
  if (contactId) revalidatePath(`/contacts/${contactId}`);
  if (companyId) revalidatePath(`/companies/${companyId}`);
  return { ok: true };
}

export async function addTask(form: FormData) {
  const me = await requireProfile();
  const supabase = await createClient();
  const contactId = str(form.get("contact_id"));
  const { error } = await supabase.from("tasks").insert({
    title: String(form.get("title") ?? "").trim(),
    due_at: str(form.get("due_at")),
    priority: str(form.get("priority")) ?? "normal",
    kind: str(form.get("kind")) ?? "follow_up",
    assignee_id: str(form.get("assignee_id")) ?? me.id,
    contact_id: contactId,
  });
  if (error) return { error: error.message };
  revalidatePath("/");
  if (contactId) revalidatePath(`/contacts/${contactId}`);
  return { ok: true };
}

export async function completeTask(id: string) {
  const supabase = await createClient();
  await supabase.from("tasks").update({ status: "done", completed_at: new Date().toISOString() }).eq("id", id);
  revalidatePath("/", "layout");
}

const TASK_NOT_YOURS = "Only the person it is assigned to (or a manager) can change this task. Solo la persona asignada (o un manager) puede cambiar esta tarea.";

/** Move a task to another day (keeps its time of day, 9 AM if it had none). */
export async function rescheduleTask(id: string, day: string) {
  const tz = await getTz();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return { error: "bad date" };
  const supabase = await createClient();
  const { data: t } = await supabase.from("tasks").select("due_at").eq("id", id).maybeSingle();
  const time = t?.due_at ? new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(t.due_at)) : "09:00";
  const { data, error } = await supabase.from("tasks").update({ due_at: whenToIso(day, time, tz) }).eq("id", id).select("id");
  if (error) return { error: error.message };
  if (!data?.length) return { error: TASK_NOT_YOURS };
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Drop a task without marking it done (e.g. a sample follow-up that is no longer needed). */
export async function dismissTask(id: string) {
  const supabase = await createClient();
  const { data, error } = await supabase.from("tasks").update({ status: "cancelled" }).eq("id", id).select("id");
  if (error) return { error: error.message };
  if (!data?.length) return { error: TASK_NOT_YOURS };
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function archiveContact(id: string) {
  const supabase = await createClient();
  await supabase.from("contacts").update({ deleted_at: new Date().toISOString() }).eq("id", id);
  revalidatePath("/contacts");
}

export async function setEmailStatus(id: string, status: "bounced" | "valid") {
  const supabase = await createClient();
  const { data } = await supabase.from("contacts").update({ email_status: status, email_reason: status === "bounced" ? "bounced" : "ok", email_checked_at: new Date().toISOString() }).eq("id", id).select("email").single();
  if (data?.email) await supabase.from("email_checks").upsert({ email: data.email, status, reason: status === "bounced" ? "bounced" : "ok", checked_at: new Date().toISOString() });
  revalidatePath(`/contacts/${id}`);
}

/**
 * Confirm a job change: close the current job, open the new one, update the
 * contact, and create the two suggested tasks (reconnect + find replacement).
 */
export async function confirmJobChange(alertId: string, contactId: string, form: FormData) {
  const me = await requireProfile();
  const supabase = await createClient();
  const { data: c } = await supabase.from("contacts").select("*").eq("id", contactId).single();
  if (!c) return { error: "not found" };
  const today = new Date().toISOString().slice(0, 10);
  const newCompany = str(form.get("new_company"));
  const newTitle = str(form.get("new_title"));
  if (c.company_name) {
    await supabase.from("contact_employments").insert({ contact_id: contactId, company_id: c.company_id, company_name: c.company_name, title: c.job_title, end_date: today, source: "job_change" });
  }
  const newCompanyId = newCompany ? await ensureCompany(supabase, newCompany, me.id) : null;
  if (newCompany) {
    await supabase.from("contact_employments").insert({ contact_id: contactId, company_id: newCompanyId, company_name: normalizeCompanyName(newCompany), title: newTitle, start_date: today, source: "job_change" });
  }
  await supabase
    .from("contacts")
    .update({ company_id: newCompanyId, company_name: newCompany ? normalizeCompanyName(newCompany) : null, job_title: newTitle, email: str(form.get("new_email")), email_status: "unchecked" })
    .eq("id", contactId);
  const due = new Date(Date.now() + 3 * 86400000).toISOString();
  const it = (await getLang()) === "it";
  const tasks = [
    { title: it ? `Reconectar con ${c.full_name}${newCompany ? ` (${newCompany})` : ""}` : `Reconnect with ${c.full_name}${newCompany ? ` at ${newCompany}` : ""}`, kind: "reconnect", contact_id: contactId, due_at: due, assignee_id: c.owner_id },
  ];
  if (c.company_id) tasks.push({ title: it ? `Encontrar el reemplazo de ${c.full_name} en ${c.company_name}` : `Find ${c.full_name}'s replacement at ${c.company_name}`, kind: "find_replacement", contact_id: contactId, due_at: due, assignee_id: c.owner_id });
  await supabase.from("tasks").insert(tasks);
  if (alertId) await supabase.from("job_change_alerts").update({ status: "confirmed", resolved_at: new Date().toISOString() }).eq("id", alertId);
  revalidatePath(`/contacts/${contactId}`);
  revalidatePath("/");
  return { ok: true };
}

export async function dismissJobAlert(alertId: string) {
  const supabase = await createClient();
  await supabase.from("job_change_alerts").update({ status: "dismissed", resolved_at: new Date().toISOString() }).eq("id", alertId);
  revalidatePath("/", "layout");
}

export interface SearchHit {
  kind: "contact" | "company";
  id: string;
  title: string;
  subtitle: string;
  /** Whose record it is, so nobody calls a colleague's account by surprise. */
  owner?: string | null;
  /** Last logged call, meeting, email or visit: when, and by whom. */
  last?: { at: string; by: string | null } | null;
}

/**
 * Global search. Each hit also says who owns it and when someone last talked
 * to them, the check a prospector makes before reaching out ("we met them two
 * years ago, through Joseph": sales expert interview, 8 Dec 2026).
 */
export async function searchAll(q: string): Promise<SearchHit[]> {
  if (q.trim().length < 2) return [];
  const supabase = await createClient();
  const { data } = await supabase.rpc("search_all", { q: q.trim() });
  const hits = (data ?? []) as SearchHit[];
  if (!hits.length) return hits;
  try {
    const cIds = hits.filter((h) => h.kind === "contact").map((h) => h.id);
    const coIds = hits.filter((h) => h.kind === "company").map((h) => h.id);
    const touch = "occurred_at, owner_id, contact_id, company_id";
    const [cs, cos, ca, coa] = await Promise.all([
      cIds.length ? supabase.from("contacts").select("id, owner_id, audience").in("id", cIds) : null,
      coIds.length ? supabase.from("companies").select("id, owner_id").in("id", coIds) : null,
      cIds.length ? supabase.from("activities").select(touch).in("contact_id", cIds).neq("type", "note").order("occurred_at", { ascending: false }).limit(100) : null,
      coIds.length ? supabase.from("activities").select(touch).in("company_id", coIds).neq("type", "note").order("occurred_at", { ascending: false }).limit(100) : null,
    ]);
    type Act = { occurred_at: string; owner_id: string; contact_id: string | null; company_id: string | null };
    const owners = new Map<string, string>();
    for (const r of [...(cs?.data ?? []), ...(cos?.data ?? [])] as { id: string; owner_id: string }[]) owners.set(r.id, r.owner_id);
    const last = new Map<string, Act>();
    for (const a of (ca?.data ?? []) as Act[]) if (a.contact_id && !last.has(a.contact_id)) last.set(a.contact_id, a);
    for (const a of (coa?.data ?? []) as Act[]) if (a.company_id && !last.has(a.company_id)) last.set(a.company_id, a);
    const people = [...new Set([...owners.values(), ...[...last.values()].map((a) => a.owner_id)])];
    const { data: ps } = people.length ? await supabase.from("profiles").select("id, full_name").in("id", people) : { data: [] };
    const name = new Map(((ps ?? []) as { id: string; full_name: string }[]).map((p) => [p.id, p.full_name]));
    // E-commerce shoppers belong to a separate CRM (joe, 14 Dec): keep them out of the reps' search.
    const shoppers = new Set(((cs?.data ?? []) as { id: string; audience: string | null }[]).filter((c) => c.audience === "consumer").map((c) => c.id));
    return hits.filter((h) => !(h.kind === "contact" && shoppers.has(h.id))).map((h) => {
      const o = owners.get(h.id);
      const a = last.get(h.id);
      return { ...h, owner: o ? name.get(o) ?? null : null, last: a ? { at: a.occurred_at, by: name.get(a.owner_id) ?? null } : null };
    });
  } catch {
    return hits; // the extra detail is nice to have; search must still work
  }
}

/** The account at a glance, for the New contact form once a company is picked. */
export async function companySnapshot(id: string) {
  await requireProfile();
  const supabase = await createClient();
  const { companySummary } = await import("@/lib/company-summary");
  return companySummary(supabase, id, { activities: 3 });
}

/** A scanned card has been checked by a person: take it off the "check card" list. */
export async function markCardChecked(contactId: string): Promise<{ error?: string }> {
  await requireProfile();
  const supabase = await createClient();
  const { data: c, error } = await supabase.from("contacts").select("tags, custom").eq("id", contactId).single();
  if (error || !c) return { error: error?.message ?? "not found" };
  const custom = (c.custom ?? {}) as Record<string, unknown>;
  const card = (custom.card ?? {}) as Record<string, unknown>;
  const { error: upd } = await supabase
    .from("contacts")
    .update({ tags: (c.tags ?? []).filter((t: string) => t !== "check-card"), custom: { ...custom, card: { ...card, checked_at: new Date().toISOString() } } })
    .eq("id", contactId);
  if (upd) return { error: upd.message };
  revalidatePath(`/contacts/${contactId}`);
  revalidatePath("/alerts");
  return {};
}

/**
 * Fix a logged activity. Who logged it (or a manager) may change everything; any other rep may
 * write the note and set the outcome (joe, 11 Dec: "this is what the email was for", how a call went).
 * Text the CRM wrote itself (invite sent, meeting held) is never edited here, so calendar sync keeps working.
 */
export async function updateActivity(id: string, form: FormData) {
  const me = await requireProfile();
  if (me.role === "viewer") return { error: "not allowed" };
  const supabase = await createClient();
  const { data: a } = await supabase.from("activities").select("id, owner_id, contact_id, company_id, type, subject, outcome, body").eq("id", id).maybeSingle();
  if (!a) return { error: "Activity not found." };
  const full = a.owner_id === me.id || isManager(me);
  const auto = isAutoActivity(a);
  const patch: Record<string, unknown> = {};
  if (form.has("note")) patch.note = (str(form.get("note")) ?? null)?.slice(0, 4000) ?? null;
  // A booking still waiting to happen keeps its outcome: it is how the CRM knows it was booked.
  if (form.has("outcome") && !isScheduledEntry(a)) patch.outcome = str(form.get("outcome"));
  if (full && !auto) {
    patch.type = str(form.get("type")) ?? a.type;
    if (form.has("body")) patch.body = str(form.get("body"));
    patch.private = form.get("private") === "on";
    const when = str(form.get("occurred_at"));
    if (when && !Number.isNaN(Date.parse(when))) patch.occurred_at = new Date(when).toISOString();
  }
  if (!Object.keys(patch).length) return { ok: true };
  const { data, error } = await supabase.from("activities").update(patch).eq("id", id).select("id");
  if (error) return { error: /column .*note/i.test(error.message) ? "Notes need a one-time database update (crm-import/16-reps-edit-any-contact.sql)." : error.message };
  if (!data?.length) return { error: "Not saved: this activity could not be changed. No se guardó: no se pudo cambiar esta actividad." };
  revalidatePath("/");
  if (a.contact_id) revalidatePath(`/contacts/${a.contact_id}`);
  if (a.company_id) revalidatePath(`/companies/${a.company_id}`);
  return { ok: true };
}

/** Remove an activity logged by mistake (yours, or anyone's for managers). Kept in the audit log. */
export async function deleteActivity(id: string) {
  const me = await requireProfile();
  if (me.role === "viewer") return { error: "not allowed" };
  const supabase = await createClient();
  const { data: a } = await supabase.from("activities").select("id, owner_id, contact_id, company_id").eq("id", id).maybeSingle();
  if (!a) return { error: "Activity not found." };
  if (a.owner_id !== me.id && !isManager(me)) return { error: "Only who logged it (or a manager) can delete it." };
  const { data, error } = await supabase.from("activities").delete().eq("id", id).select("id");
  if (error) return { error: error.message };
  if (!data?.length) return { error: "Deleting needs a one-time database update (crm-import/7-edit-activities.sql). Ask joe to run it in Supabase." };
  revalidatePath("/");
  if (a.contact_id) revalidatePath(`/contacts/${a.contact_id}`);
  if (a.company_id) revalidatePath(`/companies/${a.company_id}`);
  return { ok: true };
}

const NOT_YOURS = "Not saved: this contact could not be changed (it may have been archived, or a one-time database update is still pending). No se guardó: no se pudo cambiar el contacto (puede estar archivado o falta una actualización de la base de datos).";

const QUICK_FIELDS = { buying_role: BUYING_ROLES, relationship: RELATIONSHIPS, status: CONTACT_STATUSES } as const;

/** One-tap change of a contact's role, relationship or stage from the top of the contact page. */
export async function setContactQuick(id: string, field: keyof typeof QUICK_FIELDS, value: string | null) {
  const me = await requireProfile();
  if (me.role === "viewer") return { error: "not allowed" };
  const list = QUICK_FIELDS[field];
  if (!list) return { error: "bad field" };
  if (value && !list.some((o) => o.value === value)) return { error: "bad value" };
  if (field === "status" && !value) return { error: "bad value" };
  const supabase = await createClient();
  const { data, error } = await supabase.from("contacts").update({ [field]: value }).eq("id", id).select("id");
  if (error) return { error: error.message };
  if (!data?.length) return { error: NOT_YOURS };
  revalidatePath(`/contacts/${id}`);
  return { ok: true };
}

/** Keep the business card photos (already uploaded to private storage) on the contact. */
export async function attachCardPhotos(contactId: string, paths: string[]): Promise<{ ok?: boolean; error?: string }> {
  await requireProfile();
  const clean = paths.filter((p) => typeof p === "string" && p.startsWith(`cards/${contactId}/`) && !p.includes("..")).slice(0, 4);
  if (!clean.length) return { error: "no photos" };
  const supabase = await createClient();
  const { data: c } = await supabase.from("contacts").select("custom").eq("id", contactId).single();
  if (!c) return { error: "not found" };
  const custom = (c.custom ?? {}) as Record<string, unknown>;
  const card = (custom.card ?? {}) as Record<string, unknown>;
  const photos = Array.from(new Set([...(((card.photos as string[] | undefined) ?? [])), ...clean]));
  const { error } = await supabase.from("contacts").update({ custom: { ...custom, card: { ...card, photos } } }).eq("id", contactId);
  revalidatePath(`/contacts/${contactId}`);
  return error ? { error: error.message } : { ok: true };
}
