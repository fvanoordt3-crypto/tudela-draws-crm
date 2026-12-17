"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { canWrite, getLang, requireProfile, type Profile, getTz } from "@/lib/session";
import { getAccessToken, isConnection, markConnection } from "@/lib/oauth";
import { sendViaMailbox } from "@/lib/mailbox-send";
import { withSignature } from "@/lib/signature";
import { getSignature } from "@/lib/signature.server";
import { localDate } from "@/lib/dates";
import { whenToIso } from "@/lib/when";
import { emailList, type Addr } from "@/lib/orders";
import { companyAddr } from "@/lib/address-offer";
import { sampleEmail, sampleFileName, sampleRows, sampleSummary, validateSample, type CleanSample, type SampleDraft, type SampleInfo, type SampleRow } from "@/lib/sample-request";
import { sampleWorkbook } from "@/lib/sample-sheet";
import { isSampleTask, sampleTaskTitle } from "@/lib/sample-follow-up";
import { isSampleResult } from "@/lib/samples-log";
import { XLSX_MIME } from "@/lib/order-sheet";
import { ordersEmail } from "@/app/actions/orders";
import { saveCompanyAddress } from "@/app/actions/company-address";

type Supa = Awaited<ReturnType<typeof createClient>>;
type Msg = { en: string; it: string };

export interface SampleProduct { sku: string; name: string; category: string; pack: string; brand: string; format: string }
export interface SamplePerson { id: string; name: string; phone: string | null }
export interface SampleStart {
  account: string | null; address: Addr; hasAddress: boolean;
  people: SamplePerson[];
  /** where it goes (customer service) and who is copied (sales manager), for the form to show */
  to: string; cc: string;
  me: string;
  /** true when a manager must approve first (reps); managers and admins send straight away */
  needsApproval: boolean;
  products: SampleProduct[];
}

/**
 * Who is copied on every sample request: the "samples_cc" setting (Team page → Orders), or, until
 * it is set, the sales manager (Stefano, joe 14 Dec 2026). The sender is never copied to themselves.
 */
async function samplesCc(supabase: Supa): Promise<string> {
  const { data } = await supabase.from("app_settings").select("value").eq("key", "samples_cc").maybeSingle();
  if (data) return emailList((data.value as string | null) ?? "") ?? "";
  const { data: mgr } = await supabase.from("profiles").select("email").eq("role", "manager").ilike("full_name", "stefano%").limit(1);
  return (mgr?.[0]?.email as string | undefined) ?? "";
}

/** Admin: the sample request CC (comma list; empty = nobody). */
export async function samplesCcSetting(): Promise<string> {
  await requireProfile();
  return samplesCc(await createClient()).catch(() => "");
}
export async function setSamplesCc(list: string): Promise<{ ok?: true; error?: string }> {
  const me = await requireProfile();
  if (me.role !== "admin") return { error: "Solo un administrador puede cambiar esto." };
  const v = emailList(list);
  if (v === null) return { error: "Uno de esos no parece un correo. Sepáralos con comas." };
  const supabase = await createClient();
  const { error } = await supabase.from("app_settings").upsert({ key: "samples_cc", value: v, updated_by: me.id, updated_at: new Date().toISOString() });
  if (error) return { error: error.message };
  revalidatePath("/team");
  return { ok: true };
}

/** Everything the form needs in one trip: the account and its address, its people, the catalog, To and CC. */
export async function sampleStart(companyId: string | null): Promise<SampleStart> {
  const me = await requireProfile();
  const supabase = await createClient();
  const [co, ppl, prods, to, cc] = await Promise.all([
    companyId ? supabase.from("companies").select("name, address, city, province, custom").eq("id", companyId).is("deleted_at", null).maybeSingle() : Promise.resolve({ data: null }),
    companyId ? supabase.from("contacts").select("id, full_name, phone, mobile").eq("company_id", companyId).is("deleted_at", null).order("full_name").limit(100) : Promise.resolve({ data: [] }),
    supabase.from("products").select("sku, name, category, pack_size, brand, format, status").eq("active", true).order("name").limit(1000),
    ordersEmail().catch(() => ""),
    samplesCc(supabase).catch(() => ""),
  ]);
  const c = co.data as { name: string; address: string | null; city: string | null; province: string | null; custom: unknown } | null;
  const address = c ? companyAddr(c) : { street: "", city: "", state: "", zip: "" };
  return {
    account: c?.name ?? null, address, hasAddress: !!(address.street && address.city && address.state),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    people: ((ppl.data ?? []) as any[]).map((p) => ({ id: p.id as string, name: (p.full_name as string) ?? "", phone: (p.mobile as string | null) || (p.phone as string | null) || null })),
    to, cc: ccWithout(cc, me.email),
    me: me.full_name ?? me.email ?? "",
    needsApproval: false,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    products: ((prods.data ?? []) as any[]).filter((p) => p.status !== "not_active").map((p) => ({ sku: p.sku ?? "", name: p.name, category: p.category ?? "", pack: p.pack_size ?? "", brand: p.brand ?? "", format: p.format ?? "" })),
  };
}

const ccWithout = (cc: string, ...drop: (string | null | undefined)[]) => {
  const out: string[] = [];
  for (const e of cc.split(/\s*,\s*/)) if (e && !drop.some((d) => d && d.toLowerCase() === e.toLowerCase()) && !out.some((x) => x.toLowerCase() === e.toLowerCase())) out.push(e);
  return out.join(", ");
};

type Delivered = { sent: "mailbox" } | { sent: "app"; mailto: string; file: { base64: string; name: string } };

/**
 * Emails a (checked, approved) request to customer service from the sender's own Gmail/Outlook,
 * with the form as Excel. Without a connected mailbox: the Excel and a ready email for the email app.
 */
/** The rows and header the Excel form is built from (also sent to the browser, which builds the file itself). */
async function sheetInputs(supabase: Supa, s: CleanSample, requester: { name: string; email: string | null }) {
  const tz = await getTz();
  const skus = s.items.map((i) => i.sku).filter(Boolean);
  const [{ data: prods }, co] = await Promise.all([
    skus.length ? supabase.from("products").select("sku, name, category, brand, format, pack_size, cases_per_pallet").in("sku", skus) : Promise.resolve({ data: [] }),
    s.company_id ? supabase.from("companies").select("name").eq("id", s.company_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const today = localDate(new Date(), tz);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows = sampleRows(s.items, ((prods ?? []) as any[]).map((p) => ({ ...p, cases_per_pallet: p.cases_per_pallet == null ? null : Number(p.cases_per_pallet) })));
  const info: SampleInfo = { account: (co.data?.name as string | undefined) ?? null, rep: requester.name, repEmail: requester.email, date: today };
  return { rows, info, fileName: sampleFileName(s, today) };
}

/**
 * `prebuilt`: the Excel already made in the approver's browser. Building it here costs more CPU than
 * Cloudflare's free plan allows in one request (approval failed with "unexpected response", 15 Dec 2026).
 */
async function deliver(supabase: Supa, sender: Profile, s: CleanSample, requester: { name: string; email: string | null }, extraCc: string[], prebuilt?: Uint8Array): Promise<Delivered | { error: string }> {
  const [{ rows, info, fileName }, to, ccAll, a] = await Promise.all([
    sheetInputs(supabase, s, requester),
    ordersEmail().catch(() => ""),
    samplesCc(supabase).catch(() => ""),
    getAccessToken(supabase),
  ]);
  if (!to) return { error: sender.role === "admin" ? "Set the customer service email first (Team page → Orders)." : "Customer service's email isn't set yet. Ask joe to add it on the Team page." };
  const mailbox = a && isConnection(a) && a.canSend ? a : null;
  const from = mailbox ? mailbox.email || sender.email : sender.email;
  const cc = ccWithout([ccAll, ...extraCc].filter(Boolean).join(","), from);
  const mail = sampleEmail(s, rows, info);
  const bytes = prebuilt ?? (await sampleWorkbook(s, rows, info));
  if (mailbox) {
    const signed = withSignature(mail, await getSignature(supabase, sender.id));
    const r = await sendViaMailbox({ provider: mailbox.provider, email: from!, token: mailbox.token }, { to, cc: cc || undefined, subject: mail.subject, html: signed.html, text: signed.text, fromName: sender.full_name ?? "", replyTo: requester.email ?? from ?? undefined, attachments: [{ filename: fileName, mime: XLSX_MIME, data: bytes }] });
    if (r.ok) return { sent: "mailbox" };
    if (r.authFailed) await markConnection(supabase, sender.id, false, r.error);
  }
  const body = `${mail.text.length > 1600 ? `${mail.text.slice(0, 1600)}\n…` : mail.text}\n\n(Request form: ${fileName}, attach it from your Downloads.)`;
  return {
    sent: "app",
    mailto: `mailto:${to}?${cc ? `cc=${encodeURIComponent(cc)}&` : ""}subject=${encodeURIComponent(mail.subject)}&body=${encodeURIComponent(body)}`,
    file: { base64: Buffer.from(bytes).toString("base64"), name: fileName },
  };
}

/**
 * The "Samples" line on the contact/account and the "How did the samples go?" task for the rep
 * (same rules as "Samples sent": a second batch moves the open sample task instead of adding one).
 */
async function logSample(supabase: Supa, me: Profile, s: CleanSample, body: string): Promise<{ activityId: string | null; taskId: string | null; followUpOn: string }> {
  const tz = await getTz();
  let companyId = s.company_id;
  if (!companyId && s.contact_id) companyId = (await supabase.from("contacts").select("company_id").eq("id", s.contact_id).maybeSingle()).data?.company_id ?? null;
  const { data: act } = await supabase.from("activities").insert({ type: "sample", body: body.slice(0, 2000), contact_id: s.contact_id, company_id: companyId, deal_id: s.deal_id, owner_id: me.id, occurred_at: new Date().toISOString() }).select("id").single();
  const lang = (await getLang()) === "it" ? "it" : "en";
  const task = { title: sampleTaskTitle(lang, sampleSummary(s.items)), due_at: whenToIso(s.follow_up_on, "09:00", tz), kind: "follow_up", assignee_id: me.id, contact_id: s.contact_id, company_id: companyId };
  let q = supabase.from("tasks").select("id, title").eq("assignee_id", me.id).eq("status", "open");
  q = s.contact_id ? q.eq("contact_id", s.contact_id) : q.is("contact_id", null).eq("company_id", companyId!);
  const open = ((await q).data ?? []).find((x) => isSampleTask(x.title));
  let taskId: string | null = null;
  if (open) { await supabase.from("tasks").update({ title: task.title, due_at: task.due_at }).eq("id", open.id); taskId = open.id as string; }
  else taskId = ((await supabase.from("tasks").insert(task).select("id").single()).data?.id as string | undefined) ?? null;
  revalidatePath("/", "layout");
  if (s.contact_id) revalidatePath(`/contacts/${s.contact_id}`);
  if (companyId) revalidatePath(`/companies/${companyId}`);
  return { activityId: (act?.id as string | undefined) ?? null, taskId, followUpOn: s.follow_up_on };
}


export type SendSampleResult =
  | { ok: true; sent: "mailbox"; to: string; cc: string; followUpOn: string | null }
  | { ok: true; sent: "app"; to: string; cc: string; mailto: string; file: { base64: string; name: string }; followUpOn: string | null }
  | { ok: false; problems?: Msg[]; error?: string };

/**
 * A rep's request waits for a manager (joe, 14 Dec 2026): it is saved as Pending, logged on the
 * contact with the 10-day follow-up, and every admin/manager gets a notification (bell + phone).
 * A manager's or admin's own request goes straight to customer service.
 */
/** Step 1 of Send: the checked request and the rows the browser builds the Excel form from. */
export async function sampleSheetForDraft(draft: SampleDraft): Promise<{ ok: true; sample: CleanSample; rows: SampleRow[]; info: SampleInfo } | { ok: false; problems?: Msg[]; error?: string }> {
  const tz = await getTz();
  const me = await requireProfile();
  if (!canWrite(me)) return { ok: false, error: "not allowed" };
  const v = validateSample(draft, localDate(new Date(), tz));
  if (!v.ok) return { ok: false, problems: v.problems };
  const { rows, info } = await sheetInputs(await createClient(), v.sample, { name: me.full_name ?? me.email ?? "", email: me.email ?? null });
  return { ok: true, sample: v.sample, rows, info };
}

export async function sendSampleRequest(draft: SampleDraft, opts: { saveAddress?: boolean } = {}, prebuilt?: Uint8Array): Promise<SendSampleResult> {
  const tz = await getTz();
  const me = await requireProfile();
  if (!canWrite(me)) return { ok: false, error: "not allowed" };
  const v = validateSample(draft, localDate(new Date(), tz));
  if (!v.ok) return { ok: false, problems: v.problems };
  const s = v.sample;
  if (!s.contact_id && !s.company_id) return { ok: false, error: "Ábrelo desde un contacto, una empresa o un negocio." };
  const supabase = await createClient();
  // The rep said Yes to "Save as this account's address?" (only for the account's own address, never a home).
  if (opts.saveAddress && s.company_id && s.ship && s.ship_kind === "account") await saveCompanyAddress(s.company_id, s.ship).catch(() => {});
  const where = s.delivery === "pickup" ? `Pick-up ${s.pickup_site}` : `Ship to ${s.recipient}`;
  const line = (status: string) => `${sampleSummary(s.items)} · ${status} · arrive by ${s.needed_by} · ${where}${s.note ? ` · ${s.note.slice(0, 200)}` : ""}`;

  // joe/Stefano 15 Dec 2026: no manager approval. Every request goes straight to customer service from
  // the rep, with Stefano (samples CC) copied; the 10-day "How did the samples go?" follow-up stays.
  const d = await deliver(supabase, me, s, { name: me.full_name ?? me.email ?? "", email: me.email ?? null }, [], prebuilt);
  if ("error" in d) return { ok: false, error: d.error };
  const log = await logSample(supabase, me, s, line(`Requested from customer service${d.sent === "mailbox" ? "" : " (email app)"}`));
  const to = await ordersEmail().catch(() => "");
  const cc = ccWithout(await samplesCc(supabase).catch(() => ""), me.email);
  return d.sent === "mailbox" ? { ok: true, sent: "mailbox", to, cc, followUpOn: log.followUpOn } : { ok: true, sent: "app", to, cc, mailto: d.mailto, file: d.file, followUpOn: log.followUpOn };
}

/**
 * Samples tracker: the rep's answer after the tasting (Liked it / Ordered / Not interested, or back to
 * waiting) and a line of feedback, kept on the sample activity itself (outcome + note). Giving an answer
 * also closes the open "How did the samples go?" reminder for that person, since it has been answered.
 */
export async function setSampleResult(activityId: string, result: string, feedback?: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const me = await requireProfile();
  if (!canWrite(me)) return { ok: false, error: "not allowed" };
  if (!isSampleResult(result)) return { ok: false, error: "Resultado desconocido." };
  const supabase = await createClient();
  const { data: a } = await supabase.from("activities").select("id, type, owner_id, contact_id, company_id").eq("id", activityId).maybeSingle();
  if (!a || a.type !== "sample") return { ok: false, error: "No se encontró la muestra." };
  const patch: Record<string, unknown> = { outcome: result || null };
  if (typeof feedback === "string") patch.note = feedback.trim().slice(0, 4000) || null;
  const { data, error } = await supabase.from("activities").update(patch).eq("id", activityId).select("id");
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: "No se guardó." };
  if (result && a.owner_id) {
    let q = supabase.from("tasks").select("id, title").eq("assignee_id", a.owner_id).eq("status", "open");
    q = a.contact_id ? q.eq("contact_id", a.contact_id) : q.is("contact_id", null).eq("company_id", a.company_id);
    const open = ((await q).data ?? []).filter((x) => isSampleTask(x.title)).map((x) => x.id as string);
    if (open.length) await supabase.from("tasks").update({ status: "done" }).in("id", open);
  }
  revalidatePath("/samples");
  revalidatePath("/");
  if (a.contact_id) revalidatePath(`/contacts/${a.contact_id}`);
  if (a.company_id) revalidatePath(`/companies/${a.company_id}`);
  return { ok: true };
}
