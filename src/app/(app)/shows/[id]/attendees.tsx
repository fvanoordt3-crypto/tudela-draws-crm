import Link from "@/components/link";
import { ClearFilters } from "@/components/clear-filters";
import { createClient } from "@/lib/supabase/server";
import { daysAgo } from "@/lib/dates";
import { Badge, Card, Empty } from "@/components/ui";
import { AttendeeImport } from "./attendee-import";
import { AddAttendee } from "./add-attendee";
import { AddAllAttendees } from "./add-all";
import type { Lang } from "@/lib/i18n";

interface Att {
  id: string; first_name: string | null; last_name: string | null; job_title: string | null; company_name: string | null; email: string | null; city: string | null; province: string | null;
  extra: Record<string, string>; contact_id: string | null; company_id: string | null; match_kind: "contact" | "possible" | "company" | "new";
}
interface Known { id: string; full_name: string; company_id: string | null; company_name: string | null; owner_id: string; status: string; last_contacted_at: string | null }

type Who = "all" | "mine" | "team" | "company" | "new";

/** Who is going to the show, matched to our own contacts, with the people to talk to first. */
export async function Attendees({ showId, meId, lang, who, q, canEdit }: { showId: string; meId: string; lang: Lang; who: Who; q: string; canEdit: boolean }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const supabase = await createClient();
  const { data, error } = await supabase.from("show_attendees").select("id, first_name, last_name, job_title, company_name, email, city, province, extra, contact_id, company_id, match_kind").eq("show_id", showId).order("company_name").limit(3000);
  if (error) {
    return <Card title={L("Who is going", "Quién asiste")}><p className="text-sm text-muted">{L("The attendee list needs a one-time database step before it can be used. Ask Claude to finish it.", "La lista de asistentes requiere un paso único en la base de datos. Pide al administrador que lo complete.")}</p></Card>;
  }
  const list = (data ?? []) as unknown as Att[];
  const contactIds = Array.from(new Set(list.map((a) => a.contact_id).filter(Boolean))) as string[];
  const companyIds = Array.from(new Set(list.map((a) => a.company_id).filter(Boolean))) as string[];
  const [byId, byCompany, people] = await Promise.all([
    contactIds.length ? supabase.from("contacts").select("id, full_name, company_id, company_name, owner_id, status, last_contacted_at").in("id", contactIds.slice(0, 1000)).is("deleted_at", null) : Promise.resolve({ data: [] }),
    companyIds.length ? supabase.from("contacts").select("id, full_name, company_id, company_name, owner_id, status, last_contacted_at").in("company_id", companyIds.slice(0, 500)).is("deleted_at", null).limit(3000) : Promise.resolve({ data: [] }),
    supabase.from("profiles").select("id, full_name"),
  ]);
  const known = new Map(((byId.data ?? []) as Known[]).map((c) => [c.id, c]));
  const atCompany = new Map<string, Known[]>();
  for (const c of (byCompany.data ?? []) as Known[]) if (c.company_id) (atCompany.get(c.company_id) ?? atCompany.set(c.company_id, []).get(c.company_id)!).push(c);
  const names = new Map((people.data ?? []).map((p) => [p.id, p.full_name]));
  const days = (c: Known) => daysAgo(c.last_contacted_at);
  // Oldest contact first: the people you have not talked to in a while come up on top.
  const staleKey = (c: Known | undefined) => (c ? (c.last_contacted_at ? new Date(c.last_contacted_at).getTime() : 0) : Infinity);

  const mine = (a: Att) => a.match_kind === "contact" && known.get(a.contact_id ?? "")?.owner_id === meId;
  const team = (a: Att) => a.match_kind === "contact" && !mine(a);
  const companyHit = (a: Att) => a.match_kind === "company" || a.match_kind === "possible";
  const rank = (a: Att) => (mine(a) ? 0 : team(a) ? 1 : a.match_kind === "possible" ? 2 : a.match_kind === "company" ? 3 : 4);
  const addable = list.filter((a) => a.match_kind === "new" && (a.first_name || a.last_name)).length;
  const counts = { all: list.length, mine: list.filter(mine).length, team: list.filter(team).length, company: list.filter(companyHit).length, new: list.filter((a) => a.match_kind === "new").length };
  const ql = q.trim().toLowerCase();
  const shown = list
    .filter((a) => (who === "all" ? true : who === "mine" ? mine(a) : who === "team" ? team(a) : who === "company" ? companyHit(a) : a.match_kind === "new"))
    .filter((a) => !ql || `${a.first_name} ${a.last_name} ${a.company_name} ${a.email} ${a.job_title}`.toLowerCase().includes(ql))
    .sort((a, b) => rank(a) - rank(b) || staleKey(known.get(a.contact_id ?? "")) - staleKey(known.get(b.contact_id ?? "")) || (a.company_name ?? "").localeCompare(b.company_name ?? ""));
  const page = shown.slice(0, 150);
  const tabs: [Who, string][] = [["all", L("Everyone", "Todos")], ["mine", L("My contacts", "Mis contactos")], ["team", L("Team's contacts", "Contactos del equipo")], ["company", L("Known companies", "Empresas conocidas")], ["new", L("New", "Nuevos")]];
  const href = (w: Who) => `/shows/${showId}?who=${w}${ql ? `&q=${encodeURIComponent(q)}` : ""}#going`;

  return (
    <div id="going">
      <Card title={<span className="flex items-center gap-2">{L("Who is going", "Quién asiste")} {list.length > 0 && <Badge tone="brand">{list.length}</Badge>}</span>}>
        {list.length > 0 && (
          <div className="mb-3 space-y-3">
            {canEdit && addable > 0 && <AddAllAttendees showId={showId} count={addable} lang={lang === "it" ? "it" : "en"} />}
            {list.some((a) => a.contact_id) && <Link href={`/contacts?show=${showId}`} className="inline-block text-xs font-medium text-brand-700">{L("Open the people from this show in Contacts (to filter, email or plan visits)", "Abrir las personas de esta feria en Contactos (para filtrar, escribir o planificar visitas)")}</Link>}
            <div className="flex flex-wrap gap-1.5">
              {tabs.map(([w, name]) => (
                <Link key={w} href={href(w)} className={`rounded-full border px-3 py-1 text-xs font-medium ${who === w ? "border-brand-600 bg-brand-600 text-white" : "border-line bg-white"}`}>{name} <span className="tabular opacity-70">{counts[w]}</span></Link>
              ))}
              {(who !== "all" || q) && <ClearFilters lang={lang} href={`/shows/${showId}#going`} />}
            </div>
            <form action={`/shows/${showId}#going`} className="flex gap-2">
              <input type="hidden" name="who" value={who} />
              <input name="q" defaultValue={q} placeholder={L("Search a person or company", "Buscar persona o empresa")} className="min-w-0 flex-1 rounded-lg border border-line px-3 py-2 text-sm" />
            </form>
          </div>
        )}
        {list.length === 0 ? <Empty>{L("No list yet. Upload the organizer's attendee list below and I will show who you already know.", "Ninguna lista. Sube abajo la lista del organizador y te muestro a quién ya conoces.")}</Empty> : page.length === 0 ? <Empty>{L("Nobody here.", "Nadie.")}</Empty> : (
          <ul className="divide-y divide-line">
            {page.map((a) => {
              const c = known.get(a.contact_id ?? "");
              const there = (atCompany.get(a.company_id ?? "") ?? []).filter((x) => x.id !== a.contact_id).sort((x, y) => staleKey(x) - staleKey(y));
              const person = [a.first_name, a.last_name].filter(Boolean).join(" ");
              const extra = Object.entries(a.extra ?? {}).slice(0, 2).map(([k, v]) => `${k}: ${v}`).join(" · ");
              return (
                <li key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
                  <div className="min-w-0 flex-1 basis-full sm:basis-auto">
                    <p className="truncate text-sm font-medium">
                      {c ? <Link href={`/contacts/${c.id}`} className="hover:text-brand-700">{c.full_name}</Link> : person || <span className="text-muted">{L("Company only", "Solo empresa")}</span>}
                      {a.company_name && <span className="font-normal text-muted"> · {a.company_name}</span>}
                    </p>
                    <p className="truncate text-xs text-muted">{[a.job_title, [a.city, a.province].filter(Boolean).join(", "), a.email, extra].filter(Boolean).join(" · ")}</p>
                    {a.match_kind === "contact" && c && (
                      <p className={`truncate text-xs ${mine(a) ? "text-amber-700" : "text-muted"}`}>
                        {mine(a) ? L("Your contact", "Tu contacto") : L(`${names.get(c.owner_id) ?? "Team"}'s contact`, `Contacto de ${names.get(c.owner_id) ?? "equipo"}`)} · {days(c) === null ? L("never contacted", "nunca contactado") : L(`last talked ${days(c)} days ago`, `último contacto hace ${days(c)} días`)}
                      </p>
                    )}
                    {a.match_kind === "possible" && c && <p className="truncate text-xs text-amber-700">{L("Maybe the same as", "Quizás es")} <Link href={`/contacts/${c.id}`} className="underline">{c.full_name}</Link> ({names.get(c.owner_id) ?? ""})</p>}
                    {(a.match_kind === "company" || a.match_kind === "contact") && there.length > 0 && (
                      <p className="truncate text-xs text-muted">{L("You know there:", "Conoces ahí a:")} {there.slice(0, 3).map((x, i) => <span key={x.id}>{i > 0 && ", "}<Link href={`/contacts/${x.id}`} className="text-brand-700">{x.full_name}</Link> <span>({names.get(x.owner_id)?.split(" ")[0] ?? ""}{days(x) !== null ? `, ${days(x)}d` : ""})</span></span>)}</p>
                    )}
                  </div>
                  {a.match_kind === "new" ? <Badge>{L("New", "Nuevo")}</Badge> : a.match_kind === "company" ? <Badge tone="amber">{L("Known company", "Empresa conocida")}</Badge> : null}
                  {a.match_kind === "new" && canEdit && person && <AddAttendee id={a.id} showId={showId} lang={lang} />}
                </li>
              );
            })}
          </ul>
        )}
        {shown.length > page.length && <p className="mt-2 text-xs text-muted">{L(`Showing the first ${page.length} of ${shown.length}. Use the search or a filter to narrow it.`, `Primeros ${page.length} de ${shown.length}. Usa la búsqueda o un filtro.`)}</p>}
        {canEdit && <div className="mt-4 border-t border-line pt-4"><AttendeeImport showId={showId} lang={lang} hasList={list.length > 0} /></div>}
      </Card>
    </div>
  );
}
