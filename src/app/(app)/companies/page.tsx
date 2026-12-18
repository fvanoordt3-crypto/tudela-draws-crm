import { RoutePlanner } from "@/components/route-planner";
import { rhythmDays } from "@/lib/keep-in-touch";
import Link from "@/components/link";
import { Download } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { getT, isManager, requireProfile } from "@/lib/session";
import { manualRep, sellsTerritory } from "@/lib/assignment";
import { AssignPicker, PageCheck, RowCheck, SelectionBar, SelectionProvider } from "@/components/assign";
import { CHANNELS, label } from "@/lib/picklists";
import { usd } from "@/lib/shows";
import { Badge, Empty } from "@/components/ui";
import { ClearFilters, hasFilters } from "@/components/clear-filters";
import { menuSummary, pitchFor } from "@/lib/menu-leads";
import { loadCompanyList, type CompanyListParams } from "@/lib/company-list";

export const dynamic = "force-dynamic";

// Rows drawn per page. Drawing all ~650 accounts at once cost ~200 ms of server time and a 3 MB page
// (Cloudflare free plan allows ~10 ms: Error 1102). Counts, totals and "select all" still cover the whole list.
const PAGE = 50;

const TYPES = [
  { value: "customer", en: "Clients", it: "Clientes", one: { en: "Client", it: "Cliente" }, tone: "green" as const },
  { value: "prospect", en: "Prospects", it: "Prospecto", one: { en: "Prospect", it: "Prospecto" }, tone: "blue" as const },
  { value: "partner", en: "Partners", it: "Aliado", one: { en: "Partner", it: "Aliado" }, tone: "amber" as const },
  { value: "former_customer", en: "Former clients", it: "Ex clientes", one: { en: "Former client", it: "Ex cliente" }, tone: "neutral" as const },
  { value: "supplier", en: "Suppliers", it: "Proveedores", one: { en: "Supplier", it: "Proveedor" }, tone: "neutral" as const },
];

export default async function CompaniesPage({ searchParams }: { searchParams: Promise<CompanyListParams & { page?: string }> }) {
  const me = await requireProfile();
  const { t, lang } = await getT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const { page: pageParam, ...sp } = await searchParams;
  const supabase = await createClient();
  const { rows, count, mine, assigned, seatName, filtered, has, terr } = await loadCompanyList(supabase, me, sp);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const page = Math.min(pages, Math.max(1, Math.floor(Number(pageParam) || 1)));
  const shown = rows.slice((page - 1) * PAGE, page * PAGE);
  const reps = [...terr.repIds].map((id) => ({ id, name: terr.names.get(id) ?? "" })).sort((a, b) => a.name.localeCompare(b.name));
  const everyone = !assigned && sp.owner !== "me";
  const num = (v: unknown) => (typeof v === "number" ? v : 0);
  const summary = filtered && rows.length ? menuSummary(rows) : null;
  const totals = TYPES.map((tp) => ({ ...tp, n: rows.filter((r) => r.account_type === tp.value).length }));
  // A rep's normal view is their own territory, so that alone does not count as filtered.
  const filtersOn = hasFilters(sp as Record<string, string | undefined>) && !(sellsTerritory(me) && Object.entries(sp).every(([k, v]) => !v || k === "page" || (k === "assigned" && v === "me")));
  const link = (patch: Record<string, string | undefined>) => {
    const n = new URLSearchParams(Object.entries({ ...sp, ...patch }).filter(([, v]) => v) as [string, string][]);
    return `/companies?${n}`;
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t.companies}</h1>
          <p className="tabular text-sm text-muted">{count ?? rows.length} {t.results} · {L("each company is one account: its people, orders, deals and files in one place", "cada empresa es una cuenta: personas, pedidos, negocios y archivos en un solo lugar")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/deals" className="inline-flex items-center rounded-lg border border-line bg-white px-3 py-2 text-sm font-medium hover:bg-stone-50">{L("B2B deals", "Negocios B2B")}</Link>
          <Link href="/services" className="inline-flex items-center rounded-lg border border-line bg-white px-3 py-2 text-sm font-medium hover:bg-stone-50">{L("Murals & services", "Murales y servicios")}</Link>
          <Link href="/collabs" className="inline-flex items-center rounded-lg border border-line bg-white px-3 py-2 text-sm font-medium hover:bg-stone-50">{L("Collaborations", "Colaboraciones")}</Link>
          <a href={`/api/export/companies?${new URLSearchParams(Object.entries(sp).filter(([, v]) => v) as [string, string][])}`} className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-3 py-2 text-sm font-medium hover:bg-stone-50"><Download size={15} /> Excel</a>
          <RoutePlanner ids={rows.slice(0, 60).map((r) => r.id)} kind="company" />
        </div>
      </div>
      <div className="flex flex-wrap gap-1.5 text-sm">
        {([
          ...(sellsTerritory(me) ? [{ on: mine, href: link({ assigned: "me", owner: undefined }), text: L("My territory", "Mi zona"), tip: L("Companies in your states: these are the ones on your My day", "Clientes en tus departamentos: son los de tu Mi día") }] : []),
          { on: sp.owner === "me" && !assigned, href: link({ owner: "me", assigned: undefined }), text: L("Added by me", "Agregados por mí"), tip: L("Companies you put in the CRM", "Clientes que agregaste tú") },
          { on: assigned === "none", href: link({ assigned: "none", owner: undefined }), text: L("Unassigned", "Sin asignar"), tip: L("In a state no Account Executive covers, and not added by an Account Executive", "En un departamento sin vendedor y no agregados por un vendedor") },
          { on: everyone, href: link({ owner: "all", assigned: undefined }), text: L("All states", "Todos los departamentos"), tip: L("Every company, any state: you can open and log on any of them", "Todos los clientes, todos los departamentos: puedes abrirlos y registrar actividad en todos") },
        ]).map((x) => (
          <Link key={x.text} href={x.href} title={x.tip} className={`rounded-full border px-3 py-1 ${x.on ? "border-brand-600 bg-brand-600 text-white" : "border-line bg-white text-stone-600"}`}>{x.text}</Link>
        ))}
        <span className="mx-1 w-px self-stretch bg-line" />
        <Link href={link({ type: undefined })} className={`rounded-full border px-3 py-1 ${!sp.type ? "border-brand-600 bg-brand-50 text-brand-700" : "border-line bg-white text-stone-600"}`}>{L("All", "Todas")}</Link>
        {totals.map((tp) => (
          <Link key={tp.value} href={link({ type: tp.value })} className={`rounded-full border px-3 py-1 ${sp.type === tp.value ? "border-brand-600 bg-brand-50 text-brand-700" : "border-line bg-white text-stone-600"}`}>{tp[lang]}{!sp.type ? <span className="tabular text-muted"> {tp.n}</span> : null}</Link>
        ))}
      </div>
      <form className="flex flex-wrap gap-2">
        {sp.type && <input type="hidden" name="type" value={sp.type} />}
        {sp.owner && <input type="hidden" name="owner" value={sp.owner} />}
        {me.role !== "rep" ? (
          <select name="assigned" defaultValue={sp.assigned ?? ""} className="rounded-xl border border-line bg-white px-3 py-2 text-sm">
            <option value="">{L("Assigned to: anyone", "Asignado a: todos")}</option>
            {reps.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            <option value="none">{L("Unassigned", "Sin asignar")}</option>
          </select>
        ) : sp.assigned ? <input type="hidden" name="assigned" value={sp.assigned} /> : null}
        <input name="q" defaultValue={sp.q} placeholder={L("Company, customer code or town", "Empresa, código de cliente o ciudad")} className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm sm:max-w-xs" />
        <select name="channel" defaultValue={sp.channel ?? ""} className="rounded-xl border border-line bg-white px-3 py-2 text-sm">
          <option value="">{t.channel}</option>
          {CHANNELS.map((c) => <option key={c.value} value={c.value}>{c[lang]}</option>)}
        </select>
        <select name="sort" defaultValue={sp.sort ?? ""} className="rounded-xl border border-line bg-white px-3 py-2 text-sm">
          <option value="">{L("Sort: A to Z", "Ordenar: A-Z")}</option>
          <option value="quiet">{L("Sort: longest without contact", "Ordenar: más descuidadas")}</option>
          <option value="pipeline">{L("Sort: biggest open deals", "Ordenar: negocios más grandes")}</option>
          <option value="people">{L("Sort: most people known", "Ordenar: más personas")}</option>
          <option value="focus">{L("Sort: focus list (A first)", "Ordenar: lista foco (A primero)")}</option>
          <option value="locations">{L("Sort: most locations", "Ordenar: más locales")}</option>
          <option value="price">{L("Sort: highest dish price", "Ordenar: ticket más alto")}</option>
        </select>
        <select name="tier" defaultValue={sp.tier ?? ""} className="rounded-xl border border-line bg-white px-3 py-2 text-sm">
          <option value="">{L("Focus: all", "Foco: todos")}</option>
          <option value="a">{L("Focus A: go first", "Foco A: primero")}</option>
          <option value="b">{L("Focus B: next", "Foco B: después")}</option>
          <option value="c">{L("Focus C: when nearby", "Foco C: si pasas cerca")}</option>
        </select>
        <input name="has" defaultValue={sp.has} placeholder={L("On menu: carbonara, burrata", "Ofrecen: polos, toallas")} className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm sm:w-48" />
        <input name="not" defaultValue={sp.not} placeholder={L("Not on menu: guanciale", "No ofrecen: gorras")} className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm sm:w-44" />
        <input name="minloc" defaultValue={sp.minloc} inputMode="numeric" placeholder={L("Min. locations", "Mín. locales")} className="w-28 rounded-xl border border-line bg-white px-3 py-2 text-sm" />
        <input name="minprice" defaultValue={sp.minprice} inputMode="numeric" placeholder={L("Min. ticket S/", "Mín. ticket S/")} className="w-28 rounded-xl border border-line bg-white px-3 py-2 text-sm" />
        <button className="rounded-xl border border-line bg-white px-3 py-2 text-sm">{t.filters}</button>
        {filtersOn && <span className="self-center"><ClearFilters lang={lang} href="/companies" /></span>}
      </form>
      {mine && sp.q && (
        <Link href={link({ owner: "all", assigned: undefined })} className="inline-block text-xs text-brand-700">{L("Looking for a company outside your territory? Search all states →", "¿Buscas un cliente fuera de tu zona? Busca en todos los departamentos →")}</Link>
      )}
      {summary && (
        <div className="rounded-2xl border border-line bg-white px-4 py-3 text-sm">
          <p className="tabular">
            <b className="font-semibold">{summary.n}</b> {L("companies", "empresas")}
            {summary.avgPrice != null && <> · {L("typical dish", "ticket promedio")} <b className="font-semibold">${summary.avgPrice}</b></>}
            {summary.chains > 0 && <> · <b className="font-semibold">{summary.chains}</b> {L("chains (5+ locations)", "cadenas (5+ locales)")}</>}
            {summary.states.length > 0 && <> · {summary.states.map((x) => `${x.k} ${x.v}`).join(", ")}</>}
          </p>
          {summary.words.length > 0 && (
            <p className="mt-1 flex flex-wrap items-center gap-1 text-xs text-muted">
              {L("Also on these menus:", "También en estos menús:")}
              {summary.words.filter((w) => !has.includes(w.k)).map((w) => (
                <Link key={w.k} href={link({ has: [...has, w.k].join(", ") })} className="rounded-full bg-stone-100 px-2 py-0.5 text-stone-700 hover:bg-brand-50">{w.k} {w.v}</Link>
              ))}
            </p>
          )}
        </div>
      )}
      <SelectionProvider>
      {me.role !== "viewer" && <SelectionBar kind="company" total={rows.length} pageIds={shown.map((r) => r.id)} reps={reps} canAssign canAssignAll={isManager(me)} canEmail={false} companyFilter={sp} />}
      {rows.length === 0 ? <Empty>{mine && !sp.q && !sp.type && !sp.channel ? L("No companies in your territory yet. Tap \"All states\" to see them all.", "Ningún cliente en tu zona. Toca \"Todos los departamentos\" para verlos todos.") : t.noResults}</Empty> : (
        <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-white">
          <li className="hidden items-center gap-3 bg-stone-50/60 px-4 py-2 text-xs text-muted md:flex">
            {me.role !== "viewer" && <PageCheck ids={shown.map((r) => r.id)} />}
            <span className="flex-1">{t.company}</span>
            <span className="w-20 text-right">{L("People", "Personas")}</span>
            <span className="w-28 text-right">{L("Open deals", "Negocios")}</span>
            <span className="w-28 text-right">{L("Last contact", "Último contacto")}</span>
            <span className="w-32 text-right">{L("Assigned to", "Asignado a")}</span>
            <span className="hidden w-28 text-right lg:block">{L("Added by", "Agregado por")}</span>
          </li>
          {shown.map((c) => {
            const tp = TYPES.find((x) => x.value === c.account_type);
            const quiet = c.account_type === "customer" && (c.ago === null || c.ago > 30);
            return (
              <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 hover:bg-stone-50/60 md:flex-nowrap">
                {me.role !== "viewer" && <RowCheck id={c.id} label={c.name} />}
                <Link href={`/companies/${c.id}`} className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 md:flex-nowrap">
                  <div className="min-w-0 flex-1 basis-full md:basis-auto">
                    <p className="flex items-center gap-2 truncate font-medium">{c.name}{tp && <Badge tone={tp.tone}>{tp.one[lang]}</Badge>}{c.tier && <Badge tone={c.tier === "a" ? "green" : c.tier === "b" ? "amber" : c.tier === "d" ? "blue" : "neutral"} title={L(`Tier ${String(c.tier).toUpperCase()}: keep in touch every ${rhythmDays(c.tier)} days`, `Nivel ${String(c.tier).toUpperCase()}: contactar cada ${rhythmDays(c.tier)} días`)}>{String(c.tier).toUpperCase()}</Badge>}</p>
                    <p className="truncate text-xs text-muted">{[c.customer_code, c.city, c.province, c.channel ? label(CHANNELS, c.channel, lang) : null, num(c.custom?.locations) > 1 ? L(`${c.custom.locations} locations`, `${c.custom.locations} locales`) : null, c.custom?.dish_price ? `$${c.custom.dish_price}` : null].filter(Boolean).join(" · ")}</p>
                    {Array.isArray(c.custom?.menu) && c.custom.menu.length > 0 && (() => {
                      const pitch = pitchFor(c.custom.menu as string[])[0];
                      return <p className="truncate text-xs text-brand-700">{(c.custom.menu as string[]).slice(0, 6).join(" · ")}{pitch && <span className="text-emerald-700"> → {L("pitch", "proponer")} {pitch.product}</span>}</p>;
                    })()}
                  </div>
                  <span className="tabular text-xs text-muted md:w-20 md:text-right">{c.people} {L(c.people === 1 ? "person" : "people", "personas")}</span>
                  <span className="tabular text-xs md:w-28 md:text-right">{c.openDeals ? usd(c.openValue) : <span className="text-stone-400">—</span>}</span>
                  <span className={`tabular text-xs md:w-28 md:text-right ${quiet ? "font-medium text-amber-700" : "text-muted"}`}>{c.ago === null ? L("never", "nunca") : c.ago === 0 ? L("today", "hoy") : L(`${c.ago}d ago`, `hace ${c.ago} d`)}</span>
                </Link>
                <span className="text-xs md:w-32 md:text-right"><AssignPicker kind="company" id={c.id} current={c.assignedTo} manual={!!manualRep(c) && c.assignedTo === manualRep(c)} reps={reps} canAssign={me.role !== "viewer"} /></span>
                <span className="hidden w-28 truncate text-right text-xs text-muted lg:block">{c.custom?.seat_pending ? seatName.get(c.custom.sales_manager) ?? c.custom.sales_manager : c.profiles?.full_name}</span>
              </li>
            );
          })}
        </ul>
      )}
      </SelectionProvider>
      {pages > 1 && (
        <div className="flex justify-center gap-2 text-sm">
          {page > 1 && <Link href={link({ page: String(page - 1) })} className="rounded-lg border border-line bg-white px-3 py-1.5">←</Link>}
          <span className="tabular px-3 py-1.5 text-muted">{page} / {pages}</span>
          {page < pages && <Link href={link({ page: String(page + 1) })} className="rounded-lg border border-line bg-white px-3 py-1.5">→</Link>}
        </div>
      )}
    </div>
  );
}
