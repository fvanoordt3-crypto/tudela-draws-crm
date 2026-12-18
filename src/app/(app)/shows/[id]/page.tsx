import { FairSales } from "./fair-sales";
import Link from "@/components/link";
import { notFound } from "next/navigation";
import { AlertTriangle, BookOpen, Camera, Check, Download, QrCode } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { canWrite, getT, isManager, requireProfile, loadTeamTerritory } from "@/lib/session";
import { fmtDate, localDate } from "@/lib/dates";
import { CHANNELS, CONTACT_STATUSES, label } from "@/lib/picklists";
import { regionOf, REGIONS } from "@/lib/provinces";
import { showTotal, usd, type ShowRow } from "@/lib/shows";
import { formatPhone } from "@/lib/normalize";
import { Badge, Button, Card, Empty, STATUS_TONE } from "@/components/ui";
import { ShowForm } from "../show-form";
import { RemoveShow } from "./remove-show";
import { AssignOwner } from "./assign";
import { Attendees } from "./attendees";
import { ReviewButtons } from "./review-buttons";
import { BookPhoto } from "./book-photo";
import { EventPeople } from "./event-people";
import type { EventRole } from "@/app/actions/event-contacts";
import { soles } from "@/lib/services";

import { editionLabel, editionNumber, groupSeries, ordinalYear, seriesKey } from "@/lib/show-series";
import { loadEditionStats, seriesLines } from "@/lib/show-stats";
import { YearOverYear } from "../year-over-year";
import { DownloadReport } from "@/components/download-report";
import type { Report, ReportColumn } from "@/lib/report";

export const dynamic = "force-dynamic";

interface Lead {
  id: string;
  company_id: string | null;
  full_name: string;
  company_name: string | null;
  job_title: string | null;
  email: string | null;
  phone: string | null;
  mobile: string | null;
  city: string | null;
  province: string | null;
  channel: string | null;
  status: string;
  owner_id: string;
  next_step_at: string | null;
  last_contacted_at: string | null;
  tags: string[] | null;
  custom: { show_review?: { decision: string; to?: string }; card?: { photos?: string[] }; badge?: { url?: string } } | null;
}

type Review = "todo" | "follow_up" | "not_interested" | "handed" | "all";

export default async function ShowPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ who?: string; q?: string; review?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const who = (["mine", "team", "company", "new"].includes(sp.who ?? "") ? sp.who : "all") as "all" | "mine" | "team" | "company" | "new";
  const me = await requireProfile();
  const { lang } = await getT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const supabase = await createClient();
  const [{ data: show }, { data: leads }, { data: people }, pagesRes, terr, { data: allShows }] = await Promise.all([
    supabase.from("trade_shows").select("*").eq("id", id).maybeSingle(),
    supabase.from("contacts").select("id, company_id, full_name, company_name, job_title, email, phone, mobile, city, province, channel, status, owner_id, next_step_at, last_contacted_at, tags, custom").eq("trade_show_id", id).is("deleted_at", null).order("province").order("last_name"),
    supabase.from("profiles").select("id, full_name").eq("active", true).order("full_name"),
    supabase.from("show_pages").select("id, path, taken_at, done_at, leads_added").eq("show_id", id).order("taken_at"),
    loadTeamTerritory(),
    supabase.from("trade_shows").select("*").is("deleted_at", null).order("starts_on").limit(1000),
  ]);
  if (!show) notFound();
  const s = show as ShowRow;
  // The other years of this same show, oldest first, with what each year brought in.
  const everyShow = [...((allShows ?? []) as ShowRow[]).filter((x) => x.id !== s.id), s];
  const series = groupSeries(everyShow);
  const mine = series.find((g) => g.key === (seriesKey(s) || s.id)) ?? { key: s.id, name: s.name, editions: [s], years: [] };
  const yearStats = await loadEditionStats(supabase, mine.editions);
  const lines = seriesLines(mine, everyShow, yearStats);
  const no = editionNumber(s, everyShow) ?? 1;
  const rows = (leads ?? []) as Lead[];
  const names = new Map((people ?? []).map((p) => [p.id, p.full_name]));
  const total = showTotal(s);
  // Before the show, "cost per lead" is just the budget over test entries (demo 17 Dec: $15,000 for one
  // lead); it only means something once the show has happened.
  const showEnd = s.ends_on && s.ends_on >= s.starts_on ? s.ends_on : s.starts_on;
  const upcoming = localDate() < s.starts_on;
  // A show is also for seeing clients we already have (Franco + Joseph, 17 Dec): count client accounts
  // met there, from people captured at the show and from meetings/visits the team logged on show days.
  const { data: seenActs } = s.attendees.length
    ? await supabase.from("activities").select("company_id").in("owner_id", s.attendees).in("type", ["meeting", "visit", "trade_show"])
        .gte("occurred_at", `${s.starts_on}T00:00:00-04:00`).lte("occurred_at", `${showEnd}T23:59:59-08:00`).not("company_id", "is", null).limit(2000)
    : { data: [] as { company_id: string | null }[] };
  const seenIds = [...new Set([...(seenActs ?? []).map((a) => a.company_id), ...((leads ?? []) as Lead[]).map((l) => l.company_id)].filter((x): x is string => !!x))];
  const { data: seenClients } = seenIds.length
    ? await supabase.from("companies").select("id").in("id", seenIds.slice(0, 500)).eq("account_type", "customer").is("deleted_at", null)
    : { data: [] as { id: string }[] };
  const clientsSeen = (seenClients ?? []).length;

  // Tudela: who organizes / takes part, and what was sold at the event (sales linked to it, or sold at a fair on those days).
  const [{ data: linked }, { data: fairSales }] = await Promise.all([
    supabase.from("event_contacts").select("role, contacts(id, full_name)").eq("trade_show_id", id),
    supabase.from("purchases").select("id, purchased_on, items, total, cost, contact_id, company_id, contacts(full_name), companies(name)").eq("status", "done").or(`trade_show_id.eq.${id},and(channel.eq.popup,purchased_on.gte.${s.starts_on},purchased_on.lte.${showEnd})`).limit(2000),
  ]);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const eventPeople = ((linked ?? []) as any[]).filter((l) => l.contacts).map((l) => ({ id: l.contacts.id as string, name: l.contacts.full_name as string, role: l.role as EventRole }));
  const fairRevenue = (fairSales ?? []).reduce((a, x) => a + Number(x.total ?? 0), 0);
  const fairProfit = fairRevenue - (fairSales ?? []).reduce((a, x) => a + Number(x.cost ?? 0), 0);

  // After the show, the page is the review folder: every lead with what was said at the booth,
  // and the team decides follow up, not interested, or hand to another rep.
  const decisionOf = (l: Lead) => l.custom?.show_review?.decision ?? "";
  const review = (["todo", "follow_up", "not_interested", "handed", "all"].includes(sp.review ?? "") ? sp.review : rows.length && rows.every((l) => decisionOf(l)) ? "all" : "todo") as Review;
  const reviewCounts = {
    todo: rows.filter((l) => !decisionOf(l)).length,
    follow_up: rows.filter((l) => decisionOf(l) === "follow_up").length,
    not_interested: rows.filter((l) => decisionOf(l) === "not_interested").length,
    handed: rows.filter((l) => decisionOf(l) === "handed").length,
    all: rows.length,
  };
  const inTab = rows.filter((l) => review === "all" || (review === "todo" ? !decisionOf(l) : decisionOf(l) === review));
  const ids = rows.map((l) => l.id);
  const { data: noteRows } = ids.length
    ? await supabase.from("activities").select("contact_id, body, occurred_at, owner_id").in("contact_id", ids.slice(0, 800)).in("type", ["trade_show", "note"]).not("body", "is", null).order("occurred_at", { ascending: true }).limit(2000)
    : { data: [] as { contact_id: string; body: string; occurred_at: string; owner_id: string }[] };
  const notesBy = new Map<string, string[]>();
  for (const n of noteRows ?? []) if (n.body && !/^Show review:/.test(n.body)) (notesBy.get(n.contact_id) ?? notesBy.set(n.contact_id, []).get(n.contact_id)!).push(n.body);
  const reps = [...terr.repIds].map((rid) => ({ id: rid, name: terr.names.get(rid) ?? "" })).sort((a, b) => a.name.localeCompare(b.name));
  const pages = pagesRes.error ? null : pagesRes.data ?? [];
  const pagesLeft = (pages ?? []).filter((p) => !p.done_at).length;
  const { data: pageThumbs } = pages?.length ? await supabase.storage.from("contact-files").createSignedUrls(pages.map((p) => p.path), 60 * 60 * 6) : { data: [] };
  const reviewHref = (r: Review) => `/shows/${id}?review=${r}#review`;

  // Leads sorted by area, as Michele asked: one group per territory, states inside.
  const groups = [...REGIONS, L("No state", "Sin departamento")].map((r) => ({
    region: r,
    items: inTab.filter((l) => (regionOf(l.province) ?? L("No state", "Sin departamento")) === r),
  })).filter((g) => g.items.length);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href="/shows" className="text-xs text-muted hover:text-ink">← {L("Trade shows", "Ferias")}</Link>
          <h1 className="text-2xl font-semibold tracking-tight">{editionLabel(s)} <Badge tone="blue">{ordinalYear(no, lang)}</Badge></h1>
          <p className="text-sm text-muted">
            {fmtDate(s.starts_on, lang)}{s.ends_on && s.ends_on !== s.starts_on ? `–${fmtDate(s.ends_on, lang)}` : ""} · {[s.city, s.state].filter(Boolean).join(", ")}
            {s.attendees.length > 0 && ` · ${s.attendees.map((a) => names.get(a)).filter(Boolean).join(", ")}`}
          </p>
        </div>
        <div className="flex gap-2">
          <a href={`/api/export/contacts?show=${s.id}&sort=name`}><Button variant="secondary"><Download size={15} /> Excel</Button></a>
          {canWrite(me) && <Link href={`/shows/${s.id}/capture`}><Button>{L("Add leads", "Agregar lead")}</Button></Link>}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {[
          [usd(total), upcoming ? L("Budget", "Presupuesto") : L("Total cost", "Costo total")],
          [String(rows.length), upcoming ? L("Leads so far", "Leads hasta ahora") : L("Leads captured", "Leads registrados")],
          [upcoming ? L("After the show", "Después de la feria") : rows.length ? usd(total / rows.length) : "–", L("Cost per lead", "Costo por lead")],
          [String(clientsSeen), L("Clients seen", "Clientes vistos")],
          [`${rows.length - reviewCounts.todo}/${rows.length}`, L("Reviewed", "Decididos")],
        ].map(([v, k]) => (
          <div key={k} className="rounded-2xl border border-line bg-white p-4"><p className="tabular text-xl font-semibold">{v}</p><p className="text-xs text-muted">{k}</p></div>
        ))}
      </div>
      {!upcoming && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div className="rounded-2xl border border-line bg-white p-4"><p className="tabular text-xl font-semibold">{soles(fairRevenue)}</p><p className="text-xs text-muted">{L(`Sales at the event (${(fairSales ?? []).length})`, `Ventas en el evento (${(fairSales ?? []).length})`)}</p></div>
          <div className="rounded-2xl border border-line bg-white p-4"><p className="tabular text-xl font-semibold">{soles(fairProfit - total)}</p><p className="text-xs text-muted">{L("Profit after the event's cost", "Utilidad menos el costo del evento")}</p></div>
          <div className="rounded-2xl border border-line bg-white p-4"><p className="tabular text-xl font-semibold">{total > 0 && fairRevenue > 0 ? `${(fairRevenue / total).toFixed(1)}×` : "–"}</p><p className="text-xs text-muted">{L("Sales per sol spent", "Ventas por cada sol invertido")}</p></div>
        </div>
      )}
      <EventPeople showId={s.id} people={eventPeople} canEdit={canWrite(me)} />
      <FairSales showId={s.id} canEdit={canWrite(me)} sales={((fairSales ?? []) as any[]).map((x) => ({ // eslint-disable-line @typescript-eslint/no-explicit-any
        id: x.id, purchased_on: x.purchased_on, items: x.items, total: x.total == null ? null : Number(x.total), contact_id: x.contact_id, company_id: x.company_id,
        buyer: (Array.isArray(x.contacts) ? x.contacts[0] : x.contacts)?.full_name ?? (Array.isArray(x.companies) ? x.companies[0] : x.companies)?.name ?? null,
      }))} />
      <p className="text-xs text-muted">{L(
        "A show is more than new leads: Clients seen counts client accounts met there (people captured at the show, plus meetings and visits the team logged with clients on show days).",
        "Una feria no son solo leads nuevos: Clientes vistos cuenta las cuentas de clientes que viste ahí (personas registradas en la feria, más reuniones y visitas registradas con clientes en los días de la feria).")}</p>
      <p className="text-xs text-muted">
        {[
          `${L("Booth", "Stand")} ${usd(Number(s.booth_cost))}`,
          Number(s.travel_cost) ? `${L("Travel", "Viaje")} ${usd(Number(s.travel_cost))}` : "",
          Number(s.hotel_cost) ? `${L("Hotel", "Hotel")} ${usd(Number(s.hotel_cost))}${s.hotel_nights ? ` (${s.hotel_nights} ${L("nights", "noches")})` : ""}` : "",
          Number(s.other_cost) ? `${L("Other", "Otro")} ${usd(Number(s.other_cost))}` : "",
        ].filter(Boolean).join(" · ")}
        {rows.length > 0 && (
          <>
            {" — "}{L("From this show", "De esta feria")}:{" "}
            {CONTACT_STATUSES.map((st) => [st, rows.filter((l) => l.status === st.value).length] as const).filter(([, k]) => k > 0).map(([st, k]) => `${k} ${label(CONTACT_STATUSES, st.value, lang).toLowerCase()}`).join(" · ")}
          </>
        )}
      </p>

      {(() => {
        const C = (l: string, kind?: ReportColumn["kind"]): ReportColumn => ({ label: l, kind });
        const report: Report = {
          title: `${mine.name}: ${L("year over year", "año por año")}`, file: `show-by-year-${mine.key.replace(/\s+/g, "-")}`, filters: [],
          sheets: [{
            name: L("Year over year", "Año por año"),
            columns: [C(L("Year", "Año"), "num"), C(L("Year we went", "Año de participación")), C(L("Show", "Feria")), C(L("Cost", "Costo"), "money"), C(L("Leads", "Lead"), "num"), C(L("Cost per lead", "Costo por lead"), "money"), C(L("Interested", "Interesados"), "num"), C(L("Clients", "Clientes"), "num"), C(L("Not interested", "No interesados"), "num"), C(L("Open deals", "Negocios abiertos"), "num"), C(L("Open deals $", "Negocios abiertos S/"), "money"), C(L("Deals won", "Negocios ganados"), "num"), C(L("Won $", "Ganado S/"), "money")],
            charts: [{ type: "column", label: 0, values: [3], keepOrder: true, title: L("Cost per year", "Costo por año") }, { type: "column", label: 0, values: [4], keepOrder: true, title: L("Leads per year", "Leads por año") }],
            rows: lines.map((x) => [x.year, x.no ? ordinalYear(x.no, lang) : "", editionLabel(x.show), x.cost, x.stats.leads, x.stats.leads ? Math.round(x.cost / x.stats.leads) : null, x.stats.interested, x.stats.clients, x.stats.notInterested, x.stats.dealsOpen, x.stats.openValue, x.stats.dealsWon, x.stats.wonValue]),
          }],
        };
        return (
          <div className="space-y-1">
            <YearOverYear currentId={s.id} lang={lang === "it" ? "it" : "en"} title={L(`${mine.name}, year by year (${lines.length} ${lines.length === 1 ? "year" : "years"} in the CRM)`, `${mine.name}, año por año (${lines.length} ${lines.length === 1 ? "año" : "años"} en el CRM)`)}
              series={[{ name: mine.name, lines: lines.map((x) => ({ id: x.show.id, year: x.year, no: x.no, cost: x.cost, ...x.stats })) }]} />
            <div className="flex justify-end"><DownloadReport lang={lang} report={report} /></div>
          </div>
        );
      })()}

      {canWrite(me) && <div className="sm:hidden"><BookPhoto showId={s.id} lang={lang === "it" ? "it" : "en"} /></div>}

      {pages && pages.length > 0 && (
        <div id="book">
          <Card title={<span className="flex items-center gap-2"><BookOpen size={16} /> {L("Show book pages", "Páginas del cuaderno")} <Badge tone={pagesLeft ? "amber" : "green"}>{pagesLeft ? L(`${pagesLeft} to type up`, `${pagesLeft} por transcribir`) : L("all typed up", "todas transcritas")}</Badge></span>}>
            <ul className="grid grid-cols-3 gap-2 sm:grid-cols-6">
              {pages.map((p, i) => (
                <li key={p.id}>
                  <Link href={`/shows/${s.id}/pages/${p.id}`} className="group block">
                    <div className="relative aspect-[3/4] overflow-hidden rounded-lg border border-line bg-stone-100">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {pageThumbs?.[i]?.signedUrl && <img src={pageThumbs[i].signedUrl} alt="" className="h-full w-full object-cover transition group-hover:opacity-90" />}
                      {p.done_at && <span className="absolute right-1 top-1 rounded-full bg-emerald-600 p-0.5 text-white"><Check size={12} /></span>}
                    </div>
                    <p className="mt-0.5 text-[11px] text-muted">{L("Page", "Pág.")} {i + 1}{p.leads_added ? ` · ${p.leads_added} lead` : ""}</p>
                  </Link>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-muted">{L("Tap a page to type its leads with the photo next to the form.", "Toca una página para transcribir los leads con la foto junto al formulario.")}</p>
          </Card>
        </div>
      )}

      <div id="review">
      <Card title={L("After the show: review the leads", "Después de la feria: decide los leads")}>
        {rows.length > 0 && (
          <div className="mb-3 space-y-2">
            <div className="flex flex-wrap gap-1.5">
              {([["todo", L("To review", "Por decidir")], ["follow_up", L("Follow up", "Volver a contactar")], ["handed", L("Handed over", "Pasados")], ["not_interested", L("Not interested", "No interesados")], ["all", L("All", "Todos")]] as [Review, string][]).map(([r, name]) => (
                <Link key={r} href={reviewHref(r)} className={`rounded-full border px-3 py-1 text-xs font-medium ${review === r ? "border-brand-600 bg-brand-600 text-white" : "border-line bg-white"}`}>{name} <span className="tabular opacity-70">{reviewCounts[r]}</span></Link>
              ))}
            </div>
            <p className="text-xs text-muted">{L("Read each lead's booth notes, then decide. Follow up puts a call in My day in a week; Hand to an Account Executive moves it to their My day.", "Lee las notas de cada lead y decide. Volver a contactar pone una llamada en Mi día en una semana; Pasar a un colega la mueve a su día.")}</p>
          </div>
        )}
        {groups.length === 0 ? <Empty>{rows.length ? L("Nothing here.", "Nada aquí.") : L("No leads yet. During the show, tap “Add leads” on your phone: scan the business card or the badge QR code.", "Aún ningún lead. Durante la feria, toca “Agregar lead” desde el celular: escanea la tarjeta o el código QR del gafete.")}</Empty> : (
          <div className="space-y-5">
            {groups.map((g) => (
              <section key={g.region}>
                <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted">{g.region} · {g.items.length}</h3>
                <ul className="divide-y divide-line">
                  {g.items.map((l) => (
                    <li key={l.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
                      <div className="min-w-0 flex-1 basis-full sm:basis-auto">
                        <Link href={`/contacts/${l.id}`} className="block">
                          <p className="flex items-center gap-1.5 truncate text-sm font-medium">
                            {l.full_name}{l.company_name && <span className="truncate font-normal text-muted"> · {l.company_name}</span>}
                            {(l.tags ?? []).includes("check-card") && <span title={L("Some details were not read clearly: check them", "Algunos datos no eran claros: por revisar")}><AlertTriangle size={13} className="text-amber-600" /></span>}
                            {(l.custom?.card?.photos?.length ?? 0) > 0 && <span title={L("Card photo kept", "Foto de la tarjeta guardada")}><Camera size={13} className="text-stone-400" /></span>}
                            {l.custom?.badge?.url && <span title={L("Badge link kept", "Enlace del gafete guardado")}><QrCode size={13} className="text-stone-400" /></span>}
                          </p>
                          <p className="truncate text-xs text-muted">{[l.job_title, [l.city, l.province].filter(Boolean).join(", "), l.email, formatPhone(l.mobile ?? l.phone)].filter(Boolean).join(" · ")}</p>
                        </Link>
                        {(notesBy.get(l.id) ?? []).length > 0 && <p className="mt-1 line-clamp-3 whitespace-pre-line rounded-lg bg-stone-50 px-2 py-1 text-xs text-stone-700">{notesBy.get(l.id)!.join("\n")}</p>}
                        <div className="mt-1.5"><ReviewButtons contactId={l.id} showId={s.id} current={l.custom?.show_review ?? null} reps={reps} lang={lang === "it" ? "it" : "en"} canDecide={canWrite(me) && (l.owner_id === me.id || isManager(me))} /></div>
                      </div>
                      {l.channel && <Badge>{label(CHANNELS, l.channel, lang)}</Badge>}
                      <Badge tone={STATUS_TONE[l.status]}>{label(CONTACT_STATUSES, l.status, lang)}</Badge>
                      <span className="tabular w-20 text-right text-xs text-muted">{l.next_step_at ? fmtDate(l.next_step_at, lang) : "–"}</span>
                      {isManager(me) ? (
                        <AssignOwner contactId={l.id} showId={s.id} ownerId={l.owner_id} people={people ?? []} />
                      ) : (
                        <span className="w-28 truncate text-right text-xs text-muted">{names.get(l.owner_id)}</span>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </Card>
      </div>

      <Attendees showId={s.id} meId={me.id} lang={lang} who={who} q={sp.q ?? ""} canEdit={canWrite(me)} />

      {canWrite(me) && (me.id === s.owner_id || s.attendees.includes(me.id) || isManager(me)) && (
        <details className="rounded-2xl border border-line bg-white p-4">
          <summary className="cursor-pointer text-sm font-semibold">{L("Edit show and budget", "Editar feria y presupuesto")}</summary>
          <div className="mt-4"><ShowForm people={people ?? []} show={s} seriesNames={[...new Set(series.map((g) => g.name))].sort((a, b) => a.localeCompare(b))} /></div>
          <RemoveShow id={s.id} lang={lang} />
        </details>
      )}
    </div>
  );
}
