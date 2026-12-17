// Everything that needs a rep's attention, in one list, most urgent first.
// Used by the bell in the header and the Alerts page.
import { MIN_RHYTHM_DAYS, isDue } from "@/lib/keep-in-touch";
import type { createClient } from "@/lib/supabase/server";
import { addDays, localDate, localDayStart } from "@/lib/dates";
import { isSampleTask } from "@/lib/sample-follow-up";
import { dealWarning, reorderStatus, type DealRow } from "@/lib/deals";
import { holdSummary, splitHold, type OrderHold } from "@/lib/order-holds";

type Supa = Awaited<ReturnType<typeof createClient>>;

export type AlertKind = "order_held" | "overdue" | "due_today" | "no_next_step" | "reorder" | "deal" | "samples" | "quiet" | "hot_no_step" | "bounced" | "job_change" | "card_check" | "passed_to_you";

export interface AlertItem {
  kind: AlertKind;
  title: string; // the person or deal
  detail: string; // English; the page translates the kind heading only
  href: string;
  days?: number; // how late / how long, for sorting and badges
}

export const ALERT_ORDER: AlertKind[] = ["order_held", "passed_to_you", "overdue", "due_today", "reorder", "deal", "samples", "hot_no_step", "quiet", "no_next_step", "bounced", "job_change", "card_check"];

export const ALERT_LABELS: Record<AlertKind, { en: string; it: string; hint: { en: string; it: string } }> = {
  order_held: { en: "Orders on hold", it: "Pedidos en espera", hint: { en: "Customer service can't enter these orders yet. Open the order: the reply to the customer is ready to send.", it: "El equipo de pedidos aún no puede procesar estos pedidos. Abre el pedido: la respuesta al cliente está lista para enviar." } },
  overdue: { en: "Overdue follow-ups", it: "Seguimientos vencidos", hint: { en: "Promised calls and next steps that are past due.", it: "Llamadas y pasos prometidos ya vencidos." } },
  due_today: { en: "Due today", it: "Por hacer hoy", hint: { en: "Follow-ups and tasks due today: do them before they turn overdue.", it: "Seguimientos y tareas que vencen hoy, antes de que se atrasen." } },
  no_next_step: { en: "Contacts with no next step", it: "Contactos sin próximo paso", hint: { en: "Active contacts with nothing planned. Set a date so nobody is forgotten.", it: "Contactos activos sin nada programado. Pon una fecha." } },
  reorder: { en: "Reorders due", it: "Recompras esperadas", hint: { en: "Clients past their usual gap between orders.", it: "Clientes pasados de su intervalo habitual." } },
  deal: { en: "Deals that need a push", it: "Negocios por impulsar", hint: { en: "Overdue, no next step, or stuck in a stage for 3+ weeks.", it: "Vencidos, sin próximo paso o parados hace 3+ semanas." } },
  samples: { en: "Samples with no follow-up", it: "Muestras sin seguimiento", hint: { en: "Samples sent a week or more ago, and no contact since.", it: "Muestras enviadas hace más de una semana, sin contacto después." } },
  hot_no_step: { en: "Hot leads with no plan", it: "Leads calientes sin plan", hint: { en: "Hot or champion contacts with no next step set.", it: "Contactos calientes sin próximo paso." } },
  quiet: { en: "Clients gone quiet", it: "Clientes silenciosos", hint: { en: "Clients past their account's rhythm (A 30, B 60, C 90 days; no tier 30).", it: "Clientes pasados del ritmo de su cuenta (A 30, B 60, C 90 días; sin nivel 30)." } },
  bounced: { en: "Bad email addresses", it: "Correos no válidos", hint: { en: "Emails that bounced: the person may have left.", it: "Correos rebotados: la persona podría haberse ido." } },
  job_change: { en: "Possible job changes", it: "Posibles cambios de trabajo", hint: { en: "Confirm and keep the relationship.", it: "Confirma y mantén la relación." } },
  passed_to_you: { en: "Passed to you", it: "Pasados a ti", hint: { en: "Contacts and companies a colleague handed to you in the last 7 days.", it: "Contactos y empresas que un colega te pasó en los últimos 7 días." } },
  card_check: { en: "Business cards to double-check", it: "Tarjetas por revisar", hint: { en: "Scanned cards where some details may be misread.", it: "Tarjetas escaneadas con datos quizás mal leídos." } },
};

const CARD_FIELD_NAMES: Record<string, string> = { first_name: "first name", last_name: "last name", company: "company", job_title: "title", email: "email", phone: "phone", phone2: "office phone", city: "city", province: "state", note: "website", website: "website" };

const DAY = 86_400_000;
const daysSince = (iso: string | null | undefined, today: string) => (iso ? Math.floor((Date.parse(today) - Date.parse(iso.slice(0, 10))) / DAY) : 0);

/** Alerts for one owner (a rep's own book). */
export async function alertsFor(supabase: Supa, ownerId: string, tz?: string): Promise<AlertItem[]> {
  const today = localDate(new Date(), tz);
  const [overdue, deals, orders, samples, quiet, hot, bounced, jobs, cards, dueToday, dueTasks, noStep] = await Promise.all([
    supabase.from("contacts").select("id, full_name, company_name, next_step, next_step_at").eq("owner_id", ownerId).is("deleted_at", null).eq("audience", "business").lt("next_step_at", today).order("next_step_at").limit(100),
    supabase.from("deals").select("id, name, kind, stage, value, expected_close, next_step, next_step_at, stage_changed_at, closed_at, created_at, owner_id, company_id, contact_id").eq("owner_id", ownerId).is("deleted_at", null).not("stage", "in", "(won,lost)").limit(300),
    supabase.from("activities").select("occurred_at, contact_id, contacts!inner(full_name, company_name, owner_id)").eq("outcome", "order").eq("contacts.owner_id", ownerId).gte("occurred_at", addDays(today, -365)).limit(3000),
    supabase.from("activities").select("occurred_at, body, contact_id, contacts!inner(full_name, company_name, last_contacted_at, owner_id)").eq("type", "sample").eq("contacts.owner_id", ownerId).gte("occurred_at", addDays(today, -45)).lte("occurred_at", addDays(today, -7)).limit(200),
    // Keep-in-touch: fetched with the shortest rhythm, then checked against the company's tier below.
    supabase.from("contacts").select("id, full_name, company_name, last_contacted_at, companies!contacts_company_id_fkey(tier)").eq("owner_id", ownerId).is("deleted_at", null).eq("audience", "business").eq("status", "client").or(`last_contacted_at.lt.${addDays(today, -MIN_RHYTHM_DAYS)},last_contacted_at.is.null`).limit(300),
    supabase.from("contacts").select("id, full_name, company_name").eq("owner_id", ownerId).is("deleted_at", null).eq("audience", "business").in("relationship", ["hot", "champion"]).is("next_step_at", null).not("status", "in", "(not_interested,former_client)").limit(50),
    supabase.from("contacts").select("id, full_name, company_name").eq("owner_id", ownerId).is("deleted_at", null).eq("audience", "business").in("email_status", ["bounced", "invalid"]).limit(50),
    supabase.from("job_change_alerts").select("id, contact_id, detail, contacts!inner(full_name, owner_id)").eq("status", "open").eq("contacts.owner_id", ownerId).limit(50),
    supabase.from("contacts").select("id, full_name, company_name, custom").eq("owner_id", ownerId).is("deleted_at", null).eq("audience", "business").contains("tags", ["check-card"]).limit(50),
    supabase.from("contacts").select("id, full_name, company_name, next_step").eq("owner_id", ownerId).is("deleted_at", null).eq("audience", "business").eq("next_step_at", today).limit(100),
    supabase.from("tasks").select("id, title, due_at, contact_id, company_id, contacts(full_name, company_name), companies(name)").eq("assignee_id", ownerId).eq("status", "open").lt("due_at", localDayStart(addDays(today, 1), tz)).order("due_at").limit(100),
    supabase.from("contacts").select("id, full_name, company_name").eq("owner_id", ownerId).is("deleted_at", null).eq("audience", "business").is("next_step_at", null).not("status", "in", "(not_interested,former_client)").limit(200),
  ]);
  const out: AlertItem[] = [];
  const who = (n: string, c: string | null) => (c ? `${n} · ${c}` : n);
  out.push(...(await passedToMe(supabase, ownerId)));

  for (const c of overdue.data ?? []) {
    out.push({ kind: "overdue", title: who(c.full_name, c.company_name), detail: c.next_step ?? "Follow up", href: `/contacts/${c.id}`, days: daysSince(c.next_step_at as string, today) });
  }

  for (const c of dueToday.data ?? []) out.push({ kind: "due_today", title: who(c.full_name, c.company_name), detail: c.next_step ?? "Follow up", href: `/contacts/${c.id}` });
  // Open tasks: late ones count as overdue, today's as due today.
  const todayStart = localDayStart(today, tz);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const x of (dueTasks.data ?? []) as any[]) {
    const late = x.due_at < todayStart;
    out.push({ kind: late ? "overdue" : "due_today", title: who(x.contacts?.full_name ?? x.companies?.name ?? x.title, x.contacts?.company_name ?? null), detail: x.title, href: x.contact_id ? `/contacts/${x.contact_id}` : x.company_id ? `/companies/${x.company_id}` : "/#today", days: late ? daysSince(x.due_at, today) : undefined });
  }
  for (const c of noStep.data ?? []) out.push({ kind: "no_next_step", title: who(c.full_name, c.company_name), detail: "No next step planned", href: `/contacts/${c.id}` });

  // Reorders: group order dates per contact.
  const byContact = new Map<string, { title: string; dates: string[] }>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const o of (orders.data ?? []) as any[]) {
    const e = byContact.get(o.contact_id) ?? { title: who(o.contacts?.full_name ?? "", o.contacts?.company_name ?? null), dates: [] as string[] };
    e.dates.push(o.occurred_at);
    byContact.set(o.contact_id, e);
  }
  for (const [id, e] of byContact) {
    const r = reorderStatus(e.dates, today);
    if (r && r.dueIn <= 0) out.push({ kind: "reorder", title: e.title, detail: `Orders every ~${r.every} days, last ${r.last}`, href: `/contacts/${id}`, days: -r.dueIn });
  }

  for (const d of (deals.data ?? []) as DealRow[]) {
    const w = dealWarning({ ...d, value: d.value == null ? null : Number(d.value) }, today);
    if (!w) continue;
    const detail = w === "overdue" ? `Next step overdue: ${d.next_step ?? ""}`.trim() : w === "no_next_step" ? "No next step set" : "Stuck in this stage 3+ weeks";
    out.push({ kind: "deal", title: d.name, detail, href: `/deals?deal=${d.id}`, days: w === "overdue" && d.next_step_at ? daysSince(d.next_step_at, today) : daysSince(d.stage_changed_at, today) });
  }

  // Samples: no contact logged after the samples went out (the sample itself counts as contact, so allow a day).
  // Samples logged with the Samples button already have their own "How did the samples go?" task
  // (shown as due/overdue above, or dismissed on purpose): don't nag twice.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sampleRows = (samples.data ?? []) as any[];
  const sampleIds = Array.from(new Set(sampleRows.map((s) => s.contact_id as string)));
  const hasTask = new Set<string>();
  if (sampleIds.length) {
    const { data: st } = await supabase.from("tasks").select("contact_id, title, created_at").in("contact_id", sampleIds).gte("created_at", addDays(today, -46));
    for (const t of st ?? []) if (isSampleTask(t.title)) hasTask.add(`${t.contact_id}|${String(t.created_at).slice(0, 10)}`);
  }
  const seen = new Set<string>();
  for (const s of sampleRows) {
    if (seen.has(s.contact_id)) continue;
    const sentDay = String(s.occurred_at).slice(0, 10);
    if (hasTask.has(`${s.contact_id}|${sentDay}`) || hasTask.has(`${s.contact_id}|${addDays(sentDay, 1)}`)) { seen.add(s.contact_id); continue; }
    seen.add(s.contact_id);
    const last = s.contacts?.last_contacted_at as string | null;
    if (last && Date.parse(last) > Date.parse(s.occurred_at) + DAY) continue;
    out.push({ kind: "samples", title: who(s.contacts?.full_name ?? "", s.contacts?.company_name ?? null), detail: s.body ? `Sent: ${s.body}` : "Samples sent", href: `/contacts/${s.contact_id}`, days: daysSince(s.occurred_at, today) });
  }

  for (const c of hot.data ?? []) out.push({ kind: "hot_no_step", title: who(c.full_name, c.company_name), detail: "No next step", href: `/contacts/${c.id}` });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const c of ((quiet.data ?? []) as any[]).filter((x) => isDue(x.last_contacted_at, x.companies?.tier))) out.push({ kind: "quiet", title: who(c.full_name, c.company_name), detail: c.last_contacted_at ? `Last contact ${c.last_contacted_at.slice(0, 10)}` : "Never contacted", href: `/contacts/${c.id}`, days: c.last_contacted_at ? daysSince(c.last_contacted_at, today) : 999 });
  for (const c of bounced.data ?? []) out.push({ kind: "bounced", title: who(c.full_name, c.company_name), detail: "Email bounced or invalid", href: `/contacts/${c.id}` });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const j of (jobs.data ?? []) as any[]) out.push({ kind: "job_change", title: j.contacts?.full_name ?? "", detail: j.detail ?? "Job change reported", href: `/contacts/${j.contact_id}` });

  for (const c of cards.data ?? []) {
    const flags = Object.keys(((c.custom as { card?: { flags?: Record<string, string> } } | null)?.card?.flags) ?? {});
    out.push({ kind: "card_check", title: who(c.full_name, c.company_name), detail: flags.length ? `Check: ${flags.map((f) => CARD_FIELD_NAMES[f] ?? f).join(", ")}` : "Check the details", href: `/contacts/${c.id}` });
  }

  out.push(...(await heldOrders(supabase, ownerId, today)));
  return out.sort((a, b) => ALERT_ORDER.indexOf(a.kind) - ALERT_ORDER.indexOf(b.kind) || (b.days ?? 0) - (a.days ?? 0));
}

/** Only the kinds that ask for action today count toward the bell. */
// 11 Dec (joe): the bell also counts what is due today, contacts with no next step and clients gone quiet.
export const URGENT: AlertKind[] = ["order_held", "passed_to_you", "overdue", "due_today", "reorder", "deal", "samples", "hot_no_step", "no_next_step", "quiet", "job_change"];

/** Records a colleague handed to this rep by name in the last 7 days (custom.assigned_by / assigned_at). */
async function passedToMe(supabase: Supa, repId: string): Promise<AlertItem[]> {
  const since = new Date(Date.now() - 7 * DAY).toISOString();
  const [people, accounts, team] = await Promise.all([
    supabase.from("contacts").select("id, full_name, company_name, company_id, custom").eq("custom->>assigned_to", repId).gte("custom->>assigned_at", since).is("deleted_at", null).limit(100),
    supabase.from("companies").select("id, name, custom").eq("custom->>assigned_to", repId).gte("custom->>assigned_at", since).is("deleted_at", null).limit(50),
    supabase.from("profiles").select("id, full_name"),
  ]);
  const names = new Map(((team.data ?? []) as { id: string; full_name: string | null }[]).map((p) => [p.id, (p.full_name ?? "").split(" ")[0]]));
  const by = (custom: unknown) => {
    const c = (custom ?? {}) as { assigned_by?: string; assigned_at?: string };
    return { id: c.assigned_by ?? "", at: c.assigned_at ?? "" };
  };
  const out: AlertItem[] = [];
  const companyIds = new Set<string>();
  for (const a of (accounts.data ?? []) as { id: string; name: string; custom: unknown }[]) {
    const b = by(a.custom);
    if (!b.id || b.id === repId) continue;
    companyIds.add(a.id);
    out.push({ kind: "passed_to_you", title: a.name, detail: `↪ ${names.get(b.id) || "—"}`, href: `/companies/${a.id}` });
  }
  for (const c of (people.data ?? []) as { id: string; full_name: string; company_name: string | null; company_id: string | null; custom: unknown }[]) {
    const b = by(c.custom);
    // People moved together with their account are already covered by the account line.
    if (!b.id || b.id === repId || (c.company_id && companyIds.has(c.company_id))) continue;
    out.push({ kind: "passed_to_you", title: c.company_name ? `${c.full_name} · ${c.company_name}` : c.full_name, detail: `↪ ${names.get(b.id) || "—"}`, href: `/contacts/${c.id}` });
  }
  return out;
}

/** Orders this rep sent that customer service has put on hold and the rep hasn't answered yet. */
async function heldOrders(supabase: Supa, repId: string, today: string): Promise<AlertItem[]> {
  const { data, error } = await supabase.from("orders").select("id, reference, po_number, company_id, ship_to, hold, updated_at, companies(name), order_lines(sku, description, position, product_id, unit_price)").eq("created_by", repId).eq("status", "held").is("deleted_at", null).limit(50);
  if (error) return []; // before crm-import/22-order-holds.sql
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const linesOf = (o: any) => ((o.order_lines ?? []) as { sku: string | null; description: string; position: number; product_id: string | null; unit_price: number | null }[]).sort((a, b) => a.position - b.position);
  // Only holds with a real question for the customer reach the rep (desk-side gaps stay with customer service).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return ((data ?? []) as any[]).filter((o) => o.hold && !o.hold.replied_at && splitHold(o.hold as OrderHold, { lines: linesOf(o), shipTo: o.ship_to }).ask.length > 0).map((o) => {
    const lines = linesOf(o);
    const hold = o.hold as OrderHold;
    const shown = { ...hold, reasons: splitHold(hold, { lines, shipTo: o.ship_to }).ask };
    const co = Array.isArray(o.companies) ? o.companies[0] : o.companies;
    return {
      kind: "order_held" as const,
      title: [co?.name, o.reference, o.po_number && `PO ${o.po_number}`].filter(Boolean).join(" · "),
      detail: holdSummary(shown, lines, "en").join("; "),
      href: `/companies/${o.company_id}?order=${o.id}`,
      days: daysSince((o.hold as OrderHold).at ?? o.updated_at, today),
    };
  });
}
