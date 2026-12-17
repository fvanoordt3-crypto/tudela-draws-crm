"use server";

// The built-in assistant. Everything runs on our own server with the rep's own
// permissions (database row level security), and nothing is sent to an outside AI.
import { createClient } from "@/lib/supabase/server";
import { editionLabel } from "@/lib/show-series";
import { getT, getTz, isManager, requireProfile } from "@/lib/session";
import { TOPICS, TOUR } from "@/lib/guide";
import { addDays, fmtDate, fmtTime, localDate } from "@/lib/dates";
import { whenToIso } from "@/lib/when";
import { timedCalendarLinks } from "@/lib/calendar-links";
import { scheduleMeeting } from "@/app/actions/calendar";
import { parseCommand, agoText, dueText, speakable, spanRange, type Intent } from "@/lib/assistant";
import { promoText } from "@/lib/catalog";
import { rankProducts, priceAsk, priceText, speakPrices, asksSpecificPrice, PRICE_LABEL, type PriceAsk } from "@/lib/product-match";
import { priceRuleFor } from "@/lib/price-list";
import { alertsFor, type AlertItem } from "@/lib/alerts";
import { editDistance } from "@/lib/card-parse";
import { findTerms, namesFor, normalizeSpeech, suggest, type Term } from "@/lib/glossary";
import { dealWarning, isOpen, reorderStatus, stageInfo, summarize, weighted, type DealRow } from "@/lib/deals";
import { ACTIVITY_OUTCOMES, ACTIVITY_TYPES, DEAL_KINDS, DEAL_STAGES, type PickOption } from "@/lib/picklists";
import { sellsTerritory } from "@/lib/assignment";

export interface AssistantPerson {
  id: string;
  name: string;
  firstName: string;
  title: string | null;
  company: string | null;
  companyId: string | null;
  phone: string | null;
  email: string | null;
  emailBad: boolean;
  address: string | null;
  owner: string | null;
  mine: boolean;
  status: string | null;
  relationship: string | null;
  doNotContact: boolean;
  lastContact: string | null; // spoken form, e.g. "12 days ago"
  lastActivity: string | null; // "Call, reached: talked about the Christmas order"
  nextStep: string | null;
  nextStepWhen: string | null;
  openDeals: number;
  openValue: number;
}

/** A deal, company, product or file the answer is about, shown as a card. */
export interface AssistantCard {
  kind: "deal" | "company" | "product" | "file";
  id: string;
  title: string;
  subtitle?: string;
  facts: [string, string][];
  href: string;
  phone?: string | null; // call button
  callName?: string;
  /** the contact the call button rings, so the call is logged on them */
  callId?: string;
  address?: string | null; // directions button
  url?: string | null; // file to open
}

/** What we just talked about, so "call her" or "what's the price of it" works. */
export interface AssistantCtx { personId?: string; companyId?: string; dealId?: string; productId?: string; last?: "person" | "company" | "deal" | "product" }

export interface AssistantReply {
  intent: Intent;
  say: string; // what is read aloud
  people: AssistantPerson[];
  items: { title: string; detail: string; href: string }[];
  cards: AssistantCard[];
  link?: { href: string; label: string };
  /** Where something is and how to do it: steps to show, and a page to open or point at in the menu. */
  guide?: { title: string; steps: string[]; href?: string; go: boolean };
  /** Something was scheduled: one tap puts it in the rep's own calendar right now. */
  calendar?: { title: string; whenText: string; google: string; ics: string; href?: string };
  /** Something was logged or scheduled for this contact. */
  done?: { href: string; label: string };
  ctx: AssistantCtx;
}

const DAY = 86_400_000;
const daysFrom = (iso: string, today: string) => Math.round((Date.parse(iso.slice(0, 10)) - Date.parse(today)) / DAY);
const label = (list: PickOption[], v: string | null, lang: "en" | "it") => (v ? list.find((o) => o.value === v)?.[lang] ?? v : "");
const usd = (n: number) => `S/ ${Math.round(n).toLocaleString("es-PE")}`;
const clip = (s: string, n = 90) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

type Supa = Awaited<ReturnType<typeof createClient>>;

const PERSON_COLS = "id, first_name, full_name, job_title, company_id, company_name, phone, mobile, email, email_status, city, province, status, relationship, do_not_contact, owner_id, last_contacted_at, next_step, next_step_at, companies(address, city, province), profiles!contacts_owner_id_fkey(full_name)";

/** Contacts matching every word of the name (and the company, if given), your own first. */
async function findPeople(supabase: Supa, name: string, company: string, meId: string) {
  const words = name.split(" ").filter((w) => w.length > 1);
  if (!words.length && !company) return [];
  let q = supabase.from("contacts").select(PERSON_COLS).is("deleted_at", null);
  for (const w of words) q = q.ilike("search_text", `%${w}%`);
  if (company) q = q.ilike("company_name", `%${company}%`);
  let { data } = await q.order("last_contacted_at", { ascending: false, nullsFirst: false }).limit(8);
  // "the buyer at Eataly": a role, not a name.
  if (!data?.length && company) {
    const atCo = supabase.from("contacts").select(PERSON_COLS).is("deleted_at", null).ilike("company_name", `%${company}%`);
    const byRole = words.length ? (await atCo.ilike("job_title", `%${words.join(" ")}%`).limit(5)).data : null;
    data = byRole?.length ? byRole : (await supabase.from("contacts").select(PERSON_COLS).is("deleted_at", null).ilike("company_name", `%${company}%`).order("last_contacted_at", { ascending: false, nullsFirst: false }).limit(5)).data;
  }
  // Nothing exact (speech often misspells names): fall back to the fuzzy search.
  if (!data?.length && words.length) {
    const { data: hits } = await supabase.rpc("search_all", { q: [name, company].filter(Boolean).join(" ") });
    const ids = ((hits ?? []) as { kind: string; id: string }[]).filter((h) => h.kind === "contact").map((h) => h.id).slice(0, 5);
    if (ids.length) data = (await supabase.from("contacts").select(PERSON_COLS).in("id", ids).is("deleted_at", null)).data;
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows = ((data ?? []) as any[]).sort((a, b) => Number(b.owner_id === meId) - Number(a.owner_id === meId));
  return rows.slice(0, 5);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function describe(supabase: Supa, rows: any[], meId: string, lang: "en" | "it"): Promise<AssistantPerson[]> {
  const tz = await getTz();
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const today = localDate(new Date(), tz);
  const [acts, deals] = await Promise.all([
    supabase.from("activities").select("contact_id, type, outcome, body, occurred_at").in("contact_id", ids).order("occurred_at", { ascending: false }).limit(40),
    supabase.from("deals").select("contact_id, stage, value").in("contact_id", ids).is("deleted_at", null),
  ]);
  const lastAct = new Map<string, { type: string; outcome: string | null; body: string | null; occurred_at: string }>();
  for (const a of acts.data ?? []) if (!lastAct.has(a.contact_id)) lastAct.set(a.contact_id, a);
  return rows.map((r) => {
    const a = lastAct.get(r.id);
    const open = (deals.data ?? []).filter((d) => d.contact_id === r.id && isOpen(d));
    const co = r.companies;
    const address = [co?.address, co?.city ?? r.city, co?.province ?? r.province].filter(Boolean).join(", ") || null;
    const actText = a ? [label(ACTIVITY_TYPES, a.type, lang), label(ACTIVITY_OUTCOMES, a.outcome, lang)].filter(Boolean).join(", ") + (a.body ? `: ${clip(a.body)}` : "") : null;
    return {
      id: r.id,
      name: r.full_name,
      firstName: r.first_name || r.full_name.split(" ")[0],
      title: r.job_title,
      company: r.company_name,
      companyId: r.company_id,
      phone: r.mobile || r.phone,
      email: r.email,
      emailBad: r.email_status === "bounced" || r.email_status === "invalid",
      address,
      owner: r.profiles?.full_name ?? null,
      mine: r.owner_id === meId,
      status: r.status,
      relationship: r.relationship,
      doNotContact: !!r.do_not_contact,
      lastContact: r.last_contacted_at ? agoText(-daysFrom(r.last_contacted_at, today), lang) : null,
      lastActivity: actText,
      nextStep: r.next_step,
      nextStepWhen: r.next_step_at ? dueText(daysFrom(r.next_step_at, today), lang) : null,
      openDeals: open.length,
      openValue: open.reduce((s, d) => s + Number(d.value ?? 0), 0),
    };
  });
}

/** What is read aloud about one person. Short enough to listen to while driving. */
function speakPerson(p: AssistantPerson, intent: Intent, lang: "en" | "it"): string {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const role = [p.title, p.company].filter(Boolean).join(L(" at ", " en "));
  const parts = [`${p.name}${role ? `, ${role}` : ""}.`];
  if (p.doNotContact) parts.push(L("Careful: marked do not contact.", "Atención: no contactar."));
  parts.push(p.lastContact ? L(`Last contact ${p.lastContact}`, `Último contacto ${p.lastContact}`) + (p.lastActivity ? `: ${p.lastActivity}.` : ".") : L("Never contacted yet.", "Nunca contactado."));
  if (p.nextStep || p.nextStepWhen) parts.push(L(`Next step: ${p.nextStep ?? "follow up"}, ${p.nextStepWhen ?? "no date"}.`, `Próximo paso: ${p.nextStep ?? "volver a contactar"}, ${p.nextStepWhen ?? "sin fecha"}.`));
  if (p.openDeals) parts.push(L(`${p.openDeals} open deal${p.openDeals > 1 ? "s" : ""} worth ${usd(p.openValue)}.`, `${p.openDeals} negocio${p.openDeals > 1 ? "s abiertos" : " abierto"} por ${usd(p.openValue)}.`));
  if (!p.mine && p.owner) parts.push(L(`${p.owner} owns this contact.`, `El contacto es de ${p.owner}.`));
  const missing = (what: string) => L(`There's no ${what} on file.`, `No hay ${what === "phone number" ? "un número" : what === "email" ? "un correo" : "una dirección"} registrado.`);
  if (intent === "call" || intent === "text" || intent === "whatsapp") parts.push(p.phone ? L(`Tap the big button to ${intent === "call" ? "call" : "message"} ${p.firstName}.`, `Toca el botón grande para ${intent === "call" ? "llamar a" : "escribir a"} ${p.firstName}.`) : missing("phone number"));
  if (intent === "email") parts.push(!p.email ? missing("email") : p.emailBad ? L("Careful: this email bounced before.", "Atención: este correo ya rebotó.") : L("Tap the button to write the email.", "Toca el botón para escribir el correo."));
  if (intent === "directions") parts.push(p.address ? L(`Address: ${p.address}. Tap to start directions.`, `Dirección: ${p.address}. Toca para ver cómo llegar.`) : missing("address"));
  return parts.join(" ");
}

function speakList(items: AlertItem[], none: string, intro: (n: number) => string): string {
  if (!items.length) return none;
  const top = items.slice(0, 3).map((a) => `${a.title.split(" · ")[0]}${a.detail ? `, ${a.detail}` : ""}`);
  return `${intro(items.length)} ${top.join(". ")}.`;
}


// ---------------------------------------------------------------------------
// Deals, companies, products and files
// ---------------------------------------------------------------------------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const okId = (s: unknown) => (typeof s === "string" && UUID.test(s) ? s : undefined);
const ACCOUNT_TYPES: Record<string, { en: string; it: string }> = {
  prospect: { en: "prospect", it: "prospecto" }, customer: { en: "customer", it: "cliente" },
  partner: { en: "partner", it: "aliado" }, former_customer: { en: "former customer", it: "ex cliente" },
};
const dayName = (iso: string, lang: "en" | "it") => new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString(lang === "it" ? "es-PE" : "en-US", { month: "long", day: "numeric", timeZone: "UTC" });
const money = (n: number | null | undefined) => (n == null ? "" : `S/ ${Number(n).toFixed(2).replace(/\.00$/, "")}`);
const words = (s: string) => s.split(" ").filter((w) => w.length > 1);

const DEAL_COLS = "id, name, kind, stage, value, expected_close, next_step, next_step_at, stage_changed_at, closed_at, created_at, owner_id, company_id, contact_id, notes";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = any;

async function ownerNames(supabase: Supa, ids: string[]): Promise<Map<string, string>> {
  const uniq = Array.from(new Set(ids.filter(Boolean)));
  if (!uniq.length) return new Map();
  const { data } = await supabase.from("profiles").select("id, full_name").in("id", uniq);
  return new Map((data ?? []).map((p) => [p.id as string, p.full_name as string]));
}

const PRODUCT_COLS = "id, sku, name, category, description, pack_size, unit, notes, price, dist_delivered, retail_fob, retail_delivered, retail_price, shelf_life, retail_unit, case_net_lb, promo, status";

/** The whole active catalog (under 200 items), loaded once per question. */
async function catalog(supabase: Supa): Promise<Row[]> {
  const { data } = await supabase.from("products").select(PRODUCT_COLS).eq("active", true).order("name").limit(1000);
  return data ?? [];
}

/**
 * Products by name, SKU or category: forgiving of typos, extra words ("the FOB of"),
 * Italian spellings and other names of the same thing ("capicola" finds the Coppa).
 */
async function findProducts(supabase: Supa, name: string): Promise<Row[]> {
  if (!name.trim()) return [];
  return rankProducts(name, await catalog(supabase));
}

function productCard(p: Row, lang: "en" | "it"): AssistantCard {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  return {
    kind: "product", id: p.id, title: p.name, subtitle: [p.sku, p.category].filter(Boolean).join(" · "), href: `/catalog?q=${encodeURIComponent(p.sku || p.name)}`,
    facts: ([
      ...(["price", "dist_delivered", "retail_fob", "retail_delivered"] as const).map((c) => [PRICE_LABEL[c][lang], priceText(p, c, lang) ?? ""]),
      ["Promo", promoText(p) ?? ""],
      [L("Suggested shelf price", "Precio de venta al público"), money(p.retail_price)],
      [L("Pack", "Presentación"), p.pack_size ?? ""],
      [L("Shelf life", "Vencimiento"), p.shelf_life ?? ""],
    ] as [string, string][]).filter(([, v]) => v),
  };
}

const ALL_PRICES: PriceAsk = { columns: ["price", "dist_delivered", "retail_fob", "retail_delivered"], perCase: false, promo: false };

function speakProduct(p: Row, lang: "en" | "it", ask: PriceAsk = ALL_PRICES): string {
  const pack = p.pack_size ? `, ${speakable(p.pack_size)}` : "";
  return speakPrices(p, ask, lang, `${speakable(p.name)}${pack}`);
}

/** Deals matching a name, a company or a contact. Open ones first, biggest first. */
async function findDeals(supabase: Supa, name: string, company: string): Promise<Row[]> {
  const term = [name, company].filter(Boolean).join(" ").trim();
  const ws = words(name);
  if (!term) return [];
  const byName = (async () => {
    if (!ws.length) return [] as Row[];
    let q = supabase.from("deals").select(DEAL_COLS).is("deleted_at", null);
    for (const w of ws) q = q.ilike("name", `%${w}%`);
    return ((await q.limit(10)).data ?? []) as Row[];
  })();
  const byCompany = (async () => {
    const { data: cos } = await supabase.from("companies").select("id").is("deleted_at", null).ilike("name_key", `%${company || name}%`).limit(10);
    const ids = (cos ?? []).map((c) => c.id);
    return ids.length ? (((await supabase.from("deals").select(DEAL_COLS).is("deleted_at", null).in("company_id", ids).limit(10)).data ?? []) as Row[]) : [];
  })();
  const byContact = (async () => {
    if (!ws.length) return [] as Row[];
    let q = supabase.from("contacts").select("id").is("deleted_at", null);
    for (const w of ws) q = q.ilike("search_text", `%${w}%`);
    const ids = ((await q.limit(10)).data ?? []).map((c) => c.id);
    return ids.length ? (((await supabase.from("deals").select(DEAL_COLS).is("deleted_at", null).in("contact_id", ids).limit(10)).data ?? []) as Row[]) : [];
  })();
  const all = (await Promise.all([byName, byCompany, byContact])).flat();
  const uniq = Array.from(new Map(all.map((d) => [d.id, d])).values());
  return uniq.sort((a, b) => Number(isOpen(b)) - Number(isOpen(a)) || Number(b.value ?? 0) - Number(a.value ?? 0));
}

async function dealAnswer(supabase: Supa, d: Row, lang: "en" | "it", today: string) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [co, ct, owners] = await Promise.all([
    d.company_id ? supabase.from("companies").select("id, name, address, city, province").eq("id", d.company_id).maybeSingle() : Promise.resolve({ data: null }),
    d.contact_id ? supabase.from("contacts").select("id, full_name, first_name, phone, mobile").eq("id", d.contact_id).maybeSingle() : Promise.resolve({ data: null }),
    ownerNames(supabase, [d.owner_id]),
  ]);
  const company = co.data as Row, contact = ct.data as Row;
  const st = stageInfo(d.stage);
  const value = d.value == null ? null : Number(d.value);
  const inStage = Math.max(0, -daysFrom(d.stage_changed_at, today));
  const next = d.next_step_at ? dueText(daysFrom(d.next_step_at, today), lang) : null;
  const phone = contact ? contact.mobile || contact.phone : null;
  const owner = owners.get(d.owner_id);
  const facts: [string, string][] = ([
    [L("Stage", "Etapa"), `${st[lang]}${st.open ? ` · ${st.probability}%` : ""}`],
    [L("Value", "Valor"), value != null ? usd(value) : ""],
    [L("Type", "Tipo"), label(DEAL_KINDS, d.kind, lang)],
    [L("Expected close", "Cierre esperado"), d.expected_close ? dayName(d.expected_close, lang) : ""],
    [L("Next step", "Próximo paso"), d.next_step || next ? `${d.next_step ?? L("Follow up", "Volver a contactar")}${next ? ` · ${next}` : ""}` : L("None set", "Ninguno")],
    [L("Company", "Empresa"), company?.name ?? ""],
    [L("Contact", "Contacto"), contact?.full_name ?? ""],
    [L("Owner", "Responsable"), owner ?? ""],
  ] as [string, string][]).filter(([, v]) => v);
  const card: AssistantCard = {
    kind: "deal", id: d.id, title: d.name, subtitle: company?.name, facts, href: `/deals?deal=${d.id}`,
    phone, callName: contact?.first_name || contact?.full_name?.split(" ")[0], callId: contact?.id,
    address: company ? [company.address, company.city, company.province].filter(Boolean).join(", ") || null : null,
  };
  const parts = [`${d.name}: ${st[lang]}${value != null ? `, ${usd(value)}` : ""}${st.open ? L(`, ${st.probability} percent`, `, ${st.probability} por ciento`) : ""}.`];
  if (st.open && d.expected_close) parts.push(L(`Expected to close ${dayName(d.expected_close, lang)}.`, `Cierre esperado el ${dayName(d.expected_close, lang)}.`));
  if (st.open) parts.push(d.next_step || next ? L(`Next step: ${d.next_step ?? "follow up"}${next ? `, ${next}` : ""}.`, `Próximo paso: ${d.next_step ?? "volver a contactar"}${next ? `, ${next}` : ""}.`) : L("There's no next step set.", "Sin próximo paso."));
  if (st.open && inStage > 21) parts.push(L(`It has been in this stage ${inStage} days.`, `Está en esta etapa hace ${inStage} días.`));
  if (contact) parts.push(L(`Contact: ${contact.full_name}${company ? ` at ${company.name}` : ""}.`, `Contacto: ${contact.full_name}${company ? ` de ${company.name}` : ""}.`));
  if (phone) parts.push(L(`Say "call" to ring ${card.callName}.`, `Di "llama" para llamar a ${card.callName}.`));
  const ctx: AssistantCtx = { dealId: d.id, companyId: d.company_id ?? undefined, personId: d.contact_id ?? undefined, last: "deal" };
  return { card, say: parts.join(" "), ctx };
}

async function companyAnswer(supabase: Supa, id: string, meId: string, lang: "en" | "it", today: string) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [coRes, pplRes, dealsRes, ordersRes] = await Promise.all([
    supabase.from("companies").select("id, name, account_type, tier, address, city, province, website, owner_id").eq("id", id).maybeSingle(),
    supabase.from("contacts").select(PERSON_COLS).eq("company_id", id).is("deleted_at", null).order("last_contacted_at", { ascending: false, nullsFirst: false }).limit(6),
    supabase.from("deals").select(DEAL_COLS).eq("company_id", id).is("deleted_at", null).limit(50),
    supabase.from("activities").select("occurred_at, contacts!inner(company_id)").eq("outcome", "order").eq("contacts.company_id", id).gte("occurred_at", addDays(today, -365)).limit(500),
  ]);
  const co = coRes.data as Row;
  if (!co) return null;
  const people = await describe(supabase, pplRes.data ?? [], meId, lang);
  const owners = await ownerNames(supabase, [co.owner_id]);
  const open = ((dealsRes.data ?? []) as Row[]).filter(isOpen).sort((a, b) => Number(b.value ?? 0) - Number(a.value ?? 0));
  const openValue = open.reduce((s, d) => s + Number(d.value ?? 0), 0);
  const reorder = reorderStatus(((ordersRes.data ?? []) as Row[]).map((o) => o.occurred_at), today);
  const orderDates = ((ordersRes.data ?? []) as Row[]).map((o) => o.occurred_at as string).sort();
  const lastOrder = orderDates.length ? orderDates[orderDates.length - 1] : null;
  const lastTalk = people.find((p) => p.lastContact);
  const type = ACCOUNT_TYPES[co.account_type]?.[lang] ?? co.account_type;
  const place = [co.city, co.province].filter(Boolean).join(", ");
  const address = [co.address, co.city, co.province].filter(Boolean).join(", ") || null;
  const facts: [string, string][] = ([
    [L("Type", "Tipo"), `${type}${co.tier ? ` · tier ${String(co.tier).toUpperCase()}` : ""}`],
    [L("Where", "Dónde"), place],
    [L("Open deals", "Negocios abiertos"), open.length ? `${open.length} · ${usd(openValue)}` : L("None", "Ninguna")],
    [L("Last order", "Último pedido"), lastOrder ? agoText(-daysFrom(lastOrder, today), lang) : ""],
    [L("Orders every", "Compra cada"), reorder ? L(`~${reorder.every} days`, `~${reorder.every} días`) : ""],
    [L("Last contact", "Último contacto"), lastTalk ? `${lastTalk.lastContact} · ${lastTalk.name}` : L("Never", "Nunca")],
    [L("Owner", "Responsable"), owners.get(co.owner_id) ?? ""],
  ] as [string, string][]).filter(([, v]) => v);
  const first = people.find((p) => p.phone && !p.doNotContact);
  const card: AssistantCard = { kind: "company", id: co.id, title: co.name, subtitle: place, facts, href: `/companies/${co.id}`, phone: first?.phone, callName: first?.firstName, callId: first?.id, address };
  const parts = [`${co.name}, ${type}${place ? L(` in ${place}`, ` en ${place}`) : ""}.`];
  if (open.length) parts.push(L(`${open.length} open deal${open.length > 1 ? "s" : ""} worth ${usd(openValue)}; the biggest is ${open[0].name}, ${stageInfo(open[0].stage).en}.`, `${open.length} negocio${open.length > 1 ? "s abiertos" : " abierto"} por ${usd(openValue)}; el más grande es ${open[0].name}, ${stageInfo(open[0].stage).it}.`));
  if (lastOrder) {
    const due = reorder ? (reorder.dueIn <= 0 ? L(" A reorder is due now.", " La recompra es ahora.") : L(` Next reorder ${dueText(reorder.dueIn, lang)}.`, ` Próxima recompra ${dueText(reorder.dueIn, lang)}.`)) : "";
    parts.push(L(`Last order ${agoText(-daysFrom(lastOrder, today), lang)}${reorder ? `, they order about every ${reorder.every} days` : ""}.`, `Último pedido ${agoText(-daysFrom(lastOrder, today), lang)}${reorder ? `, compran más o menos cada ${reorder.every} días` : ""}.`) + due);
  }
  parts.push(lastTalk ? L(`Last contact ${lastTalk.lastContact}, with ${lastTalk.firstName}.`, `Último contacto ${lastTalk.lastContact}, con ${lastTalk.firstName}.`) : L("Nobody has been contacted yet.", "Aún nadie ha sido contactado."));
  if (people.length) parts.push(L(`People: ${people.slice(0, 3).map((p) => p.name).join(", ")}.`, `Personas: ${people.slice(0, 3).map((p) => p.name).join(", ")}.`));
  else parts.push(L("No people on file yet.", "Ninguna persona registrada."));
  const ctx: AssistantCtx = { companyId: co.id, personId: (lastTalk ?? first ?? people[0])?.id, dealId: open[0]?.id, last: "company" };
  return { card, people: people.length > 1 ? people : [], say: parts.join(" "), ctx, deals: open };
}

async function findCompanies(supabase: Supa, term: string): Promise<Row[]> {
  if (!term.trim()) return [];
  const { data } = await supabase.from("companies").select("id, name, city").is("deleted_at", null).ilike("name_key", `%${term}%`).limit(5);
  if (data?.length) return data;
  const ws = words(term);
  if (ws.length < 2) return [];
  let q = supabase.from("companies").select("id, name, city").is("deleted_at", null);
  for (const w of ws) q = q.ilike("name_key", `%${w}%`);
  return (await q.limit(5)).data ?? [];
}

// ---------------------------------------------------------------------------
// The answer
// ---------------------------------------------------------------------------

const QUESTION = /\b(what is|what's|whats|what are|what does|what do|what means|who is|define|explain|meaning of|mean|means|tell me about|difference between|che cos'?e|cos'?e|cosa significa|cosa vuol dire|spiegami|cosa sono|che differenza|cosa e)\b/;
const TERM_FILLER = new Set("difference differenza tra fra a an the of is are does do it that this mean means meaning about me tell what whats what's who define explain between and or un una il lo la le di che cosa cos'e cos e significa vuol dire spiegami e".split(" "));

/** The definition of one or two trade words, with the catalog products that carry that name. */
async function termAnswer(supabase: Supa, terms: Term[], lang: "en" | "it", base: Omit<AssistantReply, "say">): Promise<AssistantReply> {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const shown = terms.slice(0, 2);
  const cards: AssistantCard[] = [];
  const have: string[] = [];
  let lastProduct: string | undefined;
  for (const t of shown) {
    if (t.kind !== "product" && t.id !== "samples") continue;
    let found: Row[] = [];
    for (const n of namesFor(t)) { found = await findProducts(supabase, n); if (found.length) break; }
    for (const p of found.slice(0, 3)) {
      if (cards.some((c) => c.id === p.id)) continue;
      cards.push(productCard(p, lang));
      have.push(speakable(p.name));
      lastProduct = p.id;
    }
  }
  const defs = shown.map((t) => (lang === "it" ? t.it : t.en)).join(" ");
  const product = shown.some((t) => t.kind === "product");
  const catalog = !product ? "" : have.length
    ? L(` In our catalog: ${have.slice(0, 4).join(", ")}.`, ` En nuestro catálogo: ${have.slice(0, 4).join(", ")}.`)
    : L(" I don't see it in our catalog yet.", " Aún no lo veo en nuestro catálogo.");
  return { ...base, intent: "lookup", cards, ctx: { ...base.ctx, ...(cards.length === 1 && lastProduct ? { productId: lastProduct, last: "product" as const } : {}) },
    link: product ? { href: `/catalog?q=${encodeURIComponent(shown[0].name)}`, label: L("Search the catalog", "Buscar en el catálogo") } : undefined,
    say: defs + catalog };
}

/** Nothing matched: say so, offer the nearest words and where to look, rather than going quiet. */
function missAnswer(term: string, lang: "en" | "it", base: Omit<AssistantReply, "say">, what: "anything" | "product" = "anything"): AssistantReply {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const near = suggest(term);
  const did = near.length ? L(` Did you mean ${near.map((t) => t.name).join(" or ")}? Say "what is ${near[0].name}".`, ` ¿Quizás quisiste decir ${near.map((t) => t.name).join(" o ")}? Di "qué es ${near[0].name}".`) : "";
  return { ...base, intent: "lookup", link: { href: `/catalog?q=${encodeURIComponent(term)}`, label: L("Search the catalog", "Buscar en el catálogo") },
    say: (what === "product"
      ? L(`I couldn't find a product called ${term}.`, `No encuentro un producto llamado ${term}.`)
      : L(`I don't know "${term}" yet, and I couldn't find it in the CRM.`, `No conozco "${term}" y no lo encuentro en el CRM.`))
      + did + L(" Try the catalog search, the search bar at the top, or ask a manager to add it. I can explain salumi, cuts, labels like DOP, and trade terms like FOB.", " Prueba la búsqueda en el catálogo, la barra de búsqueda arriba, o pide a un encargado que lo agregue. Puedo explicar productos, diseños, telas y tallas.") };
}

export async function askAssistant(input: string, context?: AssistantCtx, alternatives?: string[], device?: "phone" | "laptop"): Promise<AssistantReply> {
  const first = await answerOne(input, context, device);
  // The microphone offers its other guesses; if the first reading found nothing, try them.
  if (alternatives?.length && !first.people.length && !first.cards.length && !first.items.length && /couldn'?t find|don'?t know|non trovo|non conosco|who should|chi devo|what should i look up|cosa cerco/i.test(first.say)) {
    for (const alt of alternatives.slice(0, 4)) {
      if (!alt || alt.trim().toLowerCase() === String(input).trim().toLowerCase()) continue;
      const r = await answerOne(alt, context, device);
      if (r.people.length || r.cards.length || r.items.length) return r;
    }
  }
  return first;
}

async function answerOne(input: string, context?: AssistantCtx, device?: "phone" | "laptop"): Promise<AssistantReply> {
  const me = await requireProfile();
  const tz = await getTz();
  const { lang } = await getT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const supabase = await createClient();
  const today = localDate(new Date(), tz);
  // Mishearings of our trade words ("cuppa", "gabagool", "pro shoot oh") become the standard word first.
  const heardInput = normalizeSpeech(String(input ?? "").slice(0, 300));
  const parsed = parseCommand(heardInput);
  const { intent, company, ref } = parsed;
  let { name } = parsed;
  const prev: AssistantCtx = {
    personId: okId(context?.personId), companyId: okId(context?.companyId), dealId: okId(context?.dealId), productId: okId(context?.productId),
    last: ["person", "company", "deal", "product"].includes(context?.last as string) ? context!.last : undefined,
  };
  const base = { intent, people: [] as AssistantPerson[], items: [] as AssistantReply["items"], cards: [] as AssistantCard[], ctx: prev };
  const asItems = (list: AlertItem[]) => list.slice(0, 8).map((a) => ({ title: a.title, detail: a.detail, href: a.href }));
  const personCtx = (p: AssistantPerson): AssistantCtx => ({ ...prev, personId: p.id, companyId: p.companyId ?? undefined, last: "person" });


  // ---- "Schedule a call with Tom tomorrow at 3" and "log my meeting with Tom" ----
  if ((intent === "schedule" || intent === "log") && parsed.plan) {
    const plan = parsed.plan;
    let rows: Awaited<ReturnType<typeof findPeople>> = [];
    if (!name && !company && prev.personId) {
      rows = ((await supabase.from("contacts").select(PERSON_COLS).eq("id", prev.personId).is("deleted_at", null).limit(1)).data ?? []) as typeof rows;
    } else if (name || company) rows = await findPeople(supabase, name, company, me.id);
    if (!rows.length) {
      return { ...base, say: name || company
        ? L(`I couldn't find anyone called ${[name, company].filter(Boolean).join(" at ")}. Try the full name, for example: ${intent === "schedule" ? "schedule a call with Liliana at Eataly tomorrow at 3" : "log a call with Liliana at Eataly"}.`, `No encuentro a ${[name, company].filter(Boolean).join(" de ")}. Prueba con el nombre completo.`)
        : L(intent === "schedule" ? "Who is it with? Say it like: schedule a call with Liliana tomorrow at 3." : "Who was it with? Say it like: log a call with Liliana.", intent === "schedule" ? "¿Con quién? Por ejemplo: agenda una llamada con Lucía mañana a las 3." : "¿Con quién? Por ejemplo: registra una llamada con Lucía.") };
    }
    const people = await describe(supabase, rows, me.id, lang);
    if (people.length > 1) {
      const list = people.map((p) => [p.name, p.company].filter(Boolean).join(L(" at ", " de "))).join("; ");
      return { ...base, people, say: L(`I found ${people.length}: ${list}. Say the full name or the company, for example: ${intent === "schedule" ? "schedule a call with" : "log a call with"} ${people[0].firstName} at ${people[0].company ?? "their company"}.`, `Encontré ${people.length}: ${list}. Dime el nombre completo o la empresa.`) };
    }
    const p = people[0];
    const kindIt = { call: "chiamata", meeting: "incontro", visit: "visita", message: "messaggio", email: "email" }[plan.kind];
    const kindEn = { call: "Call", meeting: "Meeting", visit: "Visit", message: "Message", email: "Email" }[plan.kind];
    const ctxOut = personCtx(p);
    if (intent === "schedule") {
      if (!plan.date) return { ...base, people, ctx: ctxOut, say: L(`When should I schedule it with ${p.firstName}? Say it like: ${kindEn.toLowerCase()} with ${p.firstName} tomorrow at 3 PM, or Monday morning.`, `¿Cuándo? Por ejemplo: ${kindIt} con ${p.firstName} mañana a las 15.`) };
      const time = plan.time ?? "09:00";
      const startIso = whenToIso(plan.date, time, tz);
      if (Date.parse(startIso) < Date.now() - 3600_000) return { ...base, people, ctx: ctxOut, say: L("That time has already passed. Give me a time in the future.", "Esa hora ya pasó. Dame un horario futuro.") };
      const spokenWhen = plan.date === today ? L("today", "hoy") : plan.date === addDays(today, 1) ? L("tomorrow", "mañana") : fmtDate(startIso, lang);
      const whenText = `${fmtDate(startIso, lang)} ${fmtTime(startIso, lang, tz)}`;
      // Calls, meetings and visits go through the same path as the contact page: My Day + the rep's own calendar when connected.
      if (plan.kind === "call" || plan.kind === "meeting" || plan.kind === "visit") {
        const r = await scheduleMeeting({ contactId: p.id, kind: plan.kind, startIso, minutes: plan.kind === "call" ? 30 : 60, lang });
        if ("error" in r) return { ...base, people, ctx: ctxOut, say: L("I couldn't save it: " + r.error, "No pude guardarlo: " + r.error) };
        const cal = r.pushed ? (r.provider === "google" ? "Google Calendar" : "Outlook") : null;
        return { ...base, people, ctx: ctxOut,
          calendar: r.pushed ? undefined : { title: r.title, whenText, google: r.google, ics: r.ics, href: `/contacts/${p.id}` },
          done: { href: `/contacts/${p.id}`, label: L(`Open ${p.firstName}`, `Abrir ${p.firstName}`) },
          say: L(`Done. ${kindEn} with ${p.firstName} ${spokenWhen} at ${fmtTime(startIso, lang, tz)}${plan.time ? "" : ", I picked 9 AM since you gave no time"}. ${cal ? `It is on My Day and in your ${cal}.` : "It is on your My Day list. Tap Add to calendar to put it in your phone's calendar now."}`, `Listo. ${kindIt[0].toUpperCase() + kindIt.slice(1)} con ${p.firstName} ${spokenWhen} a las ${fmtTime(startIso, lang, tz)}${plan.time ? "" : ", elegí las 9 porque no dijiste la hora"}. ${cal ? `Está en Mi día y en tu ${cal}.` : "Está en tu día. Toca Agregar al calendario para ponerla ya en el calendario del celular."}`) };
      }
      const title = `${L(kindEn, kindIt[0].toUpperCase() + kindIt.slice(1))}: ${p.name}${p.company ? ` (${p.company})` : ""}`;
      const taskKind = plan.kind === "email" ? "email" : "follow_up";
      const { error } = await supabase.from("tasks").insert({ title, due_at: startIso, kind: taskKind, assignee_id: me.id, contact_id: p.id, company_id: p.companyId });
      if (error) return { ...base, people, ctx: ctxOut, say: L("I couldn't save it: " + error.message, "No pude guardarlo: " + error.message) };
      const links = timedCalendarLinks(title, startIso, 30, [p.phone, p.email, `Open in the CRM`].filter(Boolean).join("\n"));
      return { ...base, people, ctx: ctxOut,
        calendar: { title, whenText, ...links, href: `/contacts/${p.id}` },
        done: { href: `/contacts/${p.id}`, label: L(`Open ${p.firstName}`, `Abrir ${p.firstName}`) },
        say: L(`Done. ${kindEn} with ${p.firstName} ${spokenWhen} at ${fmtTime(startIso, lang, tz)}${plan.time ? "" : ", I picked 9 AM since you gave no time"}. It is on your My Day list${""}. Tap Add to calendar to put it in your phone's calendar now.`, `Listo. ${kindIt[0].toUpperCase() + kindIt.slice(1)} con ${p.firstName} ${spokenWhen} a las ${fmtTime(startIso, lang, tz)}${plan.time ? "" : ", elegí las 9 porque no dijiste la hora"}. Está en tu día. Toca Agregar al calendario para ponerla ya en el calendario del celular.`) };
    }
    // log
    const type = plan.kind === "message" ? "message" : plan.kind;
    const when = plan.date ? whenToIso(plan.date, plan.time ?? "12:00", tz) : new Date().toISOString();
    const at = Date.parse(when) > Date.now() ? new Date().toISOString() : when;
    const { error } = await supabase.from("activities").insert({ type, outcome: plan.outcome, body: String(input ?? "").trim().slice(0, 300) || null, contact_id: p.id, company_id: p.companyId, owner_id: me.id, occurred_at: at });
    if (error) return { ...base, people, ctx: ctxOut, say: L("I couldn't save it: " + error.message, "No pude guardarlo: " + error.message) };
    const outLabel = plan.outcome ? label(ACTIVITY_OUTCOMES, plan.outcome, lang).toLowerCase() : "";
    return { ...base, people, ctx: ctxOut, done: { href: `/contacts/${p.id}`, label: L(`Open ${p.firstName}`, `Abrir ${p.firstName}`) },
      say: L(`Logged: ${kindEn.toLowerCase()} with ${p.firstName}${outLabel ? `, ${outLabel}` : ""}. Want a follow-up? Say: schedule a call with ${p.firstName} next week.`, `Registrado: ${kindIt} con ${p.firstName}${outLabel ? `, ${outLabel}` : ""}. ¿Quieres un seguimiento? Di: agenda una llamada con ${p.firstName} la próxima semana.`) };
  }

  // ---- "Where is the map?" "How do I add a contact?" "Take me to deals": from the built-in guide ----
  if (intent === "guide") {
    const manager = isManager(me);
    if (parsed.guide === "tour" || !name) {
      return { ...base, items: TOUR.filter((t) => manager || !t.managerOnly).map((t) => ({ title: t[lang], detail: "", href: t.href })),
        say: L("Here is the whole app in one list. Tap a line to go there. Or ask me, for example: where is the map, how do I add a contact, how do I link my calendar.", "Aquí está toda la app en una lista. Toca una fila para ir. O pregúntame, por ejemplo: dónde está el mapa, cómo agrego un contacto, cómo conecto el calendario.") };
    }
    const topic = TOPICS.find((t) => t.id === name);
    if (!topic) return { ...base, say: L("I'm not sure where that is. Say \"help me navigate\" for a tour.", "No sé dónde está. Di \"guíame\" para un recorrido.") };
    if (topic.managerOnly && !manager) {
      return { ...base, say: L(`${topic.title.en} is for managers, so it isn't in your menu. Ask your manager if you need something from it.`, `${topic.title.it} es para encargados, por eso no está en tu menú. Pregunta a tu encargado si necesitas algo.`) };
    }
    const where = device === "phone" ? topic.phone[lang] : device === "laptop" ? topic.laptop[lang] : `${topic.laptop[lang]} ${L("On a phone: ", "Desde el celular: ")}${topic.phone[lang]}`;
    const go = parsed.guide === "go" && !!topic.href;
    return { ...base, intent: "guide",
      guide: { title: topic.title[lang], steps: topic.steps?.[lang] ?? [], href: topic.href, go },
      say: go ? L(`Opening ${topic.title.en}.`, `Abro ${topic.title.it}.`) : where };
  }

  if (intent === "help") {
    return { ...base, say: L(
      "Ask me anything in the CRM. Try: call Liliana. Schedule a meeting with Liliana Monday at 10. Log my call with Liliana. Tell me about Eataly. How's the Eataly deal? What's the FOB of mortadella? Prep me for Eataly. What did Michele do this week? Next trade shows. Which deals are stuck? What's closing this month? What is a coppa? Where is the map? How do I add a contact? Take me to deals. What do I have today?",
      "Pregúntame lo que sea del CRM. Prueba: llama a Lucía. Agenda una reunión con Lucía el lunes a las 10. Registra la llamada con Lucía. Háblame de Billabong. ¿Cómo va el negocio con Billabong? Precio de la toalla Golden Panic. Prepárame para Billabong. ¿Qué hizo el equipo esta semana? Próximas ferias. ¿Qué negocios están parados? ¿Qué cierra este mes? ¿Dónde está el mapa? ¿Cómo agrego un contacto? Llévame a los negocios. ¿Qué tengo hoy?",
    ) };
  }

  // ---- Meeting prep: who they are, what happened last, what's open, what to bring up ----
  if (intent === "brief") {
    let companyId: string | undefined, person: AssistantPerson | undefined;
    if (name || company) {
      const rows = name ? await findPeople(supabase, name, company, me.id) : [];
      const nameHit = rows.find((r) => words(name).every((w) => String(r.full_name ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").includes(w)));
      if (nameHit) { person = (await describe(supabase, [nameHit], me.id, lang))[0]; companyId = person?.companyId ?? undefined; }
      else companyId = (await findCompanies(supabase, company || name))[0]?.id;
    } else {
      companyId = prev.companyId;
      if (prev.personId && prev.last === "person") {
        const { data } = await supabase.from("contacts").select(PERSON_COLS).eq("id", prev.personId).is("deleted_at", null).limit(1);
        person = (await describe(supabase, data ?? [], me.id, lang))[0];
        companyId = person?.companyId ?? companyId;
      }
    }
    if (!companyId && !person) {
      return { ...base, say: name || company ? L(`I couldn't find ${name || company} to prepare. Try the company name: "prep me for Eataly".`, `No encuentro a ${name || company}. Prueba con la empresa: "prepárame para Billabong".`) : L("Who is the meeting with? Say: prep me for Eataly.", "¿Con quién es la reunión? Di: prepárame para Billabong.") };
    }
    const co = companyId ? await companyAnswer(supabase, companyId, me.id, lang, today) : null;
    let acts = supabase.from("activities").select("id, type, outcome, subject, body, occurred_at, contact_id, contacts(full_name)").order("occurred_at", { ascending: false }).limit(6);
    acts = companyId ? acts.eq("company_id", companyId) : acts.eq("contact_id", person!.id);
    let tasks = supabase.from("tasks").select("id, title, due_at, status").eq("status", "open").order("due_at", { ascending: true }).limit(5);
    tasks = companyId ? tasks.eq("company_id", companyId) : tasks.eq("contact_id", person!.id);
    const [{ data: actRows }, { data: taskRows }] = await Promise.all([acts, tasks.then((r) => (r.error ? { data: [] } : r))]);
    const history = ((actRows ?? []) as Row[]).map((a) => ({
      title: `${label(ACTIVITY_TYPES, a.type, lang)}${a.outcome ? ` · ${label(ACTIVITY_OUTCOMES, a.outcome, lang)}` : ""} · ${fmtDate(a.occurred_at, lang, tz)}`,
      detail: clip([a.contacts?.full_name, a.subject, a.body].filter(Boolean).join(": ") || L("No notes", "Sin notas")),
      href: a.contact_id ? `/contacts/${a.contact_id}` : companyId ? `/companies/${companyId}` : "/",
    }));
    const open = ((taskRows ?? []) as Row[]).map((t) => ({ title: L(`To do: ${t.title}`, `Por hacer: ${t.title}`), detail: t.due_at ? dueText(daysFrom(t.due_at, today), lang) : "", href: companyId ? `/companies/${companyId}` : `/contacts/${person!.id}` }));
    const parts: string[] = [];
    if (person) parts.push(L(`${person.name}${person.title ? `, ${person.title}` : ""}${person.company ? ` at ${person.company}` : ""}. Last contact ${person.lastContact ?? "never"}.${person.nextStep ? ` Next step on file: ${person.nextStep}.` : ""}`, `${person.name}${person.title ? `, ${person.title}` : ""}${person.company ? ` de ${person.company}` : ""}. Último contacto ${person.lastContact ?? "nunca"}.${person.nextStep ? ` Próximo paso: ${person.nextStep}.` : ""}`));
    if (co) parts.push(co.say);
    const lastNote = ((actRows ?? []) as Row[]).find((a) => a.body || a.subject);
    if (lastNote) parts.push(L(`Last note, ${agoText(-daysFrom(lastNote.occurred_at, today), lang)}: ${clip(lastNote.subject || lastNote.body, 140)}.`, `Última nota, ${agoText(-daysFrom(lastNote.occurred_at, today), lang)}: ${clip(lastNote.subject || lastNote.body, 140)}.`));
    if (open.length) parts.push(L(`${open.length} open task${open.length > 1 ? "s" : ""}: ${open[0].title.replace(/^To do: /, "")}.`, `${open.length} tareas abiertas: ${open[0].title.replace(/^Por hacer: /, "")}.`));
    if (co?.deals?.length) parts.push(L(`Bring up ${co.deals[0].name}: ${co.deals[0].next_step ? `next step is ${co.deals[0].next_step}` : "it has no next step yet"}.`, `Habla de ${co.deals[0].name}: ${co.deals[0].next_step ? `próximo paso ${co.deals[0].next_step}` : "aún no tiene próximo paso"}.`));
    return { ...base, intent: "brief", cards: co ? [co.card] : [], people: person ? [person] : co?.people ?? [], items: [...open, ...history].slice(0, 8),
      ctx: co ? { ...co.ctx, ...(person ? { personId: person.id } : {}) } : person ? personCtx(person) : prev,
      say: parts.join(" ") };
  }

  // ---- Activity recap: mine, a rep's, or the team's, for a calendar period ----
  if (intent === "activity") {
    const span = spanRange(parsed.span ?? "week", today);
    const { data: profs } = await supabase.from("profiles").select("id, full_name, active, role, territory").limit(200);
    const people = (profs ?? []) as Row[];
    const fold = (x: string) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    const rep = name ? people.find((p) => words(name).every((w) => fold(p.full_name ?? "").split(/\s+/).some((t) => t === w || t.startsWith(w) || editDistance(t, w) <= 1))) : null;
    if (name && !rep) return { ...base, say: L(`I don't know an Account Executive called ${name}. Say a first name from the team, or "team activity this week".`, `No conozco a un vendedor llamado ${name}. Di un nombre del equipo, o "actividad del equipo esta semana".`) };
    const whoIds = parsed.team && !rep ? null : [rep ? rep.id : me.id];
    let q = supabase.from("activities").select("id, type, outcome, subject, occurred_at, owner_id, contact_id, company_id, contacts(full_name, company_name)")
      .gte("occurred_at", whenToIso(span.from, "00:00", tz)).lt("occurred_at", whenToIso(addDays(span.to, 1), "00:00", tz)).order("occurred_at", { ascending: false }).limit(3000);
    if (whoIds) q = q.in("owner_id", whoIds);
    const { data } = await q;
    const acts = (data ?? []) as Row[];
    const byType = new Map<string, number>();
    for (const a of acts) byType.set(a.type, (byType.get(a.type) ?? 0) + 1);
    const orders = acts.filter((a) => a.outcome === "order").length;
    const counts = [...byType.entries()].sort((a, b) => b[1] - a[1]).map(([t, n]) => `${n} ${label(ACTIVITY_TYPES, t, lang).toLowerCase()}`).join(", ");
    const who = rep ? (rep.id === me.id ? L("You", "Tú") : rep.full_name.split(" ")[0]) : whoIds ? L("You", "Tú") : L("The team", "El equipo");
    const spanTxt = span[lang];
    let byRep = "";
    if (!whoIds) {
      const per = new Map<string, number>();
      for (const a of acts) per.set(a.owner_id, (per.get(a.owner_id) ?? 0) + 1);
      const nameOf = new Map(people.map((p) => [p.id, String(p.full_name ?? "?").split(" ")[0]]));
      const quiet = people.filter((p) => sellsTerritory(p) && !per.has(p.id)).map((p) => nameOf.get(p.id)).filter(Boolean);
      byRep = L(` By Account Executive: ${[...per.entries()].sort((a, b) => b[1] - a[1]).map(([id, n]) => `${nameOf.get(id) ?? "?"} ${n}`).join(", ")}.`, ` Por vendedor: ${[...per.entries()].sort((a, b) => b[1] - a[1]).map(([id, n]) => `${nameOf.get(id) ?? "?"} ${n}`).join(", ")}.`)
        + (quiet.length ? L(` Nothing logged by ${quiet.join(", ")}.`, ` Nada registrado por ${quiet.join(", ")}.`) : "");
    }
    const otherRep = rep && rep.id !== me.id && !isManager(me);
    const say = acts.length
      ? L(`${who} logged ${acts.length} activit${acts.length > 1 ? "ies" : "y"} ${spanTxt}: ${counts}${orders ? `, with ${orders} order${orders > 1 ? "s" : ""}` : ""}.`, `${who} ${whoIds && !rep ? "registraste" : "registró"} ${acts.length} actividades ${spanTxt}: ${counts}${orders ? `, con ${orders} pedido${orders > 1 ? "s" : ""}` : ""}.`) + byRep
      : L(`${who === "You" ? "You have" : `${who} has`} nothing logged ${spanTxt}.`, `Ninguna actividad registrada ${spanTxt}.`) + (otherRep ? L(" You may only see your own activity.", " Quizás solo puedes ver tus actividades.") : "") + byRep;
    const ownerName = new Map(people.map((p) => [p.id, String(p.full_name ?? "")]));
    return { ...base, intent: "activity", link: { href: "/log", label: L("Open the sales log", "Abrir el registro de ventas") },
      items: acts.slice(0, 8).map((a) => ({ title: `${label(ACTIVITY_TYPES, a.type, lang)} · ${[a.contacts?.full_name, a.contacts?.company_name].filter(Boolean).join(" · ") || "—"}`, detail: [fmtDate(a.occurred_at, lang, tz), !whoIds ? ownerName.get(a.owner_id)?.split(" ")[0] : null, a.outcome ? label(ACTIVITY_OUTCOMES, a.outcome, lang) : null, a.subject].filter(Boolean).join(" · "), href: a.contact_id ? `/contacts/${a.contact_id}` : a.company_id ? `/companies/${a.company_id}` : "/log" })),
      say };
  }

  // ---- Trade shows: what's next, one show, who we met there, what they cost ----
  if (intent === "shows") {
    const { data } = await supabase.from("trade_shows").select("id, name, kind, city, state, starts_on, ends_on, booth_cost, travel_cost, hotel_cost, other_cost, attendees").is("deleted_at", null).order("starts_on").limit(500);
    const shows = (data ?? []) as Row[];
    const fold = (x: string) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    const named = name ? shows.filter((s) => words(name).every((w) => fold(s.name).split(/[^a-z0-9]+/).some((t) => t === w || t.startsWith(w) || (w.length > 3 && editDistance(t, w) <= 1)))) : [];
    const cost = (s: Row) => Number(s.booth_cost) + Number(s.travel_cost) + Number(s.hotel_cost) + Number(s.other_cost);
    const when = (s: Row) => `${dayName(s.starts_on, lang)}${s.ends_on && s.ends_on !== s.starts_on ? `–${dayName(s.ends_on, lang)}` : ""}`;
    const where = (s: Row) => [s.city, s.state].filter(Boolean).join(", ");
    if (name && !named.length) return { ...base, link: { href: "/shows", label: L("Open shows", "Abrir las ferias") }, say: L(`I couldn't find a show called ${name}.`, `No encuentro una feria llamada ${name}.`) };
    // Pick the next one of that name, or the most recent if all are past.
    const one = named.length ? named.find((s) => (s.ends_on ?? s.starts_on) >= today) ?? named[named.length - 1] : null;
    const showItem = (s: Row) => ({ title: editionLabel(s), detail: [when(s), where(s), cost(s) ? usd(cost(s)) : null].filter(Boolean).join(" · "), href: `/shows/${s.id}` });
    if (parsed.show === "people") {
      const target = one ?? [...shows].reverse().find((s) => s.starts_on <= today);
      if (!target) return { ...base, say: L("Which show? Say: who did we meet at Summer Fancy Food.", "¿Qué feria? Di: a quién conocimos en la feria de verano.") };
      const [{ data: met, count }, { count: listCount }] = await Promise.all([
        supabase.from("contacts").select("id, full_name, company_name, owner_id, next_step_at, last_contacted_at", { count: "exact" }).eq("trade_show_id", target.id).is("deleted_at", null).order("last_contacted_at", { ascending: true, nullsFirst: true }).limit(8),
        supabase.from("show_attendees").select("id", { count: "exact", head: true }).eq("show_id", target.id),
      ]);
      const list = (met ?? []) as Row[];
      const untouched = list.filter((c) => !c.last_contacted_at).length;
      return { ...base, intent: "shows", link: { href: `/shows/${target.id}`, label: editionLabel(target) },
        items: list.map((c) => ({ title: [c.full_name, c.company_name].filter(Boolean).join(" · "), detail: c.last_contacted_at ? L(`Last contact ${agoText(-daysFrom(c.last_contacted_at, today), lang)}`, `Último contacto ${agoText(-daysFrom(c.last_contacted_at, today), lang)}`) : L("Not contacted since the show", "Sin recontacto después de la feria"), href: `/contacts/${c.id}` })),
        say: (count ? L(`${count} contact${count > 1 ? "s" : ""} in the CRM from ${target.name}.`, `${count} contacto${count > 1 ? "s" : ""} en el CRM de ${target.name}.`) : L(`No contacts in the CRM are linked to ${target.name} yet.`, `Ningún contacto del CRM está vinculado a ${target.name}.`))
          + (untouched ? L(` ${untouched} of those shown have not been contacted since.`, ` ${untouched} de ellos no fueron recontactados.`) : "")
          + (listCount ? L(` The attendee list has ${listCount} names.`, ` La lista de asistentes tiene ${listCount} nombres.`) : "") };
    }
    if (parsed.show === "cost") {
      const y = today.slice(0, 4);
      const pool = one ? [one] : shows.filter((s) => s.starts_on.startsWith(y));
      const total = pool.reduce((t, s) => t + cost(s), 0);
      const top = [...pool].sort((a, b) => cost(b) - cost(a)).slice(0, 3);
      return { ...base, intent: "shows", link: { href: "/shows", label: L("Open shows", "Abrir las ferias") }, items: top.map(showItem),
        say: one ? L(`${one.name} costs ${usd(total)}: booth ${usd(Number(one.booth_cost))}, travel ${usd(Number(one.travel_cost))}, hotel ${usd(Number(one.hotel_cost))}, other ${usd(Number(one.other_cost))}.`, `${one.name} cuesta ${usd(total)}: stand ${usd(Number(one.booth_cost))}, viaje ${usd(Number(one.travel_cost))}, hotel ${usd(Number(one.hotel_cost))}, otros ${usd(Number(one.other_cost))}.`)
          : L(`${pool.length} shows in ${y}, ${usd(total)} budgeted. Biggest: ${top.map((s) => `${s.name} ${usd(cost(s))}`).join(", ")}.`, `${pool.length} ferias en ${y}, ${usd(total)} de presupuesto. Las más caras: ${top.map((s) => `${s.name} ${usd(cost(s))}`).join(", ")}.`) };
    }
    if (one) {
      const names = await ownerNames(supabase, one.attendees ?? []);
      const going = [...names.values()].map((n) => n.split(" ")[0]);
      const past = (one.ends_on ?? one.starts_on) < today;
      return { ...base, intent: "shows", link: { href: `/shows/${one.id}`, label: one.name }, items: [showItem(one)],
        say: L(`${one.name} ${past ? "was" : "is"} ${when(one)}${where(one) ? ` in ${where(one)}` : ""}.${going.length ? ` Going: ${going.join(", ")}.` : " Nobody is down to attend yet."}${cost(one) ? ` Budget ${usd(cost(one))}.` : ""}`,
          `${one.name} ${past ? "fue" : "es"} ${when(one)}${where(one) ? ` en ${where(one)}` : ""}.${going.length ? ` Asisten: ${going.join(", ")}.` : " Aún nadie está anotado."}${cost(one) ? ` Presupuesto ${usd(cost(one))}.` : ""}`) };
    }
    const next = shows.filter((s) => (s.ends_on ?? s.starts_on) >= today);
    return { ...base, intent: "shows", link: { href: "/shows", label: L("Open shows", "Abrir las ferias") }, items: next.slice(0, 8).map(showItem),
      say: next.length ? L(`Next ${Math.min(3, next.length)} shows: ${next.slice(0, 3).map((s) => `${s.name}, ${when(s)}${where(s) ? ` in ${where(s)}` : ""}`).join("; ")}.`, `Próximas ferias: ${next.slice(0, 3).map((s) => `${s.name}, ${when(s)}${where(s) ? ` en ${where(s)}` : ""}`).join("; ")}.`)
        : L("No upcoming shows are planned. Add them on the Shows page.", "Ninguna feria programada. Agrégalas en la página Ferias.") };
  }

  // ---- Deals that need a push, and deals closing in a period ----
  if (intent === "stuck" || intent === "closing") {
    const team = !!parsed.team && isManager(me);
    let q = supabase.from("deals").select("id, name, kind, stage, value, expected_close, next_step, next_step_at, stage_changed_at, closed_at, created_at, owner_id, company_id, contact_id").is("deleted_at", null);
    if (!team) q = q.eq("owner_id", me.id);
    const { data } = await q.limit(1000);
    const open = ((data ?? []) as DealRow[]).filter(isOpen).map((d) => ({ ...d, value: d.value == null ? null : Number(d.value) }));
    const names = team ? await ownerNames(supabase, open.map((d) => d.owner_id)) : new Map<string, string>();
    const whose = (d: DealRow) => (team ? ` · ${(names.get(d.owner_id) ?? "").split(" ")[0]}` : "");
    if (intent === "stuck") {
      const why = (d: DealRow) => {
        const w = dealWarning(d, today);
        return w === "no_next_step" ? L("no next step", "sin próximo paso") : w === "overdue" ? L("next step overdue", "próximo paso vencido") : w === "stuck" ? L(`${Math.max(0, -daysFrom(d.stage_changed_at, today))} days in ${stageInfo(d.stage).en}`, `${Math.max(0, -daysFrom(d.stage_changed_at, today))} días en ${stageInfo(d.stage).it}`) : null;
      };
      const list = open.map((d) => ({ d, w: why(d) })).filter((x) => x.w).sort((a, b) => (b.d.value ?? 0) - (a.d.value ?? 0));
      return { ...base, intent: "stuck", link: { href: "/deals", label: L("Open the deals board", "Abrir los negocios") },
        items: list.slice(0, 8).map(({ d, w }) => ({ title: d.name, detail: `${usd(d.value ?? 0)} · ${w}${whose(d)}`, href: `/deals?deal=${d.id}` })),
        ctx: list[0] ? { ...prev, dealId: list[0].d.id, last: "deal" } : prev,
        say: list.length ? L(`${list.length} deal${list.length > 1 ? "s need" : " needs"} a push, worth ${usd(list.reduce((t, x) => t + (x.d.value ?? 0), 0))}. Biggest: ${list.slice(0, 3).map(({ d, w }) => `${d.name}, ${w}`).join("; ")}.`, `${list.length} negocio${list.length > 1 ? "s por impulsar" : " por impulsar"}, por ${usd(list.reduce((t, x) => t + (x.d.value ?? 0), 0))}. Los más grandes: ${list.slice(0, 3).map(({ d, w }) => `${d.name}, ${w}`).join("; ")}.`)
          : L("No deals are stuck. Every open deal has a next step on time.", "Ningún negocio parado. Cada negocio abierto tiene un próximo paso a tiempo.") };
    }
    const span = spanRange(parsed.span ?? "month", today);
    const closing = open.filter((d) => d.expected_close && d.expected_close >= span.from && d.expected_close <= span.to).sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
    const late = open.filter((d) => d.expected_close && d.expected_close < today).length;
    const total = closing.reduce((t, d) => t + (d.value ?? 0), 0);
    const w = closing.reduce((t, d) => t + weighted(d), 0);
    return { ...base, intent: "closing", link: { href: "/deals", label: L("Open the deals board", "Abrir los negocios") },
      items: closing.slice(0, 8).map((d) => ({ title: d.name, detail: `${usd(d.value ?? 0)} · ${stageInfo(d.stage)[lang]} · ${dayName(d.expected_close!, lang)}${whose(d)}`, href: `/deals?deal=${d.id}` })),
      ctx: closing[0] ? { ...prev, dealId: closing[0].id, last: "deal" } : prev,
      say: (closing.length ? L(`${closing.length} deal${closing.length > 1 ? "s" : ""} expected to close ${span.en}, worth ${usd(total)}, about ${usd(w)} weighted: ${closing.slice(0, 3).map((d) => `${d.name}, ${usd(d.value ?? 0)}`).join("; ")}.`, `${closing.length} negocio${closing.length > 1 ? "s" : ""} por cerrar ${span.it}, por ${usd(total)}, unos ${usd(w)} ponderados: ${closing.slice(0, 3).map((d) => `${d.name}, ${usd(d.value ?? 0)}`).join("; ")}.`)
        : L(`No deals are expected to close ${span.en}.`, `Ningún negocio por cerrar ${span.it}.`))
        + (late ? L(` ${late} open deal${late > 1 ? "s are" : " is"} past the expected close date; update ${late > 1 ? "them" : "it"}.`, ` ${late} negocio${late > 1 ? "s abiertos tienen" : " abierto tiene"} la fecha de cierre pasada: actualíza${late > 1 ? "los" : "lo"}.`) : "") };
  }

  // ---- "What is a coppa?" "What does FOB mean?": the word is explained, with our catalog items ----
  const spoken = findTerms(String(input ?? "").slice(0, 300));
  if (spoken.length && QUESTION.test(heardInput.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[?!.,;:"]/g, " ")) && ["contact", "lookup", "help", "catalog"].includes(intent)) {
    const said = new Set(heardInput.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/));
    const termWords = new Set(spoken.flatMap((h) => heardInput.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(Boolean).slice(h.start, h.end)));
    const rest = [...said].filter((w) => w && !termWords.has(w) && !TERM_FILLER.has(w));
    if (!rest.length) return termAnswer(supabase, Array.from(new Map(spoken.map((h) => [h.term.id, h.term])).values()), lang, base);
  }

  // ---- Contact actions and "who is" ----
  if (["call", "text", "whatsapp", "email", "directions"].includes(intent) || (intent === "contact" && !name && company)) {
    // "call her" after we talked about someone (or a deal or company: its contact).
    if (!name && !company && (ref || prev.personId || prev.companyId)) {
      const pid = prev.personId;
      if (pid) {
        const { data } = await supabase.from("contacts").select(PERSON_COLS).eq("id", pid).is("deleted_at", null).limit(1);
        const people = await describe(supabase, data ?? [], me.id, lang);
        if (people.length) return { ...base, people, ctx: personCtx(people[0]), say: speakPerson(people[0], intent, lang) };
      }
      if (prev.companyId && intent === "directions") {
        const r = await companyAnswer(supabase, prev.companyId, me.id, lang, today);
        if (r?.card.address) return { ...base, cards: [r.card], ctx: r.ctx, say: L(`${r.card.title}: ${r.card.address}. Tap to start directions.`, `${r.card.title}: ${r.card.address}. Toca para ver cómo llegar.`) };
      }
      return { ...base, say: L("Who should I call? Say the name.", "¿A quién llamo? Dime el nombre.") };
    }
    const rows = await findPeople(supabase, name, company, me.id);
    if (rows.length) {
      const people = await describe(supabase, rows, me.id, lang);
      if (people.length === 1) return { ...base, people, ctx: personCtx(people[0]), say: speakPerson(people[0], intent, lang) };
      const list = people.map((p) => [p.name, p.company].filter(Boolean).join(L(" at ", " de "))).join("; ");
      return { ...base, people, say: L(`I found ${people.length}: ${list}. Tap the right one, or say the company too.`, `Encontré ${people.length}: ${list}. Toca el correcto, o dime también la empresa.`) };
    }
    // "Directions to Eataly", "call Eataly": a company.
    const cos = await findCompanies(supabase, [name, company].filter(Boolean).join(" "));
    if (cos.length) {
      const r = await companyAnswer(supabase, cos[0].id, me.id, lang, today);
      if (r) {
        const lead = intent === "directions" ? (r.card.address ? L(`${r.card.title}: ${r.card.address}. Tap to start directions.`, `${r.card.title}: ${r.card.address}. Toca para ver cómo llegar.`) : L(`${r.card.title} has no address on file.`, `${r.card.title} no tiene dirección.`))
          : r.card.phone ? L(`At ${r.card.title}, ${r.card.callName} is your best contact. Tap to call.`, `En ${r.card.title}, el mejor contacto es ${r.card.callName}. Toca para llamar.`) : L(`${r.card.title} has no phone number on file.`, `${r.card.title} no tiene números registrados.`);
        return { ...base, cards: [r.card], people: r.people, ctx: r.ctx, say: lead };
      }
    }
    const term = [name, company].filter(Boolean).join(" ");
    return { ...base, say: term ? L(`I couldn't find anyone called ${term}. Try the full name, or add the company: "Liliana at Eataly".`, `No encuentro a nadie llamado ${term}. Prueba con nombre y apellido, o agrega la empresa: "Lucía de Billabong".`) : L("Who should I look for?", "¿A quién busco?") };
  }

  // ---- Prices and the catalog ----
  if (intent === "price" || intent === "catalog") {
    let products: Row[] = [];
    const ask = priceAsk(heardInput);
    const specific = asksSpecificPrice(heardInput);
    // "for Aldi" / "at Aldi": that customer's price list, when we know the customer.
    let customer: Row | null = null;
    if (intent === "price" && company) {
      const { data: cos } = await supabase.from("companies").select("id, name, price_list").is("deleted_at", null).ilike("name_key", `%${company}%`).limit(3);
      customer = (cos ?? [])[0] ?? null;
    }
    if (intent === "price" && !name && ref && prev.productId) {
      products = (await supabase.from("products").select(PRODUCT_COLS).eq("id", prev.productId).limit(1)).data ?? [];
    } else if (intent === "price" && (name || company)) {
      // "price of mortadella at Aldi" when Aldi is not a customer: it was all one product name.
      products = await findProducts(supabase, customer ? name : [name, company].filter(Boolean).join(" "));
      if (!products.length && !customer && name) products = await findProducts(supabase, name);
    }
    if (products.length) {
      const rule = customer ? priceRuleFor(customer.price_list) : null;
      const useAsk: PriceAsk = rule?.column && !specific ? { ...ask, columns: [rule.column] } : ask;
      const forWho = customer
        ? rule?.column
          ? L(` ${customer.name} buys on ${PRICE_LABEL[rule.column].en}${rule.special ? " with its own price sheet, so check it before quoting" : ""}.`, ` ${customer.name} compra a ${PRICE_LABEL[rule.column].it}${rule.special ? " con una lista especial: revísala antes de cotizar" : ""}.`)
          : L(` I don't know which price list ${customer.name} is on; ask the manager or check the company page.`, ` No sé con qué lista compra ${customer.name}; pregunta al encargado o mira la ficha de la empresa.`)
        : "";
      const ctx = { ...prev, productId: products[0].id, last: "product" as const, ...(customer ? { companyId: customer.id } : {}) };
      if (products.length === 1) {
        return { ...base, intent: "price", cards: [productCard(products[0], lang)], ctx, say: speakProduct(products[0], lang, useAsk) + forWho };
      }
      return { ...base, intent: "price", cards: products.slice(0, 4).map((p) => productCard(p, lang)), ctx,
        link: { href: `/catalog?q=${encodeURIComponent(name || company)}`, label: L("Open in the catalog", "Abrir en el catálogo") },
        say: L(`${products.length} products match. `, `${products.length} productos encontrados. `) + products.slice(0, 3).map((p) => speakProduct(p, lang, useAsk)).join(" ") + forWho };
    }
    if (intent === "price" && (name || company)) {
      const said = findTerms(name || company);
      if (said.length) return termAnswer(supabase, [said[0].term], lang, base);
      if (suggest(name || company).length) return missAnswer(name || company, lang, base, "product");
      return { ...base, link: { href: "/catalog", label: L("Open the catalog", "Abrir el catálogo") }, say: L(`I couldn't find a product called ${name || company}. Say "catalog" to hear what we sell.`, `No encuentro un producto llamado ${name || company}. Di "catálogo" para escuchar qué vendemos.`) };
    }
    const { data: all } = await supabase.from("products").select(PRODUCT_COLS).eq("active", true).order("category", { nullsFirst: false }).order("name").limit(200);
    const list = all ?? [];
    if (!list.length) return { ...base, link: { href: "/catalog", label: L("Open the catalog", "Abrir el catálogo") }, say: L("The catalog is empty. A manager can add products on the Catalog page.", "El catálogo está vacío. Un encargado puede agregar productos en la página Catálogo.") };
    const cats = Array.from(new Set(list.map((p) => p.category).filter(Boolean))) as string[];
    const sample = list.slice(0, 4).map((p) => `${speakable(p.name)} ${priceText(p, "price", lang, true) ?? ""}`).join(", ");
    return { ...base, link: { href: "/catalog", label: L("Open the full catalog", "Abrir el catálogo completo") },
      items: list.slice(0, 12).map((p) => ({ title: p.name, detail: [p.pack_size, priceText(p, "price", lang) ? `${priceText(p, "price", lang)} ${L("dist. FOB", "mayorista")}` : null, priceText(p, "retail_fob", lang) ? `${L("retail FOB", "tienda")} ${priceText(p, "retail_fob", lang)}` : null].filter(Boolean).join(" · "), href: `/catalog?q=${encodeURIComponent(p.sku || p.name)}` })),
      say: L(`We have ${list.length} products${cats.length ? ` in ${cats.length} categories: ${cats.slice(0, 5).join(", ")}` : ""}. For example: ${sample}. Ask me a price, like "price of ${speakable(list[0].name).split(" ")[0]}".`,
        `Tenemos ${list.length} productos${cats.length ? ` en ${cats.length} categorías: ${cats.slice(0, 5).join(", ")}` : ""}. Por ejemplo: ${sample}. Pregúntame un precio, como "precio de ${speakable(list[0].name).split(" ")[0]}".`) };
  }

  // ---- Catalog files: price list, spec sheets ----
  if (intent === "files") {
    const raw = String(input).toLowerCase();
    const kind = /price ?list|listino/.test(raw) ? "price_list" : /spec|scheda|schede/.test(raw) ? "spec_sheet" : /presentation|deck|presentazion/.test(raw) ? "presentation" : /catalog/.test(raw) ? "catalog" : null;
    const { data: files } = await supabase.from("sales_files").select("id, name, kind, path, created_at").order("created_at", { ascending: false }).limit(30);
    const matching = (files ?? []).filter((f) => !kind || f.kind === kind);
    const shown = (matching.length ? matching : files ?? []).slice(0, 6);
    if (!shown.length) {
      return { ...base, link: { href: "/catalog", label: L("Open the catalog", "Abrir el catálogo") }, say: L("No catalog, price list or spec sheet has been uploaded yet. A manager can add them on the Catalog page. I can still tell you any price: say \"price of\" and the product.", "Aún no se subió ningún catálogo, lista de precios o ficha. Un encargado puede agregarlos en la página Catálogo. Igual puedo decirte los precios: di \"precio de\" y el producto.") };
    }
    const { data: signed } = await supabase.storage.from("sales-files").createSignedUrls(shown.map((f) => f.path), 60 * 60 * 12);
    const urlFor = new Map((signed ?? []).map((s) => [s.path, s.signedUrl]));
    return { ...base, link: { href: "/catalog", label: L("All sales files", "Todos los archivos") },
      cards: shown.map((f) => ({ kind: "file" as const, id: f.id, title: f.name, subtitle: f.kind.replace("_", " "), facts: [], href: "/catalog", url: urlFor.get(f.path) ?? null })),
      say: kind && !matching.length ? L(`There's no ${kind.replace("_", " ")} yet. Here are the other files.`, `Aún no está este archivo. Aquí están los demás.`) : L(`Here ${shown.length > 1 ? `are ${shown.length} files` : "it is"}: ${shown.slice(0, 3).map((f) => f.name).join(", ")}. Tap to open.`, `Aquí ${shown.length > 1 ? `tienes ${shown.length} archivos` : "está"}: ${shown.slice(0, 3).map((f) => f.name).join(", ")}. Toca para abrir.`) };
  }

  // ---- One deal ----
  if (intent === "deal") {
    let deals: Row[] = [];
    if (!name && !company) {
      if (prev.dealId) deals = (await supabase.from("deals").select(DEAL_COLS).eq("id", prev.dealId).is("deleted_at", null).limit(1)).data ?? [];
      else if (prev.companyId) deals = (await supabase.from("deals").select(DEAL_COLS).eq("company_id", prev.companyId).is("deleted_at", null).limit(10)).data ?? [];
      else if (prev.personId) deals = (await supabase.from("deals").select(DEAL_COLS).eq("contact_id", prev.personId).is("deleted_at", null).limit(10)).data ?? [];
      deals.sort((a, b) => Number(isOpen(b)) - Number(isOpen(a)) || Number(b.value ?? 0) - Number(a.value ?? 0));
      if (!deals.length && !prev.dealId && !prev.companyId && !prev.personId) name = ""; // fall through to the summary below
    } else {
      deals = await findDeals(supabase, name, company);
    }
    if (deals.length === 1 || (deals.length > 1 && isOpen(deals[0]) && !isOpen(deals[1]))) {
      const r = await dealAnswer(supabase, deals[0], lang, today);
      return { ...base, cards: [r.card], ctx: r.ctx, say: r.say };
    }
    if (deals.length > 1) {
      const open = deals.filter(isOpen);
      const list = (open.length ? open : deals).slice(0, 3).map((d) => `${d.name}, ${stageInfo(d.stage)[lang]}${d.value != null ? `, ${usd(Number(d.value))}` : ""}`).join("; ");
      return { ...base, ctx: { ...prev, dealId: (open[0] ?? deals[0]).id, last: "deal" },
        items: deals.slice(0, 8).map((d) => ({ title: d.name, detail: `${stageInfo(d.stage)[lang]}${d.value != null ? ` · ${usd(Number(d.value))}` : ""}${d.next_step ? ` · ${d.next_step}` : ""}`, href: `/deals?deal=${d.id}` })),
        say: L(`${open.length || deals.length} deals: ${list}. Say "the first one" or the deal name for details.`, `${open.length || deals.length} negocios: ${list}. Dime el nombre para ver detalles.`) };
    }
    if (name || company || prev.dealId || prev.companyId || prev.personId) {
      return { ...base, link: { href: "/deals", label: L("Open the deals board", "Abrir los negocios") }, say: L(`I couldn't find a deal${name || company ? ` for ${name || company}` : " for that"}.`, `No encuentro negocios${name || company ? ` para ${name || company}` : ""}.`) };
    }
  }

  // ---- One company ----
  if (intent === "company") {
    const id = !name && !company ? prev.companyId : (await findCompanies(supabase, name || company))[0]?.id;
    if (id) {
      const r = await companyAnswer(supabase, id, me.id, lang, today);
      if (r) return { ...base, cards: [r.card], people: r.people, ctx: r.ctx, say: r.say };
    }
    if (name || company) return { ...base, say: L(`I couldn't find a company called ${name || company}.`, `No encuentro una empresa llamada ${name || company}.`) };
  }

  // ---- Pipeline: mine, by stage, or the team's ----
  if (intent === "deals" || intent === "deal" || intent === "team") {
    const team = intent === "team";
    let q = supabase.from("deals").select("id, name, kind, stage, value, expected_close, next_step, next_step_at, stage_changed_at, closed_at, created_at, owner_id, company_id, contact_id").is("deleted_at", null);
    if (!team) q = q.eq("owner_id", me.id);
    const { data } = await q.limit(1000);
    const deals = ((data ?? []) as DealRow[]).map((d) => ({ ...d, value: d.value == null ? null : Number(d.value) }));
    const stage = intent === "deals" && DEAL_STAGES.some((s) => s.value === name) ? name : null;
    if (stage) {
      const inStage = deals.filter((d) => d.stage === stage).sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
      const st = stageInfo(stage);
      const total = inStage.reduce((s, d) => s + (d.value ?? 0), 0);
      return { ...base, link: { href: "/deals", label: L("Open the deals board", "Abrir los negocios") },
        items: inStage.slice(0, 8).map((d) => ({ title: d.name, detail: `${usd(d.value ?? 0)}${d.next_step ? ` · ${d.next_step}` : ""}`, href: `/deals?deal=${d.id}` })),
        ctx: inStage[0] ? { ...prev, dealId: inStage[0].id, last: "deal" } : prev,
        say: inStage.length ? L(`${inStage.length} deal${inStage.length > 1 ? "s" : ""} in ${st.en}, worth ${usd(total)}: ${inStage.slice(0, 3).map((d) => `${d.name}, ${usd(d.value ?? 0)}`).join("; ")}.`, `${inStage.length} negocio${inStage.length > 1 ? "s" : ""} en ${st.it}, por ${usd(total)}: ${inStage.slice(0, 3).map((d) => `${d.name}, ${usd(d.value ?? 0)}`).join("; ")}.`)
          : L(`No deals in ${st.en} right now.`, `Ningún negocio en ${st.it} por ahora.`) };
    }
    const s = summarize(deals, addDays(today, -90));
    const open = deals.filter((d) => isOpen(d)).sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
    const top = open.slice(0, 3).map((d) => `${d.name}, ${usd(d.value ?? 0)}`).join("; ");
    const won = s.won ? L(` Won in the last 90 days: ${s.won}, ${usd(s.wonValue)}.`, ` Ganados en los últimos 90 días: ${s.won}, ${usd(s.wonValue)}.`) : "";
    if (team) {
      const names = await ownerNames(supabase, open.map((d) => d.owner_id));
      const byRep = new Map<string, number>();
      for (const d of open) byRep.set(d.owner_id, (byRep.get(d.owner_id) ?? 0) + (d.value ?? 0));
      const reps = [...byRep.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([id, v]) => `${(names.get(id) ?? "?").split(" ")[0]} ${usd(v)}`).join(", ");
      return { ...base, link: { href: "/deals", label: L("Open the deals board", "Abrir los negocios") },
        items: open.slice(0, 8).map((d) => ({ title: d.name, detail: `${usd(d.value ?? 0)} · ${stageInfo(d.stage)[lang]} · ${names.get(d.owner_id) ?? ""}`, href: `/deals?deal=${d.id}` })),
        say: s.open ? L(`The team has ${s.open} open deals worth ${usd(s.openValue)}, about ${usd(s.weightedValue)} weighted. By Account Executive: ${reps}. Biggest: ${top}.${won}`, `El equipo tiene ${s.open} negocios abiertos por ${usd(s.openValue)}, unos ${usd(s.weightedValue)} ponderados. Por vendedor: ${reps}. Los más grandes: ${top}.${won}`)
          : L("The team has no open deals right now.", "El equipo no tiene negocios abiertos.") };
    }
    return { ...base, link: { href: "/deals", label: L("Open the deals board", "Abrir los negocios") },
      ctx: open[0] ? { ...prev, dealId: open[0].id, last: "deal" } : prev,
      items: open.slice(0, 8).map((d) => ({ title: d.name, detail: `${usd(d.value ?? 0)} · ${stageInfo(d.stage)[lang]}${d.next_step ? ` · ${d.next_step}` : ""}`, href: `/deals?deal=${d.id}` })),
      say: s.open
        ? L(`You have ${s.open} open deals worth ${usd(s.openValue)}, about ${usd(s.weightedValue)} weighted. Biggest: ${top}.${won}`, `Tienes ${s.open} negocios abiertos por ${usd(s.openValue)}, unos ${usd(s.weightedValue)} ponderados. Los más grandes: ${top}.${won}`)
        : L("You have no open deals right now.", "No tienes negocios abiertos por ahora.") };
  }

  // ---- "Tell me about it": the last thing we talked about ----
  if (intent === "lookup" && !name && ref) {
    if (prev.last === "product" && prev.productId) {
      const { data } = await supabase.from("products").select(PRODUCT_COLS).eq("id", prev.productId).limit(1);
      if (data?.[0]) return { ...base, intent: "price", cards: [productCard(data[0], lang)], say: speakProduct(data[0], lang) };
    }
    if (prev.last === "deal" && prev.dealId) {
      const { data } = await supabase.from("deals").select(DEAL_COLS).eq("id", prev.dealId).is("deleted_at", null).limit(1);
      if (data?.[0]) { const r = await dealAnswer(supabase, data[0], lang, today); return { ...base, intent: "deal", cards: [r.card], ctx: r.ctx, say: r.say }; }
    }
    if (prev.last === "company" && prev.companyId) {
      const r = await companyAnswer(supabase, prev.companyId, me.id, lang, today);
      if (r) return { ...base, intent: "company", cards: [r.card], people: r.people, ctx: r.ctx, say: r.say };
    }
    if (prev.personId) {
      const { data } = await supabase.from("contacts").select(PERSON_COLS).eq("id", prev.personId).is("deleted_at", null).limit(1);
      const people = await describe(supabase, data ?? [], me.id, lang);
      if (people.length) return { ...base, intent: "contact", people, ctx: personCtx(people[0]), say: speakPerson(people[0], "contact", lang) };
    }
    return { ...base, say: L("What should I look up? Say a name, a company, a deal or a product.", "¿Qué busco? Dime un nombre, una empresa, un negocio o un producto.") };
  }

  // ---- A name: person, company, deal or product, whichever fits ----
  if ((intent === "contact" || intent === "lookup") && (name || company)) {
    const term = name || company;
    const [rows, cos, deals, products] = await Promise.all([
      findPeople(supabase, name, company, me.id),
      company && name ? Promise.resolve([] as Row[]) : findCompanies(supabase, term),
      findDeals(supabase, name, "").then((d) => d.filter((x) => words(name).every((w) => x.name.toLowerCase().includes(w)))),
      company ? Promise.resolve([] as Row[]) : findProducts(supabase, term),
    ]);
    const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
    const nameHit = rows.some((r) => words(name).every((w) => fold(r.full_name ?? "").includes(w)));
    if (rows.length && (nameHit || !cos.length)) {
      const people = await describe(supabase, rows, me.id, lang);
      if (people.length === 1) return { ...base, intent: "contact", people, ctx: personCtx(people[0]), say: speakPerson(people[0], "contact", lang) };
      const list = people.map((p) => [p.name, p.company].filter(Boolean).join(L(" at ", " de "))).join("; ");
      return { ...base, intent: "contact", people, say: L(`I found ${people.length}: ${list}. Tap the right one, or say the company too.`, `Encontré ${people.length}: ${list}. Toca el correcto, o dime también la empresa.`) };
    }
    if (cos.length) {
      const r = await companyAnswer(supabase, cos[0].id, me.id, lang, today);
      if (r) return { ...base, intent: "company", cards: [r.card], people: r.people, ctx: r.ctx, say: r.say + (cos.length > 1 ? L(` I also found ${cos.slice(1, 3).map((c) => c.name).join(" and ")}.`, ` También encontré ${cos.slice(1, 3).map((c) => c.name).join(" y ")}.`) : "") };
    }
    if (deals.length) {
      const r = await dealAnswer(supabase, deals[0], lang, today);
      return { ...base, intent: "deal", cards: [r.card], ctx: r.ctx, say: r.say };
    }
    if (products.length) {
      return { ...base, intent: "price", cards: products.slice(0, 4).map((p) => productCard(p, lang)), ctx: { ...prev, productId: products[0].id, last: "product" }, say: products.slice(0, 3).map((p) => speakProduct(p, lang)).join(" ") };
    }
    const said = findTerms(term);
    if (said.length) return termAnswer(supabase, [said[0].term], lang, base);
    return missAnswer(term, lang, base);
  }

  // Everything else comes from the alerts list.
  const alerts = await alertsFor(supabase, me.id, await getTz());
  const of = (k: AlertItem["kind"]) => alerts.filter((a) => a.kind === k);

  if (intent === "today") {
    const { data: due } = await supabase.from("contacts").select("id, full_name, company_name, next_step").eq("owner_id", me.id).is("deleted_at", null).eq("next_step_at", today).limit(20);
    const todayItems = (due ?? []).map((c) => ({ title: [c.full_name, c.company_name].filter(Boolean).join(" · "), detail: c.next_step ?? L("Follow up", "Volver a contactar"), href: `/contacts/${c.id}` }));
    const counts = [
      [todayItems.length, L("follow-ups due today", "seguimientos para hoy")],
      [of("overdue").length, L("overdue", "vencidos")],
      [of("reorder").length, L("reorders due", "recompras esperadas")],
      [of("deal").length, L("deals that need a push", "negocios por impulsar")],
      [of("samples").length, L("samples to follow up", "muestras por seguir")],
    ].filter(([n]) => (n as number) > 0).map(([n, t]) => `${n} ${t}`);
    const first = todayItems[0] ?? asItems(of("overdue"))[0];
    return { ...base, items: [...todayItems, ...asItems(of("overdue"))].slice(0, 8), link: { href: "/", label: L("Open My Day", "Abrir Mi día") },
      say: counts.length
        ? L(`You have ${counts.join(", ")}.`, `Tienes ${counts.join(", ")}.`) + (first ? L(` First up: ${first.title.split(" · ")[0]}, ${first.detail}.`, ` Primero: ${first.title.split(" · ")[0]}, ${first.detail}.`) : "")
        : L("Nothing due today. A good day to call a few prospects.", "Nada vence hoy. Buen día para escribir a algunos clientes.") };
  }

  const pick: Partial<Record<Intent, { kind: AlertItem["kind"]; none: string; intro: (n: number) => string }>> = {
    overdue: { kind: "overdue", none: L("Nothing is overdue. Nice work.", "Nada vencido. Buen trabajo."), intro: (n) => L(`${n} overdue follow-up${n > 1 ? "s" : ""}. First:`, `${n} seguimiento${n > 1 ? "s vencidos" : " vencido"}. Primero:`) },
    reorders: { kind: "reorder", none: L("No reorders are due.", "Ninguna recompra esperada."), intro: (n) => L(`${n} client${n > 1 ? "s are" : " is"} due to reorder:`, `${n} cliente${n > 1 ? "s deberían" : " debería"} volver a comprar:`) },
    samples: { kind: "samples", none: L("No samples are waiting for a follow-up.", "Ninguna muestra esperando seguimiento."), intro: (n) => L(`${n} sample shipment${n > 1 ? "s" : ""} with no follow-up:`, `${n} envío${n > 1 ? "s" : ""} de muestras sin seguimiento:`) },
    quiet: { kind: "quiet", none: L("No clients have gone quiet.", "Ningún cliente silencioso."), intro: (n) => L(`${n} client${n > 1 ? "s have" : " has"} gone quiet:`, `${n} cliente${n > 1 ? "s silenciosos" : " silencioso"}:`) },
  };
  const p = pick[intent];
  if (p) {
    const list = of(p.kind);
    return { ...base, items: asItems(list), link: { href: "/alerts", label: L("Open alerts", "Abrir los avisos") }, say: speakList(list, p.none, p.intro) };
  }

  // "alerts": the urgent ones, any kind.
  return { ...base, items: asItems(alerts), link: { href: "/alerts", label: L("Open alerts", "Abrir los avisos") },
    say: speakList(alerts, L("No alerts. You're all caught up.", "Ningún aviso. Todo en orden."), (n) => L(`${n} things need you. Top:`, `${n} cosas por hacer. Las primeras:`)) };
}
