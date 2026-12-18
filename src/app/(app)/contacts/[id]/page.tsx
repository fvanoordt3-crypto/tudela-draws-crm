import { formatPhone } from "@/lib/normalize";
import { BackLink } from "@/components/back-link";
import { editionLabel } from "@/lib/show-series";
import { countryName } from "@/lib/countries";
import Link from "@/components/link";
import { notFound } from "next/navigation";
import { ExternalLink, Globe, Mail, Phone, Plus, RefreshCw, Smartphone } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { getT, getTz, isManager, requireProfile, loadTeamTerritory } from "@/lib/session";
import { ACTIVITY_OUTCOMES, ACTIVITY_TYPES, CHANNELS, CONTACT_STATUSES, EMAIL_STATUSES, LEAD_SOURCES, RELATIONSHIPS, label } from "@/lib/picklists";
import { EMAIL_REASON_TEXT, emailBadgeText } from "@/lib/i18n";
import { fmtDate, fmtTime, localDate } from "@/lib/dates";
import { reorderStatus, stageInfo } from "@/lib/deals";
import { usd } from "@/lib/shows";
import { Badge, Card, EMAIL_TONE, Empty, REL_TONE, STATUS_TONE } from "@/components/ui";
import { TaskCheck } from "@/components/task-check";
import { ContactActions } from "@/components/contact-actions";
import { MailtoLogged, TapLogged } from "@/components/email-logged";
import { ComposeEmailLink } from "@/components/compose-email-link";
import { ScheduleMeeting } from "@/components/schedule-meeting";
import { connectionRow } from "@/lib/oauth";
import { canSendWith } from "@/lib/calendar-api";
import { CardCheck } from "@/components/card-check";
import { ContactEditForm, ActivityForm, TaskForm, EmailActions, JobChangeBox, QuickFacts } from "./parts";
import { EditActivity } from "@/components/edit-activity";
import { SaveAllButton, SaveBar } from "@/components/save-all";
import { AssignPicker } from "@/components/assign";
import { assignedTo, canEditRecord, manualRep, passedBy } from "@/lib/assignment";
import { activityHeadline } from "@/lib/invite-log";
import { MeetingNotes } from "@/components/meeting-notes";
import { RecordMeetingButton } from "@/components/record-meeting";
import { PurchasesCard, type Purchase } from "@/components/purchases-card";
import { zonesWith } from "@/lib/delivery";
import { SalesOrderButton } from "@/components/sales-order-button";
import { activityExtrasHints } from "@/lib/account-files.server";

export const dynamic = "force-dynamic";

export default async function ContactPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await requireProfile();
  const { t, lang } = await getT();
  const tz = await getTz();
  const supabase = await createClient();

  const { data: c } = await supabase.from("contacts").select("*, profiles!contacts_owner_id_fkey(full_name)").eq("id", id).maybeSingle();
  if (!c) notFound();
  // The business card photo(s) and a show badge link, kept from the booth.
  const cardPhotoPaths = ((c.custom?.card?.photos ?? []) as string[]).slice(0, 4);
  // Everything below is asked for at the same time: one trip to the database instead of seven.
  const [{ data: seatRow }, calConn, { data: co }, terr, { data: cardSigned }, acts, tasks, jobs, known, alerts, show, colleagues, deals, orders, purchases, deliveryPcts] = await Promise.all([
    // Held for a rep who hasn't joined yet: show the rep, not the admin holding the record.
    c.custom?.seat_pending && c.custom?.sales_manager
      ? supabase.from("sales_seats").select("display_name").eq("key", c.custom.sales_manager).maybeSingle()
      : Promise.resolve({ data: null }),
    me.role !== "viewer" ? connectionRow(supabase) : Promise.resolve(null),
    c.company_id ? supabase.from("companies").select("website, province").eq("id", c.company_id).maybeSingle() : Promise.resolve({ data: null }),
    loadTeamTerritory(),
    cardPhotoPaths.length ? supabase.storage.from("contact-files").createSignedUrls(cardPhotoPaths, 60 * 60 * 6) : Promise.resolve({ data: [] }),
    supabase.from("activities").select("id, type, outcome, subject, body, note, private, occurred_at, owner_id, contact_id, profiles!activities_owner_id_fkey(full_name)").or(c.company_id ? `contact_id.eq.${id},and(contact_id.is.null,company_id.eq.${c.company_id})` : `contact_id.eq.${id}`).order("occurred_at", { ascending: false }).limit(50),
    supabase.from("tasks").select("id, title, due_at, status, assignee_id, created_by, profiles!tasks_assignee_id_fkey(full_name)").eq("contact_id", id).eq("status", "open").order("due_at"),
    supabase.from("contact_employments").select("*").eq("contact_id", id).order("start_date", { ascending: false, nullsFirst: false }),
    supabase.from("contact_known_by").select("profiles(full_name)").eq("contact_id", id),
    supabase.from("job_change_alerts").select("id, source, detail, confidence").eq("contact_id", id).eq("status", "open"),
    c.trade_show_id ? supabase.from("trade_shows").select("id, name, starts_on").eq("id", c.trade_show_id).maybeSingle() : Promise.resolve({ data: null }),
    // Knowing more than one person per account keeps the relationship when someone leaves.
    c.company_id
      ? supabase.from("contacts").select("id, full_name, job_title").eq("company_id", c.company_id).neq("id", id).is("deleted_at", null).order("last_name").limit(12)
      : Promise.resolve({ data: [] as { id: string; full_name: string; job_title: string | null }[] }),
    supabase.from("deals").select("id, name, stage, value, next_step_at").is("deleted_at", null).or(c.company_id ? `contact_id.eq.${id},company_id.eq.${c.company_id}` : `contact_id.eq.${id}`).order("updated_at", { ascending: false }).limit(10),
    // Orders logged for this account, to learn its reorder rhythm.
    supabase.from("activities").select("occurred_at").eq("outcome", "order").or(c.company_id ? `contact_id.eq.${id},company_id.eq.${c.company_id}` : `contact_id.eq.${id}`).order("occurred_at", { ascending: false }).limit(24),
    supabase.from("purchases").select("id, purchased_on, channel, items, total, status, origin, cost, payment_method, promo_code, delivery, delivery_fee, delivery_zone").eq("contact_id", id).order("purchased_on", { ascending: false }).limit(50),
    supabase.from("app_settings").select("value").eq("key", "delivery_pcts").maybeSingle(),
  ]);
  const seatOwner = c.custom?.seat_pending ? ((seatRow?.display_name as string | undefined) ?? (c.custom?.sales_manager as string | undefined)) : undefined;
  // Offer "Send from CRM" only when the mailbox works and was allowed to send; otherwise a "connect" hint.
  const mailFrom = calConn && calConn.status === "ok" && canSendWith(calConn.provider, calConn.scopes.split(/\s+/)) ? (calConn.account_email || me.email) : "";
  const rep = assignedTo({ ...c, companyProvince: co?.province ?? null }, terr);
  const repOptions = [...terr.repIds].map((rid) => ({ id: rid, name: terr.names.get(rid) ?? "" })).sort((a, b) => a.name.localeCompare(b.name));
  // Which meetings already have notes/files (the notes themselves load only when opened).
  const hints = await activityExtrasHints(supabase, (acts.data ?? []).map((a) => a.id as string));
  const cardPhotos = (cardSigned ?? []).map((x) => x.signedUrl).filter(Boolean) as string[];
  const badge = (c.custom?.badge ?? null) as { url?: string; code?: string } | null;
  const reorder = reorderStatus((orders.data ?? []).map((o) => o.occurred_at), localDate());
  const L = (en: string, it: string) => (lang === "it" ? it : en);

  // Reps edit what they added, what was handed to them and what sits in their territory.
  const canEdit = canEditRecord(me, { ...c, companyProvince: co?.province ?? null }, terr);
  // Logging a call, visit or note is open to the whole team: the activity is yours, the contact stays its owner's.
  const canLog = me.role !== "viewer";
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const any = (x: unknown) => x as any;
  const ownerFirst = String(seatOwner ?? any(c.profiles)?.full_name ?? "").split(" ")[0];

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <BackLink href="/contacts" label={t.contacts} />
          <h1 className="mt-1 text-xl font-semibold tracking-tight sm:text-2xl">{c.full_name}</h1>
          <p className="text-sm text-muted">
            {[c.job_title, c.company_id ? <Link key="co" href={`/companies/${c.company_id}`} className="hover:text-brand-700">{c.company_name}</Link> : c.company_name].filter(Boolean).reduce<React.ReactNode[]>((a, x, i) => (i ? [...a, " · ", x] : [x]), [])}
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {c.audience === "consumer" && <Badge tone="brand">{L("Consumer (e-commerce)", "Consumidor final (D2C)")}</Badge>}
            <Badge tone={STATUS_TONE[c.status]}>{label(CONTACT_STATUSES, c.status, lang)}</Badge>
            {c.channel && <Badge>{label(CHANNELS, c.channel, lang)}</Badge>}
            {c.relationship && <Badge tone={REL_TONE[c.relationship]}>{label(RELATIONSHIPS, c.relationship, lang)}</Badge>}
            {c.buying_role === "decision_maker" && <Badge tone="brand">{L("Decision maker", "Decisor")}</Badge>}
            {show.data && <Link href={`/shows/${show.data.id}`}><Badge tone="blue">{L("Met at", "Conocido en")} {editionLabel(show.data)}</Badge></Link>}
            {c.do_not_contact && <Badge tone="red">{lang === "it" ? "No contactar" : "Do not contact"}</Badge>}
            {(c.tags ?? []).map((tag: string) => <Badge key={tag} tone={tag === "check-card" ? "amber" : "blue"}>{tag === "check-card" ? L("To check", "Por revisar") : tag}</Badge>)}
          </div>
        </div>
        <div className="w-full text-xs text-muted sm:w-auto sm:text-right">
          {c.audience !== "consumer" && <p className="mb-0.5 flex items-center gap-1 sm:justify-end">{L("Assigned to", "Asignado a")}: <b className="text-ink"><AssignPicker kind="contact" id={c.id} current={rep} manual={!!manualRep(c) && rep === manualRep(c)} reps={repOptions} canAssign={me.role !== "viewer"} passedBy={passedBy(c.custom, terr)} /></b></p>}
          <p>{L("Added by", "Agregado por")}: <b className="text-ink">{seatOwner ?? any(c.profiles)?.full_name}</b>{seatOwner && <span> {lang === "it" ? "(aún no entra al CRM)" : "(not in the CRM yet)"}</span>}</p>
          {(known.data?.length ?? 0) > 0 && <p>{t.knownBy}: {known.data!.map((k) => any(k.profiles)?.full_name).join(", ")}</p>}
          <p>{L("Last contact", "Último contacto")}: <b className="text-ink">{c.last_contacted_at ? fmtDate(c.last_contacted_at, lang) : L("never", "nunca")}</b></p>
          {c.lead_source && (
            <p className="mt-1">
              {L("Came from", "Origen")}: <Link href={`/contacts?who=all&source=${c.lead_source}`} className="font-medium text-ink hover:text-brand-700">{label(LEAD_SOURCES, c.lead_source, lang)}</Link>
              {any(c.custom)?.first_touch?.at ? ` · ${fmtDate(any(c.custom).first_touch.at, lang)}` : ""}
              {any(c.custom)?.first_touch?.utm_source ? ` · ${any(c.custom).first_touch.utm_source}${any(c.custom).first_touch.utm_campaign ? ` / ${any(c.custom).first_touch.utm_campaign}` : ""}` : ""}
            </p>
          )}
          {c.source_detail && <p className="mt-1">{c.source_detail}</p>}
        </div>
      </div>

      {/* One Save for the whole page: details and anything typed in the Log box, in one go. */}
      {(canEdit || canLog) && (
        <div className="flex justify-end">
          <SaveAllButton />
          <SaveBar />
        </div>
      )}

      {(c.tags ?? []).includes("check-card") && canEdit && (
        <CardCheck contactId={c.id} flags={c.custom?.card?.flags ?? {}} raw={c.custom?.card?.raw} lang={lang} source={c.custom?.card?.source} />
      )}

      {(cardPhotos.length > 0 || badge) && (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-white p-3 text-xs">
          {cardPhotos.map((u, i) => (
            <a key={u} href={u} target="_blank" rel="noopener noreferrer" title={L("Open the card photo", "Abrir la foto de la tarjeta")}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={u} alt={i === 0 ? L("Business card", "Tarjeta de presentación") : L("Back of the card", "Reverso de la tarjeta")} className="h-20 w-auto max-w-[9rem] rounded-lg border border-line object-cover" />
            </a>
          ))}
          {cardPhotos.length > 0 && <span className="text-muted">{L("Business card as scanned. Tap to open it full size.", "La tarjeta como se escaneó. Toca para verla en grande.")}</span>}
          {badge?.url && <a href={badge.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-brand-700 underline"><ExternalLink size={13} /> {L("Show badge link", "Enlace del gafete de la feria")}</a>}
          {badge?.code && <span className="text-muted">{L("Badge number", "Número de gafete")}: <b className="text-ink">{badge.code}</b></span>}
        </div>
      )}

      {(alerts.data ?? []).map((a) => (
        <JobChangeBox key={a.id} alertId={a.id} contactId={c.id} detail={a.detail} canEdit={canEdit} />
      ))}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3 [&>*]:min-w-0">
        <div className="space-y-5 lg:col-span-2">
          <Card>
            <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
              {c.email && (
                <span className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
                  <Mail size={15} className="text-stone-400" />
                  {me.role !== "viewer"
                    ? <ComposeEmailLink email={c.email} className="min-w-0 break-all hover:text-brand-700">{c.email}</ComposeEmailLink>
                    : <MailtoLogged contactId={c.id} email={c.email} enabled={false} className="min-w-0 break-all hover:text-brand-700">{c.email}</MailtoLogged>}
                  <Badge tone={EMAIL_TONE[c.email_status]} title={c.email_reason ? EMAIL_REASON_TEXT[c.email_reason]?.[lang] : undefined}>{emailBadgeText(c.email_status, c.email_reason, lang, label(EMAIL_STATUSES, c.email_status, lang))}</Badge>
                </span>
              )}
              {c.mobile && <span className="flex flex-wrap items-center gap-2"><TapLogged contactId={c.id} kind="call" href={`tel:${c.mobile}`} enabled={me.role !== "viewer"} className="flex items-center gap-2 hover:text-brand-700"><Smartphone size={15} className="text-stone-400" />{formatPhone(c.mobile)}</TapLogged></span>}
              {c.phone && <span className="flex flex-wrap items-center gap-2"><TapLogged contactId={c.id} kind="call" href={`tel:${c.phone}`} enabled={me.role !== "viewer"} className="flex items-center gap-2 hover:text-brand-700"><Phone size={15} className="text-stone-400" />{formatPhone(c.phone)}</TapLogged></span>}
              {(() => {
                const site: string | null = co?.website || c.custom?.website || null;
                return site ? <a href={site.startsWith("http") ? site : `https://${site}`} target="_blank" rel="noopener noreferrer" className="flex min-w-0 items-center gap-1.5 break-all hover:text-brand-700"><Globe size={14} className="shrink-0 text-stone-400" />{site.replace(/^https?:\/\//, "")}</a> : null;
              })()}
              {c.custom?.instagram && <a href={`https://www.instagram.com/${String(c.custom.instagram).replace(/^@/, "")}/`} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5 hover:text-brand-700"><ExternalLink size={14} className="text-stone-400" />Instagram @{String(c.custom.instagram).replace(/^@/, "")}</a>}
              {c.custom?.facebook && <a href={/^https?:/i.test(String(c.custom.facebook)) ? String(c.custom.facebook) : `https://www.facebook.com/${String(c.custom.facebook)}`} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5 hover:text-brand-700"><ExternalLink size={14} className="text-stone-400" />Facebook {String(c.custom.facebook)}</a>}
              {(c.custom?.street || c.custom?.zip) && <p className="text-xs text-muted">{[c.custom?.street, [c.city, c.province, c.custom?.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ")}</p>}
              {c.custom?.country && <p className="text-xs text-muted">{[c.city, countryName(c.custom.country, lang === "it" ? "it" : "en")].filter(Boolean).join(", ")}</p>}
              {c.linkedin_url ? (
                <a href={c.linkedin_url} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 text-sky-700 hover:underline"><ExternalLink size={14} />{t.verifyLinkedIn}</a>
              ) : (
                <a href={`https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${c.full_name} ${c.company_name ?? ""}`)}`} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 text-muted hover:text-sky-700"><ExternalLink size={14} />{t.verifyLinkedIn}</a>
              )}
            </div>
            {c.email && c.email_reason && c.email_status !== "valid" && (
              <p className="mt-2 text-xs text-muted">{EMAIL_REASON_TEXT[c.email_reason]?.[lang]}</p>
            )}
            {canEdit && c.email && <EmailActions contactId={c.id} status={c.email_status} />}
            {c.audience !== "consumer" && (
              <div className="mt-4 border-t border-line pt-4">
                <QuickFacts contactId={c.id} role={c.buying_role} relationship={c.relationship} canEdit={canEdit} />
                {!canEdit && me.role !== "viewer" && <p className="mt-1.5 text-xs text-muted">{L(`This contact belongs to ${rep && rep !== me.id ? terr.names.get(rep)?.split(" ")[0] ?? ownerFirst : ownerFirst || "a colleague"}. Only they or a manager can change these details. Agreed who works it? Change "Assigned to" above.`, `Este contacto es de ${rep && rep !== me.id ? terr.names.get(rep)?.split(" ")[0] ?? ownerFirst : ownerFirst || "un colega"}. Solo esa persona o un encargado pueden cambiar estos datos. ¿Se pusieron de acuerdo sobre quién lo atiende? Cambia "Asignado a" arriba.`)}</p>}
              </div>
            )}
            {(c.mobile || c.phone || c.email) && (
              <div className="mt-4 border-t border-line pt-4">
                <ContactActions contactId={c.id} companyId={c.company_id} name={c.full_name} firstName={c.first_name} lastName={c.last_name} city={c.city} state={c.province} companyName={c.company_name} myName={me.full_name} phone={c.mobile || c.phone} email={c.email} nextStep={c.next_step} nextStepAt={c.next_step_at} canLog={me.role !== "viewer"} mailFrom={mailFrom} shipTo={[c.company_name, c.custom?.street, [c.city, c.province, c.custom?.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ")} />
              </div>
            )}
            {/* Sales order straight from the person who placed it (joe, 14 Dec): goes to customer service, saved on their company. */}
            {c.company_id && me.role !== "viewer" && (
              <div className="mt-3"><SalesOrderButton companyId={c.company_id} contactId={c.id} lang={lang === "it" ? "it" : "en"} label={L("New sales order", "Nuevo pedido")} /></div>
            )}
                        {me.role !== "viewer" && <div className="mt-3"><RecordMeetingButton contactId={c.id} companyId={c.company_id} /></div>}
                        {me.role !== "viewer" && <ScheduleMeeting contactId={c.id} firstName={c.first_name || c.full_name.split(" ")[0]} email={c.email} provider={calConn && calConn.status === "ok" ? calConn.provider : null} lang={lang} />}
          </Card>

          {canLog && (
            <Card title={t.logActivity}>
              {!canEdit && ownerFirst && (
                <p className="mb-2 text-xs text-muted">{L(`${ownerFirst} owns this contact. What you log is saved under your name and ${ownerFirst} sees it; a next step becomes your own task.`, `El contacto es de ${ownerFirst}. Lo que registres queda a tu nombre y ${ownerFirst} lo ve; el próximo paso se vuelve una tarea tuya.`)}</p>
              )}
              <ActivityForm contactId={c.id} companyId={c.company_id} />
            </Card>
          )}

          <Card title={t.activities}>
            {(acts.data?.length ?? 0) === 0 ? <Empty>—</Empty> : (
              <ol className="space-y-3">
                {acts.data!.map((a) => (
                  <li key={a.id} className="flex gap-3">
                    <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-brand-500" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm">
                        <b>{activityHeadline(a, label(ACTIVITY_TYPES, a.type, lang), a.outcome ? label(ACTIVITY_OUTCOMES, a.outcome, lang) : null, lang)}</b>
                        {a.private && <Badge tone="amber">🔒</Badge>}
                        {!a.contact_id && <span className="ml-1.5"><Badge>{L("Account", "Empresa")}{c.company_name ? `: ${c.company_name}` : ""}</Badge></span>}
                      </p>
                      {a.body && <p className="whitespace-pre-wrap text-sm text-stone-700">{a.body}</p>}
                      {a.note && <p className="whitespace-pre-wrap text-sm text-stone-800">📝 {a.note}</p>}
                      <p className="flex flex-wrap items-center gap-1 text-xs text-muted">{fmtDate(a.occurred_at, lang, tz)} {fmtTime(a.occurred_at, lang, tz)} · {seatOwner && a.owner_id === c.owner_id ? seatOwner : any(a.profiles)?.full_name}<MeetingNotes activityId={a.id} type={a.type} title={[`${label(ACTIVITY_TYPES, a.type, lang)} ${fmtDate(a.occurred_at, lang, tz)}`, c.full_name].filter(Boolean).join(" · ")} hasNotes={hints.notes.has(a.id)} fileCount={hints.files.get(a.id)} meId={me.id} manager={isManager(me)} canEdit={me.role !== "viewer"} />{me.role !== "viewer" && <EditActivity full={a.owner_id === me.id || isManager(me)} a={{ id: a.id, type: a.type, outcome: a.outcome, subject: a.subject, body: a.body, note: a.note, private: a.private, occurred_at: a.occurred_at }} />}</p>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </Card>

          {/* Second big Save right under Activity (joe, 11 Dec): saves the whole page, same as the one at the top. */}
          {(canEdit || canLog) && <SaveAllButton wide />}
        </div>

        <div className="space-y-5">
          {reorder && (
            <div className={`flex items-start gap-3 rounded-2xl border p-4 text-sm ${reorder.dueIn <= 0 ? "border-amber-300 bg-amber-50" : "border-line bg-white"}`}>
              <RefreshCw size={16} className={reorder.dueIn <= 0 ? "mt-0.5 text-amber-700" : "mt-0.5 text-stone-400"} />
              <div>
                <p className="font-medium">{reorder.dueIn <= 0 ? L("Reorder due", "Recompra esperada") : L(`Next reorder in about ${reorder.dueIn} days`, `Próxima recompra en unos ${reorder.dueIn} días`)}</p>
                <p className="text-xs text-muted">{L(`Orders about every ${reorder.every} days. Last order ${fmtDate(reorder.last, lang)}.`, `Compra más o menos cada ${reorder.every} días. Último pedido ${fmtDate(reorder.last, lang)}.`)}</p>
              </div>
            </div>
          )}
          {(() => {
            // Data from the client's Excel (BD CLIENTES), kept in the contact's custom fields.
            const x = (c.custom ?? {}) as Record<string, string | undefined>;
            const rows = [[L("ID (DNI)", "DNI"), x.dni], [L("Gender", "Sexo"), x.gender], [L("Age", "Edad"), x.age], [L("Address", "Dirección"), x.address], [L("District", "Distrito"), x.district], [L("Origin", "Origen"), c.lead_source]]
              .filter(([, v]) => v && !["consumer", "other"].includes(String(v)));
            return rows.length ? (
              <div className="rounded-xl border border-line bg-white p-4">
                <h2 className="mb-2 text-sm font-semibold">{L("Customer details", "Datos del cliente")}</h2>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-3">
                  {rows.map(([k, v]) => <div key={k}><dt className="text-[11px] text-muted">{k}</dt><dd>{v}</dd></div>)}
                </dl>
              </div>
            ) : null;
          })()}
          <PurchasesCard contactId={c.id} purchases={(purchases.data ?? []) as Purchase[]} lang={lang} canEdit={me.role !== "viewer"}
            district={c.city ?? ((c.custom ?? {}) as { district?: string }).district ?? null} zones={zonesWith(deliveryPcts.data?.value as string | undefined)} />
          <Card title={L("Deals", "Negocios")} action={me.role !== "viewer" ? <Link href={`/deals?new=1&contact=${c.id}`} className="inline-flex items-center gap-1 text-xs font-medium text-brand-700"><Plus size={14} /> {L("New deal", "Nuevo")}</Link> : undefined}>
            {(deals.data ?? []).length ? (
              <ul className="divide-y divide-line">
                {(deals.data ?? []).map((d) => (
                  <li key={d.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                    <Link href={`/deals?deal=${d.id}`} className="min-w-0 flex-1 truncate font-medium hover:text-brand-700">{d.name}</Link>
                    <Badge tone={d.stage === "won" ? "green" : d.stage === "lost" ? "neutral" : "blue"}>{stageInfo(d.stage)[lang]}</Badge>
                    {d.value != null && <span className="tabular text-xs text-muted">{usd(Number(d.value))}</span>}
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-muted">{L("No deals yet. Add one when there's a real chance to sell.", "Ningún negocio. Agrega uno cuando haya una oportunidad real.")}</p>}
          </Card>
          <Card title={t.tasks}>
            {(tasks.data?.length ?? 0) > 0 && (
              <ul className="mb-3 divide-y divide-line">
                {tasks.data!.map((x) => (
                  <li key={x.id} className="flex items-center gap-2.5 py-2">
                    {x.assignee_id === me.id || x.created_by === me.id || isManager(me) ? <TaskCheck id={x.id} title={t.done} /> : <span className="h-5 w-5 shrink-0" />}
                    <span className="flex-1 text-sm">{x.title}{x.assignee_id !== me.id && any(x.profiles)?.full_name && <span className="text-xs text-muted"> · {any(x.profiles).full_name.split(" ")[0]}</span>}</span>
                    <span className="text-xs text-muted">{fmtDate(x.due_at, lang, tz)}</span>
                  </li>
                ))}
              </ul>
            )}
            {me.role !== "viewer" && <TaskForm contactId={c.id} />}
          </Card>

          {c.company_id && (
            <Card title={L(`Others at ${c.company_name}`, `Otros en ${c.company_name}`)}>
              {(colleagues.data ?? []).length ? (
                <ul className="space-y-1.5 text-sm">
                  {(colleagues.data ?? []).map((p) => (
                    <li key={p.id}><Link href={`/contacts/${p.id}`} className="font-medium hover:text-brand-700">{p.full_name}</Link>{p.job_title && <span className="text-muted"> · {p.job_title}</span>}</li>
                  ))}
                </ul>
              ) : <p className="text-sm text-muted">{L("Only one person known here. Add a second contact so we keep the customer if they leave.", "Conoces a una sola persona aquí. Agrega un segundo contacto para no perder la cuenta si se va.")}</p>}
            </Card>
          )}
          <Card title={lang === "it" ? "Detalles" : "Details"}>
            <ContactEditForm key={`${c.updated_at}|${c.next_step_at}|${c.next_step}`} contact={c} readOnly={!canEdit} canArchive={me.role !== "viewer" && (c.owner_id === me.id || isManager(me))} />
          </Card>

          <Card title={t.history} action={canEdit && (alerts.data?.length ?? 0) === 0 ? <JobChangeBox alertId={null} contactId={c.id} detail={null} canEdit /> : undefined}>
            {(jobs.data?.length ?? 0) === 0 ? (
              <p className="text-sm text-muted">{c.company_name ? `${c.job_title ? c.job_title + ", " : ""}${c.company_name}` : "—"}</p>
            ) : (
              <ol className="space-y-2 text-sm">
                {jobs.data!.map((j) => (
                  <li key={j.id}>
                    <b>{j.company_name}</b>{j.title ? `, ${j.title}` : ""}
                    <p className="text-xs text-muted">{j.start_date ?? "?"} → {j.end_date ?? (lang === "it" ? "hoy" : "now")} · {j.source}</p>
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
