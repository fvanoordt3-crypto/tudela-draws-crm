import Link from "@/components/link";
import clsx from "clsx";
import { ShieldCheck, Wrench } from "lucide-react";
import { getT, isManager, requireProfile, loadTeamTerritory } from "@/lib/session";
import { loadDataHealth, isMine, type HealthRow } from "@/lib/data-health.server";
import { countIssues, ISSUE_ORDER, ISSUE_TEXT, type IssueKey } from "@/lib/data-health";
import { Badge, Card, Empty } from "@/components/ui";
import { ClearFilters } from "@/components/clear-filters";
import { SMALL_TEAM } from "@/lib/business";
import { MergeButton } from "./merge-button";

export const dynamic = "force-dynamic";
const PAGE = 50;
const TONE: Partial<Record<IssueKey, "red" | "amber" | "blue" | "neutral">> = { duplicate: "red", card_check: "amber", unreachable: "red", bad_email: "red", bad_phone: "red", name: "amber", no_company: "amber", no_state: "amber" };

export default async function DataHealthPage({ searchParams }: { searchParams: Promise<{ who?: string; issue?: string; page?: string }> }) {
  const me = await requireProfile();
  const { lang } = await getT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const sp = await searchParams;
  const supervisor = isManager(me) || me.role === "viewer";
  const terr = await loadTeamTerritory();
  const { rows, found } = await loadDataHealth(terr);

  // Whose records: reps start on their own, managers on the whole team; either can switch.
  const who = sp.who ?? (supervisor || SMALL_TEAM ? "team" : "me");
  const inScope = (r: HealthRow) =>
    who === "team" ? true : who === "me" ? isMine(r, me.id) : who === "none" ? !r.rep : r.rep === who;
  const scoped = rows.filter(inScope);
  const ids = new Set(scoped.map((r) => r.id));
  const counts = countIssues(found, ids);
  const withIssues = scoped.filter((r) => found.has(r.id));
  const ok = scoped.length - withIssues.length;
  const pct = scoped.length ? Math.round((ok / scoped.length) * 100) : 0;

  const issue = ISSUE_ORDER.includes(sp.issue as IssueKey) ? (sp.issue as IssueKey) : null;
  const listed = withIssues
    .filter((r) => !issue || found.get(r.id)!.issues.includes(issue))
    // worst first: most problems, then the most urgent problem
    .sort((a, b) => {
      const ea = found.get(a.id)!.issues, eb = found.get(b.id)!.issues;
      return ISSUE_ORDER.indexOf(ea[0]) - ISSUE_ORDER.indexOf(eb[0]) || eb.length - ea.length || (a.full_name ?? "").localeCompare(b.full_name ?? "");
    });
  const page = Math.max(1, Number(sp.page ?? 1));
  const shown = listed.slice((page - 1) * PAGE, page * PAGE);
  const link = (p: Record<string, string | undefined>) => {
    const q = new URLSearchParams();
    const next = { who: sp.who, issue: sp.issue, ...p };
    for (const [k, v] of Object.entries(next)) if (v) q.set(k, v);
    const s = q.toString();
    return s ? `/data-health?${s}` : "/data-health";
  };
  const reps = [...terr.repIds].map((id) => ({ id, name: terr.names.get(id) ?? "" })).sort((a, b) => a.name.localeCompare(b.name));
  const whoOptions = SMALL_TEAM ? [] : [
    { key: "me", label: L("Mine", "Míos") },
    { key: "team", label: L("Whole team", "Todo el equipo") },
    ...(supervisor ? reps.map((r) => ({ key: r.id, label: r.name.split(" ")[0] })) : []),
    ...(supervisor ? [{ key: "none", label: L("Unassigned", "Sin asignar") }] : []),
  ];
  const chip = (active: boolean) => clsx("inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm", active ? "border-stone-900 bg-stone-900 text-white" : "border-line bg-white hover:bg-stone-50");

  return (
    <div className="space-y-4">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight"><ShieldCheck size={22} className="text-brand-600" /> {L("Data health", "Calidad de datos")}</h1>
        <p className="text-sm text-muted">{L("People records with something to fix. Click a name, fix it on their page, and it drops off this list.", "Contactos con algo por corregir. Haz clic en un nombre, corrige en su página y desaparece de esta lista.")}</p>
      </div>

      <div className="flex flex-wrap gap-2">
        {whoOptions.map((o) => <Link key={o.key} href={link({ who: o.key, page: undefined })} className={chip(who === o.key)}>{o.label}</Link>)}
      </div>

      <Card>
        <div className="flex flex-wrap items-end gap-x-6 gap-y-2">
          <div>
            <p className="text-xs text-muted">{L("Records in good shape", "Contactos en orden")}</p>
            <p className="tabular text-3xl font-semibold">{scoped.length ? `${pct}%` : "—"}</p>
          </div>
          <p className="tabular pb-1 text-sm text-muted">{L(`${ok} of ${scoped.length} people OK · ${withIssues.length} to fix`, `${ok} de ${scoped.length} en orden · ${withIssues.length} por corregir`)}</p>
        </div>
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-stone-100">
          <div className={pct >= 80 ? "h-full bg-emerald-500" : pct >= 50 ? "h-full bg-amber-500" : "h-full bg-brand-500"} style={{ width: `${pct}%` }} />
        </div>
        {!scoped.length && <p className="mt-2 text-sm text-muted">{who === "me" ? L("No people are assigned to you or added by you yet.", "Aún no tienes contactos asignados o agregados por ti.") : L("No people here.", "Ningún contacto aquí.")}</p>}
      </Card>

      <div className="flex flex-wrap items-center gap-2">
        <Link href={link({ issue: undefined, page: undefined })} className={chip(!issue)}>{L("All problems", "Todos los problemas")} <span className="tabular opacity-70">{withIssues.length}</span></Link>
        {ISSUE_ORDER.filter((k) => counts[k] > 0).map((k) => (
          <Link key={k} href={link({ issue: k, page: undefined })} className={chip(issue === k)}>{lang === "it" ? ISSUE_TEXT[k].it : ISSUE_TEXT[k].en} <span className="tabular opacity-70">{counts[k]}</span></Link>
        ))}
        {(issue || sp.who) && <ClearFilters lang={lang} href="/data-health" />}
      </div>
      {issue && <p className="text-sm text-stone-700"><Wrench size={14} className="mr-1 inline text-muted" />{lang === "it" ? ISSUE_TEXT[issue].fixIt : ISSUE_TEXT[issue].fixEn}</p>}

      {shown.length === 0 ? (
        <Empty>{scoped.length ? L("Nothing to fix here. Nice work.", "Nada por corregir. Buen trabajo.") : L("No records.", "Ningún contacto.")}</Empty>
      ) : (
        <Card className="p-0">
          <ul className="divide-y divide-line">
            {shown.map((r) => {
              const e = found.get(r.id)!;
              return (
                <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <Link href={`/contacts/${r.id}`} className="font-medium text-brand-700 hover:underline">{r.full_name || L("(no name)", "(sin nombre)")}</Link>
                    <p className="truncate text-xs text-muted">{[r.company_name, r.email, r.phone || r.mobile, r.rep ? terr.names.get(r.rep) : L("Unassigned", "Sin asignar")].filter(Boolean).join(" · ")}</p>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {e.issues.map((k) => <Badge key={k} tone={TONE[k] ?? "neutral"} title={lang === "it" ? ISSUE_TEXT[k].fixIt : ISSUE_TEXT[k].fixEn}>{lang === "it" ? ISSUE_TEXT[k].it : ISSUE_TEXT[k].en}</Badge>)}
                    </div>
                    {e.twin && <p className="mt-1 text-xs text-stone-700">{L("Same as", "Igual a")} <Link href={`/contacts/${e.twin.id}`} className="text-brand-700 hover:underline">{e.twin.name || "?"}</Link> <span className="text-muted">({e.twin.why.replace("name", L("name", "nombre")).replace("company", L("company", "empresa")).replace("email", L("email", "correo")).replace("phone", L("phone", "teléfono"))})</span></p>}
                  </div>
                  {e.twin && isManager(me) && <MergeButton a={r.id} b={e.twin.id} />}
                  <Link href={`/contacts/${r.id}`} className="shrink-0 rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700">{L("Fix", "Corregir")}</Link>
                </li>
              );
            })}
          </ul>
        </Card>
      )}
      {listed.length > PAGE && (
        <div className="flex items-center justify-between text-sm">
          {page > 1 ? <Link href={link({ page: String(page - 1) })} className="text-brand-700 hover:underline">← {L("Previous", "Anteriores")}</Link> : <span />}
          <span className="tabular text-muted">{(page - 1) * PAGE + 1}–{Math.min(page * PAGE, listed.length)} / {listed.length}</span>
          {page * PAGE < listed.length ? <Link href={link({ page: String(page + 1) })} className="text-brand-700 hover:underline">{L("Next", "Siguientes")} →</Link> : <span />}
        </div>
      )}
    </div>
  );
}
