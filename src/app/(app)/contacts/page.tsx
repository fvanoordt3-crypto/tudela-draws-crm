import Link from "@/components/link";
import { editionLabel } from "@/lib/show-series";
import { redirect } from "next/navigation";
import { Download, Map as MapIcon, Rows3 } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { getT, isManager, requireProfile, loadTeamTerritory } from "@/lib/session";
import { applyContactFilters, LIST_COLUMNS, type ContactFilters } from "@/lib/contact-filters";
import { CHANNELS, CONTACT_STATUSES, EMAIL_STATUSES, RELATIONSHIPS, label } from "@/lib/picklists";
import { daysAgo, fmtDate, localDate } from "@/lib/dates";
import { parsePeriod, describePeriod, pickerYears } from "@/lib/period";
import { PeriodPicker } from "@/components/period-picker";
import { Badge, EMAIL_TONE, Empty, REL_TONE, STATUS_TONE } from "@/components/ui";
import { FilterBar } from "@/components/filter-bar";
import { LogCall } from "@/components/log-call";
import { CopyEmails } from "@/components/copy-emails";
import { RoutePlanner } from "@/components/route-planner";
import { ownerLabel, seatNames, type Seat } from "@/lib/seats";
import { EMAIL_REASON_TEXT, emailBadgeText } from "@/lib/i18n";
import { assignedTo, manualRep, sellsTerritory } from "@/lib/assignment";
import { AssignPicker, PageCheck, RowCheck, SelectionBar, SelectionProvider } from "@/components/assign";

export const dynamic = "force-dynamic";
const PAGE = 50;

export default async function ContactsPage({ searchParams }: { searchParams: Promise<ContactFilters> }) {
  const me = await requireProfile();
  const { t, lang } = await getT();
  const f = await searchParams;
  // Reps land on their own territory; "All states" (or any search) reaches every contact.
  if (sellsTerritory(me) && Object.keys(f).length === 0) redirect("/contacts?assigned=me");
  const supabase = await createClient();
  const page = Math.max(1, Number(f.page ?? 1));
  const base = supabase.from("contacts").select(LIST_COLUMNS, { count: "exact" });
  const { query } = await applyContactFilters(supabase, base, f, me.id);
  // Emails for the whole filtered list (not just this page), skipping bad and do-not-contact addresses.
  const { query: emailQuery } = await applyContactFilters(supabase, supabase.from("contacts").select("email").not("email", "is", null).in("email_status", ["valid", "risky", "unchecked"]).eq("do_not_contact", false), f, me.id);
  const [{ data, count }, owners, emailsRes, showsRes, seatsRes, terr] = await Promise.all([
    query.range((page - 1) * PAGE, page * PAGE - 1),
    supabase.from("profiles").select("id, full_name").eq("active", true).order("full_name"),
    emailQuery.limit(2000),
    supabase.from("trade_shows").select("id, name, starts_on").is("deleted_at", null).order("starts_on", { ascending: false }).limit(40),
    supabase.from("sales_seats").select("key, display_name, profile_id").order("display_name"),
    loadTeamTerritory(),
  ]);
  const reps = [...terr.repIds].map((id) => ({ id, full_name: terr.names.get(id) ?? "" })).sort((a, b) => a.full_name.localeCompare(b.full_name));
  const repOptions = reps.map((r) => ({ id: r.id, name: r.full_name }));
  const canAssign = me.role !== "viewer"; // joe 11 Dec: every rep may pass any contact to a colleague
  const canSelect = me.role !== "viewer";
  const seats = (seatsRes.data ?? []) as Seat[];
  const names = seatNames(seats);
  // Owner filter: people with a login, then reps who haven't joined yet.
  const ownerOptions = [
    ...(owners.data ?? []),
    ...seats.filter((s) => !s.profile_id).map((s) => ({ id: `seat:${s.key}`, full_name: `${s.display_name} (${lang === "it" ? "aún no entra" : "not joined yet"})` })),
  ];
  const emails = Array.from(new Set(((emailsRes.data ?? []) as { email: string }[]).map((r) => r.email)));
  const rows = (data ?? []) as Array<Record<string, any>>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const today = localDate();
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v) as [string, string][]);
  const pageLink = (p: number) => {
    const n = new URLSearchParams(qs);
    n.set("page", String(p));
    return `/contacts?${n}`;
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t.contacts}</h1>
          <p className="tabular text-sm text-muted">{count ?? 0} {t.results}</p>
        </div>
        <div className="flex flex-wrap gap-2">
        <Link href="/import#bulk" className="hidden items-center gap-1.5 rounded-lg border border-line bg-white px-3 py-2 text-sm font-medium hover:bg-stone-50 md:inline-flex">
          <Rows3 size={15} /> {lang === "it" ? "Agregar varios contactos" : "Add several"}
        </Link>
        <Link href="/map" className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-3 py-2 text-sm font-medium hover:bg-stone-50">
          <MapIcon size={15} /> {lang === "it" ? "Mapa" : "Map"}
        </Link>
        <RoutePlanner ids={rows.map((r) => r.id)} />
        <CopyEmails emails={emails} />
        <a href={`/api/export/contacts?${qs}`} className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-3 py-2 text-sm font-medium hover:bg-stone-50">
          <Download size={15} /> {t.export}
        </a>
        </div>
      </div>
      <FilterBar owners={ownerOptions} reps={reps} isRep={sellsTerritory(me)} shows={(showsRes.data ?? []).map((s) => ({ id: s.id, name: editionLabel(s) }))} />
      {(() => {
        const thisYear = Number(today.slice(0, 4));
        if (!f.added) return <Link href={`/contacts?${new URLSearchParams({ ...Object.fromEntries(qs), added: String(thisYear) })}`} className="inline-block text-xs text-brand-700">{lang === "it" ? "Filtrar por fecha de ingreso (mes o año)" : "Filter by date added (month or year)"}</Link>;
        const per = parsePeriod(f.added, "28d", today);
        const rest = Object.fromEntries([...qs].filter(([k]) => k !== "added" && k !== "page"));
        return (
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-xs text-muted">
              <span>{lang === "it" ? "Agregados" : "Added"}: {describePeriod(per, lang).label}</span>
              <Link href={`/contacts?${new URLSearchParams(rest)}`} className="text-brand-700">{lang === "it" ? "Quitar filtro" : "Clear"}</Link>
            </div>
            <PeriodPicker basePath="/contacts" param="added" period={per} years={pickerYears(today)} today={today} params={rest} lang={lang === "it" ? "it" : "en"} />
          </div>
        );
      })()}

      {f.assigned === "me" && f.q && (
        <Link href={`/contacts?${new URLSearchParams({ ...Object.fromEntries([...qs].filter(([k]) => k !== "page")), assigned: "all" })}`} className="inline-block text-xs text-brand-700">
          {lang === "it" ? "¿Buscas a alguien fuera de tu zona? Busca en todos los departamentos →" : "Looking for someone outside your territory? Search all states →"}
        </Link>
      )}
      <SelectionProvider>
      {canSelect && <SelectionBar kind="contact" total={count ?? 0} pageIds={rows.map((r) => r.id)} reps={repOptions} canAssign={canAssign} canAssignAll={isManager(me)} canEmail={canSelect} contactFilter={Object.fromEntries(Object.entries(f).filter(([k]) => k !== "page"))} />}
      {rows.length === 0 ? (
        f.assigned === "me" && !f.q && sellsTerritory(me) && !(terr.statesByRep.get(me.id) ?? []).length ? (
          <Empty>
            {lang === "it" ? "Aún no tienes una zona, así que aquí ves solo a las personas que agregaste tú. " : "You have no territory yet, so this view shows only people you added yourself. "}
            <Link href="/contacts?assigned=all" className="font-medium text-brand-700">{lang === "it" ? "Ver todos los contactos, en todos los departamentos →" : "See every contact, all states →"}</Link>
          </Empty>
        ) : <Empty>{t.noResults}</Empty>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-line bg-white">
          <table className="w-full text-sm">
            <thead className="hidden border-b border-line bg-stone-50/60 text-left text-xs text-muted md:table-header-group">
              <tr>
                {canSelect && <th className="w-8 pl-4"><PageCheck ids={rows.map((r) => r.id)} /></th>}
                <th className="px-4 py-2.5 font-medium">{t.name}</th>
                <th className="px-3 py-2.5 font-medium">{t.channel}</th>
                <th className="px-3 py-2.5 font-medium">{t.status}</th>
                <th className="hidden px-3 py-2.5 font-medium xl:table-cell">{t.emailHealth}</th>
                <th className="px-3 py-2.5 font-medium">{t.nextStep}</th>
                <th className="hidden px-3 py-2.5 font-medium lg:table-cell">{t.lastContact}</th>
                <th className="hidden px-3 py-2.5 font-medium md:table-cell">{lang === "it" ? "Asignado a" : "Assigned to"}</th>
                <th className="hidden px-3 py-2.5 font-medium xl:table-cell">{lang === "it" ? "Agregado por" : "Added by"}</th>
                <th />
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((c) => {
                const ago = daysAgo(c.last_contacted_at);
                const rep = assignedTo({ ...c, companyProvince: c.companies?.province }, terr);
                return (
                  <tr key={c.id} className="relative block px-4 py-3 pl-11 hover:bg-stone-50/60 md:table-row md:p-0">
                    {canSelect && <td className="absolute left-4 top-3.5 md:static md:table-cell md:w-8 md:pl-4"><RowCheck id={c.id} label={c.full_name} /></td>}
                    <td className="block md:table-cell md:px-4 md:py-2.5">
                      <Link href={`/contacts/${c.id}`} className="font-medium hover:text-brand-700">{c.full_name}</Link>
                      <p className="truncate text-xs text-muted md:max-w-[15rem] xl:max-w-[22rem]">{[c.job_title, c.company_name, [c.city, c.province].filter(Boolean).join(", ")].filter(Boolean).join(" · ")}<span className="lg:hidden">{ago !== null ? ` · ${lang === "it" ? `hace ${ago} d` : `${ago}d ago`}` : ""}</span></p>
                    </td>
                    <td className="inline-block pr-1 pt-1 md:table-cell md:px-3 md:py-2.5">{c.channel && <Badge>{label(CHANNELS, c.channel, lang)}</Badge>}</td>
                    <td className="inline-block pr-1 md:table-cell md:px-3 md:py-2.5">
                      <span className="flex flex-wrap gap-1">
                        <Badge tone={STATUS_TONE[c.status]}>{label(CONTACT_STATUSES, c.status, lang)}</Badge>
                        {c.relationship && <Badge tone={REL_TONE[c.relationship]}>{label(RELATIONSHIPS, c.relationship, lang)}</Badge>}
                      </span>
                    </td>
                    <td className="hidden pr-1 md:px-3 md:py-2.5 xl:table-cell">{c.email ? <Badge tone={EMAIL_TONE[c.email_status]} title={[c.email, c.email_reason && c.email_status !== "valid" ? EMAIL_REASON_TEXT[c.email_reason]?.[lang] : ""].filter(Boolean).join(" · ")}>{emailBadgeText(c.email_status, c.email_reason, lang, label(EMAIL_STATUSES, c.email_status, lang))}</Badge> : <span className="text-xs text-stone-400">—</span>}</td>
                    <td className="block pt-1 text-xs md:table-cell md:px-3 md:py-2.5">
                      {c.next_step_at ? (
                        <span className={c.next_step_at < today ? "font-medium text-red-700" : ""}>{fmtDate(c.next_step_at, lang)}{c.next_step ? ` · ${c.next_step}` : ""}</span>
                      ) : <span className="text-stone-400">{t.noneSet}</span>}
                    </td>
                    <td className="tabular hidden text-xs text-muted md:px-3 md:py-2.5 lg:table-cell">{ago === null ? "—" : lang === "it" ? `hace ${ago} d` : `${ago}d ago`}</td>
                    <td className="block pt-1 text-xs md:table-cell md:px-3 md:py-2.5"><span className="text-muted md:hidden">{lang === "it" ? "Asignado a: " : "Assigned to: "}</span><AssignPicker kind="contact" id={c.id} current={rep} manual={!!manualRep(c) && rep === manualRep(c)} reps={repOptions} canAssign={canAssign} consumer={c.audience === "consumer"} /></td>
                    <td className="hidden text-xs text-muted md:px-3 md:py-2.5 xl:table-cell">{ownerLabel(c, names)}</td>
                    <td className="hidden md:table-cell md:px-3 md:py-2.5">{me.role !== "viewer" && <LogCall contactId={c.id} compact />}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      </SelectionProvider>
      {(count ?? 0) > PAGE && (
        <div className="flex justify-center gap-2 text-sm">
          {page > 1 && <Link href={pageLink(page - 1)} className="rounded-lg border border-line bg-white px-3 py-1.5">←</Link>}
          <span className="px-3 py-1.5 text-muted">{page} / {Math.ceil((count ?? 0) / PAGE)}</span>
          {page * PAGE < (count ?? 0) && <Link href={pageLink(page + 1)} className="rounded-lg border border-line bg-white px-3 py-1.5">→</Link>}
        </div>
      )}
    </div>
  );
}
