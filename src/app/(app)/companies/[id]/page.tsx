import Link from "@/components/link";
import { TierPicker } from "@/components/tier-picker";
import { rhythmDays } from "@/lib/keep-in-touch";
import { BackLink } from "@/components/back-link";
import { notFound } from "next/navigation";
import { AlertTriangle, ExternalLink, Plus, RefreshCw } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { canWrite, getT, isManager, requireProfile, loadTeamTerritory } from "@/lib/session";
import { ACTIVITY_OUTCOMES, ACTIVITY_TYPES, BUYING_ROLES, CHANNELS, CONTACT_STATUSES, label } from "@/lib/picklists";
import { daysAgo, fmtDate, localDate } from "@/lib/dates";
import { stageInfo } from "@/lib/deals";
import { usd } from "@/lib/shows";
import { SERVICE_STAGES, soles } from "@/lib/services";
import { companySummary } from "@/lib/company-summary";
import { Badge, Card, Empty, STATUS_TONE } from "@/components/ui";
import { AddPersonButton } from "@/components/add-person-button";
import { SampleRequestButton } from "@/components/sample-request";
import { LogCall } from "@/components/log-call";
import { PRICE_COLUMN_LABEL, priceRuleFor } from "@/lib/price-list";
import { priceUnit, priceValue } from "@/lib/catalog";
import { RestaurantProfile, type ProfileView } from "./restaurant-profile";
import { pitchFor } from "@/lib/menu-leads";
import { EditActivity } from "@/components/edit-activity";
import { AssignPicker } from "@/components/assign";
import { assignedTo, canEditRecord, manualRep, passedBy } from "@/lib/assignment";
import { activityHeadline } from "@/lib/invite-log";
import { AccountFiles } from "@/components/account-files";
import { MeetingNotes } from "@/components/meeting-notes";
import { RecordMeetingButton } from "@/components/record-meeting";
import { activityExtrasHints, loadAccountFiles } from "@/lib/account-files.server";
import { loadOrders } from "@/lib/orders.server";
import { OrdersCard } from "@/components/orders-card";
import { SalesCard } from "@/components/sales-card";
import { loadAccountSales } from "@/lib/sales.server";
import { salesRange } from "@/lib/sales";
import { AddressEditor } from "@/components/address-editor";
import { companyAddr } from "@/lib/address-offer";

export const dynamic = "force-dynamic";

const ACCOUNT: Record<string, { en: string; it: string; tone: "green" | "blue" | "neutral" | "amber" }> = {
  customer: { en: "Client", it: "Cliente", tone: "green" },
  prospect: { en: "Prospect", it: "Prospecto", tone: "blue" },
  partner: { en: "Partner", it: "Aliado", tone: "amber" },
  former_customer: { en: "Former client", it: "Ex cliente", tone: "neutral" },
  supplier: { en: "Supplier", it: "Proveedor", tone: "neutral" },
};

export default async function CompanyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await requireProfile();
  const { t, lang } = await getT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const supabase = await createClient();
  // Sales card opens on this year so far (vs the same days last year); other periods load from the card.
  const salesToday = localDate();
  const salesStart = salesRange(salesToday.slice(0, 4), salesToday);
  const [s, { data: former }, { data: master }, { data: seats }, { data: distributors }, { data: buyers }, files, orders, sales, { data: buys }, { data: projects }] = await Promise.all([
    companySummary(supabase, id, { activities: 15 }),
    supabase.from("contact_employments").select("contact_id, title, end_date, contacts(full_name)").eq("company_id", id).not("end_date", "is", null),
    supabase.from("companies").select("customer_code, price_list, notes, custom, wholesaler_id, owner_id, tier").eq("id", id).maybeSingle(),
    supabase.from("sales_seats").select("key, display_name"),
    supabase.from("companies").select("id, name").in("channel", ["distributor", "importer"]).is("deleted_at", null).neq("id", id).order("name").limit(500),
    // Accounts that buy through this one (when it's a distributor): the names to hand them.
    supabase.from("companies").select("id, name, city, province, tier, custom").eq("wholesaler_id", id).is("deleted_at", null).limit(200),
    // Quotes, proposals, contracts (Juandiego, 11 Dec). Names only; a file loads when someone opens it.
    loadAccountFiles(supabase, id),
    // What they bought (Renee + joe, 14 Dec). Never a rep metric.
    loadOrders(supabase, id),
    // Everything they bought, added up in the database from all invoices (joe, 15 Dec): small answer even for ALDI.
    loadAccountSales(supabase, id, salesStart),
    // Tudela: sales from the Ventas file that belong to this company.
    supabase.from("purchases").select("id, purchased_on, items, total, status").eq("company_id", id).order("purchased_on", { ascending: false }).limit(200),
    // Collabs, murals and service requests with this company (Proyectos).
    supabase.from("service_projects").select("id, name, stage, value").eq("company_id", id).is("deleted_at", null).order("created_at", { ascending: false }).limit(50),
  ]);
  if (!s) notFound();
  const hints = await activityExtrasHints(supabase, s.recent.map((a) => a.id), files);
  const actLabel = (a: { type: string; occurred_at: string }) => `${label(ACTIVITY_TYPES, a.type, lang)} ${fmtDate(a.occurred_at, lang)}`;
  const activityLabels: Record<string, string> = Object.fromEntries(s.recent.map((a) => [a.id, actLabel(a)]));
  const terr = await loadTeamTerritory();
  const rep = assignedTo({ province: s.province, owner_id: master?.owner_id, custom: master?.custom }, terr);
  const repOptions = [...terr.repIds].map((rid) => ({ id: rid, name: terr.names.get(rid) ?? "" })).sort((a, b) => a.name.localeCompare(b.name));
  const custom = (master?.custom ?? {}) as Record<string, string | number | boolean | undefined>;
  const seatName = seats?.find((x) => x.key === custom.sales_manager)?.display_name ?? (custom.sales_manager as string | undefined);
  const ownerLabel = custom.seat_pending && seatName ? `${seatName} ${L("(not in the CRM yet)", "(aún no está en el CRM)")}` : s.owner_name;
  const rule = priceRuleFor(master?.price_list);
  // Today's list price in this account's column, for each item they bought (to show next to what they paid).
  const boughtSkus = [...new Set(orders.rows.flatMap((o) => o.lines.map((l) => l.sku?.trim()).filter((x): x is string => !!x)))];
  const { data: listRows } = rule.column && boughtSkus.length
    ? await supabase.from("products").select("sku, name, notes, promo, unit, retail_unit, price, dist_delivered, retail_fob, retail_delivered").in("sku", boughtSkus.slice(0, 500))
    : { data: [] as Record<string, unknown>[] };
  const listPrices: Record<string, { price: number | null; unit: string }> = {};
  for (const p of (listRows ?? []) as Record<string, unknown>[]) {
    if (!rule.column || typeof p.sku !== "string") continue;
    listPrices[p.sku.trim().toUpperCase()] = { price: priceValue(p[rule.column]), unit: priceUnit(p as Parameters<typeof priceUnit>[0]) };
  }
  const details = [
    { label: L("Customer code", "Código de cliente"), value: master?.customer_code },
    { label: L("Price list", "Lista de precios"), value: master?.price_list ? `${master.price_list}${rule.column ? ` → ${PRICE_COLUMN_LABEL[rule.column][lang]}` : ""}` : null },
    { label: L("Customer service", "Atención al cliente"), value: custom.csr },
    { label: "Broker", value: custom.broker },
    { label: L("Ships from", "Despacha desde"), value: custom.plant },
    { label: L("Orders in 2026", "Pedidos 2026"), value: custom.orders_2026 != null ? String(custom.orders_2026) : null },
    { label: L("Sales 2023", "Ventas 2023"), value: custom.sales_2023 != null ? usd(Number(custom.sales_2023)) : null },
    { label: L("Status", "Estado"), value: custom.account_status && custom.account_status !== "active" ? String(custom.account_status) : null },
    { label: L("Segment", "Segmento"), value: custom.segment },
  ].filter((d) => d.value != null && d.value !== "");
  const raw = (master?.custom ?? {}) as Record<string, unknown>;
  const asNum = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const via = master?.wholesaler_id ? (distributors ?? []).find((d) => d.id === master.wholesaler_id) ?? { id: master.wholesaler_id as string, name: L("Distributor", "Mayorista") } : null;
  const profile: ProfileView = {
    menu: Array.isArray(raw.menu) ? (raw.menu as string[]) : [],
    dishes: Array.isArray(raw.menu_dishes) ? (raw.menu_dishes as string[]) : [],
    locations: asNum(raw.locations),
    dishPrice: asNum(raw.dish_price),
    rating: asNum(raw.rating),
    phone: typeof raw.phone === "string" ? raw.phone : null,
    instagram: typeof raw.instagram === "string" ? raw.instagram : null,
    source: typeof raw.menu_source === "string" ? raw.menu_source : null,
    updated: typeof raw.menu_updated === "string" ? raw.menu_updated : null,
    buysThrough: via,
    tier: (master?.tier as string | null) ?? null,
    score: asNum(raw.focus_score),
    pitch: pitchFor(Array.isArray(raw.menu) ? (raw.menu as string[]) : []),
  };
  const isSupplier = ["distributor", "importer", "broker"].includes(s.channel ?? "");
  // Reps edit (and pass on) accounts they added, were handed, or that sit in their states.
  const canEditCompany = canWrite(me) && canEditRecord(me, { province: s.province, owner_id: master?.owner_id, custom: master?.custom }, terr);
  const canEditProfile = canEditCompany;
  // Biggest first: most locations, then highest dish price.
  const buyerList = (buyers ?? []).map((b) => ({ ...b, loc: asNum((b.custom as Record<string, unknown>)?.locations) ?? 1, price: asNum((b.custom as Record<string, unknown>)?.dish_price) ?? 0 }))
    .sort((a, b) => b.loc - a.loc || b.price - a.price);
  const comments = [custom.comments, master?.notes].filter(Boolean) as string[];
  const today = localDate();
  const since = daysAgo(s.lastContact);
  const acct = ACCOUNT[s.account_type] ?? ACCOUNT.prospect;

  const warnings: string[] = [];
  if (s.people.length === 1) warnings.push(L("Only one person known here. If they leave, we lose the customer: add a second contact.", "Una sola persona conocida: si se va, perdemos la cuenta. Agrega un segundo contacto."));
  if (s.people.length > 0 && !s.hasDecisionMaker) warnings.push(L("No decision maker identified yet.", "Ningún decisor identificado."));
  if (s.reorder && s.reorder.dueIn <= 0) warnings.push(L(`Reorder due: they usually order every ${s.reorder.every} days and the last order was ${fmtDate(s.reorder.last, lang)}.`, `Recompra esperada: compran cada ${s.reorder.every} días, último pedido ${fmtDate(s.reorder.last, lang)}.`));
  if (s.overdueSteps) warnings.push(L(`${s.overdueSteps} overdue follow-up${s.overdueSteps > 1 ? "s" : ""} with people here.`, `${s.overdueSteps} seguimientos vencidos con personas de esta empresa.`));
  const every = rhythmDays(master?.tier);
  if ((s.account_type === "customer" || master?.tier) && since !== null && since >= every) warnings.push(L(`No contact in ${since} days (this account's rhythm is every ${every} days).`, `Sin contacto hace ${since} días (ritmo de esta cuenta: cada ${every} días).`));

  const tiles = [
    { label: L("People known", "Personas conocidas"), value: String(s.people.length), hint: CONTACT_STATUSES.filter((o) => s.byStatus[o.value]).map((o) => `${s.byStatus[o.value]} ${o[lang].toLowerCase()}`).join(", ") },
    { label: L("Last contact", "Último contacto"), value: since === null ? L("Never", "Nunca") : since === 0 ? L("Today", "Hoy") : L(`${since}d ago`, `hace ${since} d`), hint: s.lastContact ? fmtDate(s.lastContact, lang) : "" },
    // Until orders are logged in the CRM, show the count from the 2026 sales file instead of a misleading 0.
    s.orders365 === 0 && custom.orders_2026 != null && custom.orders_2026 !== ""
      ? { label: L("Orders", "Pedidos"), value: String(custom.orders_2026), hint: L("in 2026, from the sales file", "en 2026, del archivo de ventas") }
      : { label: L("Orders", "Pedidos"), value: String(s.orders90), hint: L(`last 90 days · ${s.orders365} in a year`, `últimos 90 d · ${s.orders365} en un año`) },
    { label: L("Open deals", "Negocios abiertos"), value: usd(s.openValue), hint: L(`${s.openDeals} open · ${usd(s.weightedValue)} weighted`, `${s.openDeals} abiertos · ${usd(s.weightedValue)} ponderado`) },
    { label: L("Won, 12 months", "Ganado, 12 meses"), value: usd(s.wonValue365), hint: "" },
  ];

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <BackLink href="/companies" label={t.companies} />
          <h1 className="mt-1 text-xl font-semibold tracking-tight sm:text-2xl">{s.name}</h1>
          <p className="flex flex-wrap items-center gap-x-3 text-sm text-muted">
            <AddressEditor companyId={s.id} name={s.name} address={companyAddr({ address: s.address, city: s.city, province: s.province, custom: master?.custom })} lang={lang === "it" ? "it" : "en"} canEdit={canEditCompany} />
            {s.website && <a href={s.website.startsWith("http") ? s.website : `https://${s.website}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 hover:text-brand-700"><ExternalLink size={13} />{s.website.replace(/^https?:\/\//, "")}</a>}
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Badge tone={acct.tone}>{acct[lang]}</Badge>
            {s.channel && <Badge>{label(CHANNELS, s.channel, lang)}</Badge>}
            <span className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-2 py-0.5 text-xs text-muted">{L("Assigned to", "Asignado a")}: <AssignPicker kind="company" id={s.id} current={rep} manual={!!manualRep({ custom: master?.custom }) && rep === manualRep({ custom: master?.custom })} reps={repOptions} canAssign={me.role !== "viewer"} passedBy={passedBy(master?.custom, terr)} compact /></span>
            {ownerLabel && <Badge tone="neutral">{L("Added by", "Agregado por")}: {ownerLabel}</Badge>}
            {custom.lead === true && <Badge tone="blue">Lead</Badge>}
            {/* Keep-in-touch tier (14 Dec): A every 30 days, B 60, C 90. Drives My day. */}
            <span className="inline-flex items-center rounded-full border border-line bg-white px-2 py-0.5"><TierPicker id={s.id} tier={(master?.tier as string | null) ?? null} lang={lang} canEdit={canWrite(me)} /></span>
          </div>
        </div>
        {me.role !== "viewer" && (
          <div className="flex flex-wrap gap-2">
            <LogCall companyId={s.id} label={L("Log call or visit", "Registrar llamada o visita")} />
            <Link href={`/deals?new=1&company=${s.id}`} className="inline-flex items-center gap-1 rounded-lg border border-line bg-white px-3 py-2 text-sm font-medium hover:bg-stone-50"><Plus size={15} /> {L("Deal", "Negocio")}</Link>
            <AddPersonButton company={{ id: s.id, name: s.name, city: s.city, province: s.province, channel: s.channel, contacts: s.people.length }} label={L("Person", "Persona")} />
            <RecordMeetingButton companyId={s.id} />
            <SampleRequestButton companyId={s.id} lang={lang === "it" ? "it" : "en"} className="inline-flex items-center gap-1 rounded-lg border border-line bg-white px-3 py-2 text-sm font-medium hover:bg-stone-50" />
          </div>
        )}
      </div>

      {/* Phones: three small tiles a row instead of two big ones, so the numbers don't fill the screen. */}
      <div className="grid grid-cols-3 gap-2 sm:gap-3 md:grid-cols-5">
        {tiles.map((x) => (
          <div key={x.label} className="min-w-0 rounded-xl border border-line bg-white px-2.5 py-2 sm:rounded-2xl sm:px-4 sm:py-3">
            <p className="truncate text-[11px] text-muted sm:text-xs">{x.label}</p>
            <p className="tabular mt-0.5 truncate text-base font-semibold tracking-tight sm:text-xl">{x.value}</p>
            {x.hint && <p className="hidden truncate text-[11px] text-muted sm:block">{x.hint}</p>}
          </div>
        ))}
      </div>

      {warnings.length > 0 && (
        <div className="space-y-1.5 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          {warnings.map((w) => <p key={w} className="flex items-start gap-2"><AlertTriangle size={15} className="mt-0.5 shrink-0" />{w}</p>)}
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3 [&>*]:min-w-0">
        <div className="space-y-5 lg:col-span-2">
          <Card title={`${L("People", "Personas")} (${s.people.length})`}>
            {s.people.length === 0 ? <Empty>{L("Nobody yet.", "Nadie.")}</Empty> : (
              <ul className="divide-y divide-line">
                {s.people.map((p) => {
                  const d = daysAgo(p.last_contacted_at);
                  const overdue = p.next_step_at && p.next_step_at < today;
                  return (
                    <li key={p.id} className="flex items-center gap-3 py-2.5 text-sm">
                      <div className="min-w-0 flex-1">
                        <Link href={`/contacts/${p.id}`} className="font-medium hover:text-brand-700">{p.full_name}</Link>
                        {p.buying_role === "decision_maker" && <span className="ml-1.5 text-[11px] font-medium text-brand-700">{label(BUYING_ROLES, p.buying_role, lang)}</span>}
                        <p className="truncate text-xs text-muted">{[p.job_title, p.owner_name, d === null ? L("never contacted", "nunca contactado") : L(`contacted ${d}d ago`, `contactado hace ${d} d`)].filter(Boolean).join(" · ")}</p>
                      </div>
                      <Badge tone={STATUS_TONE[p.status]}>{label(CONTACT_STATUSES, p.status, lang)}</Badge>
                      <span className={`hidden w-28 truncate text-right text-xs sm:block ${overdue ? "font-medium text-red-700" : "text-muted"}`} title={p.next_step ?? undefined}>{p.next_step_at ? fmtDate(p.next_step_at, lang) : "—"}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          <Card title={`Proyectos (${(projects ?? []).length})`} action={me.role !== "viewer" ? <Link href={`/services?new=1&company=${s.id}`} className="text-xs font-medium text-brand-700">+ Nuevo</Link> : undefined}>
            {(projects ?? []).length === 0 ? <p className="text-sm text-muted">Ninguna colaboración ni servicio todavía.</p> : (
              <ul className="divide-y divide-stone-100 text-sm">
                {projects!.map((pr) => (
                  <li key={pr.id} className="flex justify-between gap-3 py-1.5">
                    <Link href="/services" className="truncate hover:underline">{pr.name}</Link>
                    <span className="shrink-0 text-xs text-muted">{SERVICE_STAGES.find((x) => x.value === pr.stage)?.it ?? "Perdido"}{pr.value != null ? ` · ${soles(Number(pr.value))}` : ""}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {(buys ?? []).length > 0 && (
            <Card title={`Compras (${buys!.length}) · ${soles(buys!.filter((b) => b.status === "done").reduce((t, b) => t + Number(b.total ?? 0), 0))}`}>
              <ul className="divide-y divide-stone-100 text-sm">
                {buys!.slice(0, 30).map((b) => (
                  <li key={b.id} className="flex justify-between gap-3 py-1.5">
                    <span className="truncate">{fmtDate(b.purchased_on, lang)} · {b.items}</span>
                    <span className="shrink-0 tabular-nums">{soles(Number(b.total ?? 0))}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <Card title={L("Sales: what they buy in total", "Ventas: qué compran en total")}>
            <SalesCard companyId={s.id} account={s.name} initial={sales.data} initialRange={salesStart.key} ready={sales.ready} today={salesToday} lang={lang === "it" ? "it" : "en"} />
          </Card>
          <Card title={L("Orders and what they buy", "Pedidos y qué compran")}>
            <OrdersCard companyId={s.id} account={s.name} orders={orders.rows} ready={orders.ready} canOrder={me.role !== "viewer"} people={s.people.map((p) => ({ id: p.id, name: p.full_name, email: p.email }))} shipTo={[s.name, s.address, s.city, s.province].filter(Boolean).join(", ")} lang={lang === "it" ? "it" : "en"} meId={me.id} manager={isManager(me)} listPrices={listPrices} listLabel={rule.column ? PRICE_COLUMN_LABEL[rule.column][lang === "it" ? "it" : "en"] : null} />
          </Card>
          <Card title={L("Recent activity", "Actividad reciente")}>
            {s.recent.length === 0 ? <Empty>{L("No calls, visits or orders logged yet.", "Ninguna actividad registrada.")}</Empty> : (
              <ol className="space-y-2.5">
                {s.recent.map((a) => (
                  <li key={a.id} className="flex gap-3 text-sm">
                    <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${a.outcome === "order" ? "bg-emerald-500" : a.type === "sample" ? "bg-amber-500" : "bg-brand-500"}`} />
                    <div className="min-w-0 flex-1">
                      <p><b className="font-medium">{activityHeadline(a, label(ACTIVITY_TYPES, a.type, lang), a.outcome ? label(ACTIVITY_OUTCOMES, a.outcome, lang) : null, lang)}</b>{a.contact_name && <> · <Link href={`/contacts/${a.contact_id}`} className="hover:text-brand-700">{a.contact_name}</Link></>}</p>
                      {a.body && <p className="truncate text-stone-600">{a.body}</p>}
                      {a.note && <p className="whitespace-pre-wrap text-stone-700">📝 {a.note}</p>}
                      <p className="flex flex-wrap items-center gap-1 text-xs text-muted">{fmtDate(a.occurred_at, lang)}{a.owner_name ? ` · ${a.owner_name}` : ""}<MeetingNotes activityId={a.id} type={a.type} title={[actLabel(a), a.contact_name, a.owner_name].filter(Boolean).join(" · ")} hasNotes={hints.notes.has(a.id)} fileCount={hints.files.get(a.id)} meId={me.id} manager={isManager(me)} canEdit={me.role !== "viewer"} />{me.role !== "viewer" && <EditActivity full={a.owner_id === me.id || isManager(me)} a={{ id: a.id, type: a.type, outcome: a.outcome, subject: a.subject, body: a.body, note: a.note, private: !!a.private, occurred_at: a.occurred_at }} />}</p>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </div>

        <div className="space-y-5">
          {(details.length > 0 || comments.length > 0) && (
            <Card title={L("Account details", "Datos del cliente")} action={master?.price_list ? <Link href={`/catalog?for=${s.id}`} className="text-xs font-medium text-brand-700">{L("Their prices", "Sus precios")} →</Link> : undefined}>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                {details.map((d) => (
                  <div key={d.label} className={d.label === L("Price list", "Lista de precios") ? "col-span-2" : undefined}>
                    <dt className="text-[11px] text-muted">{d.label}</dt>
                    <dd className="tabular">{String(d.value)}</dd>
                  </div>
                ))}
              </dl>
              {rule.special && <p className="mt-2 text-xs text-amber-800">{L("Customer-specific price sheet: check it before quoting.", "Lista especial: revísala antes de cotizar.")}</p>}
              {comments.map((c) => <p key={c} className="mt-2 text-xs text-stone-600">{c}</p>)}
            </Card>
          )}
          <Card title={`${L("Files", "Archivos")}${files.length ? ` (${files.length})` : ""}`}>
            <AccountFiles companyId={s.id} files={files} meId={me.id} manager={isManager(me)} canAdd={me.role !== "viewer"} activityLabels={activityLabels} />
          </Card>
          {!isSupplier && (
            <Card title={L("Menu and supply", "Menú y proveedores")}>
              <RestaurantProfile id={s.id} p={profile} distributors={distributors ?? []} canEdit={canEditProfile} />
            </Card>
          )}
          {buyerList.length > 0 && (
            <Card title={`${L("Buys through them", "Compran a través de")} (${buyerList.length})`}>
              <ul className="divide-y divide-line text-sm">
                {buyerList.slice(0, 25).map((b) => (
                  <li key={b.id} className="flex items-center justify-between gap-2 py-1.5">
                    <Link href={`/companies/${b.id}`} className="min-w-0 truncate hover:text-brand-700">{b.name}</Link>
                    <span className="shrink-0 text-xs text-muted">{[b.city, b.province, b.loc > 1 ? L(`${b.loc} loc.`, `${b.loc} locales`) : null, b.price ? `$${b.price}` : null].filter(Boolean).join(" · ")}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {s.reorder && (
            <Card title={<span className="flex items-center gap-2"><RefreshCw size={15} className="text-stone-400" /> {L("Order rhythm", "Ritmo de pedidos")}</span>}>
              <p className="text-sm">{L(`Orders about every ${s.reorder.every} days.`, `Compra más o menos cada ${s.reorder.every} días.`)}</p>
              <p className={`text-sm ${s.reorder.dueIn <= 0 ? "font-medium text-amber-800" : "text-muted"}`}>
                {s.reorder.dueIn <= 0 ? L(`Next order is ${-s.reorder.dueIn} days late.`, `Próximo pedido atrasado ${-s.reorder.dueIn} días.`) : L(`Next order expected in about ${s.reorder.dueIn} days.`, `Próximo pedido en unos ${s.reorder.dueIn} días.`)}
              </p>
            </Card>
          )}
          <Card title={L("Deals", "Negocios")} action={me.role !== "viewer" ? <Link href={`/deals?new=1&company=${s.id}`} className="text-xs font-medium text-brand-700">+ {L("New", "Nuevo")}</Link> : undefined}>
            {s.deals.length === 0 ? <p className="text-sm text-muted">{L("No deals with this company yet.", "Ningún negocio.")}</p> : (
              <ul className="divide-y divide-line">
                {s.deals.map((d) => (
                  <li key={d.id} className="py-2 text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <Link href={`/deals?deal=${d.id}`} className="min-w-0 truncate font-medium hover:text-brand-700">{d.name}</Link>
                      <Badge tone={d.stage === "won" ? "green" : d.stage === "lost" ? "neutral" : "blue"}>{stageInfo(d.stage)[lang]}</Badge>
                    </div>
                    {d.via && (
                      <p className="text-xs text-muted">
                        {d.via.role === "broker" ? L("via broker", "vía intermediario") : L("for", "para")}{" "}
                        <Link href={`/companies/${d.via.id}`} className="font-medium text-stone-700 hover:text-brand-700">{d.via.name}</Link>
                      </p>
                    )}
                    <p className="text-xs text-muted">{[d.value != null ? usd(d.value) : null, d.owner_name, d.next_step_at ? fmtDate(d.next_step_at, lang) : null].filter(Boolean).join(" · ")}</p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          {(former?.length ?? 0) > 0 && (
            <Card title={L("Used to work here", "Trabajaron aquí")}>
              <ul className="space-y-1 text-sm">
                {former!.map((f, i) => (
                  <li key={i}><Link href={`/contacts/${f.contact_id}`} className="hover:text-brand-700">{(f.contacts as unknown as { full_name: string } | null)?.full_name}</Link> <span className="text-muted">{f.title ? `· ${f.title}` : ""} · {L("until", "hasta el")} {fmtDate(f.end_date, lang)}</span></li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
