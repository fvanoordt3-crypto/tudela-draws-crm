"use client";

import { ClearFilters } from "@/components/clear-filters";
import { useEffect, useMemo, useState } from "react";
import clsx from "clsx";
import { Search, X } from "lucide-react";
import { findRecipients, type Candidate } from "@/app/actions/campaigns";
import { Input, Select } from "@/components/ui";
import { isPicked, togglePick, type Segment, type ShowOption } from "@/lib/campaign-segment";
import { BUYING_ROLES, CHANNELS, CONTACT_STATUSES, LEAD_SOURCES, RELATIONSHIPS } from "@/lib/picklists";
import { PROVINCES } from "@/lib/provinces";

type Lang = "en" | "it";
type Hit = Awaited<ReturnType<typeof findRecipients>>[number];

/**
 * Step 1 of a campaign: filter the contacts (any mix of filters), then tick or untick people one by one.
 * "Everyone in the filter" ticks the whole filtered list; "Nobody" starts empty so you pick by hand.
 */
export function Recipients({ lang, seg, setSeg, reps, shows, candidates, matched }: {
  lang: Lang; seg: Segment; setSeg: (f: (s: Segment) => Segment) => void; manager: boolean; reps: { id: string; name: string }[];
  shows: ShowOption[]; candidates: Candidate[] | null; matched: number;
}) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const chip = (on: boolean) => clsx("rounded-full border px-2.5 py-1 text-xs", on ? "border-brand-600 bg-brand-600 text-white" : "border-line bg-white");
  const toggle = (k: "status" | "channel" | "states" | "relationship" | "buyingRole", v: string) => setSeg((s) => ({ ...s, [k]: s[k].includes(v) ? s[k].filter((x) => x !== v) : [...s[k], v] }));
  const [qText, setQText] = useState(seg.q);
  useEffect(() => { const t = setTimeout(() => setSeg((s) => (s.q === qText ? s : { ...s, q: qText })), 400); return () => clearTimeout(t); }, [qText, setSeg]);
  const [find, setFind] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  useEffect(() => {
    if (find.trim().length < 2) { setHits([]); return; }
    const t = setTimeout(async () => setHits(await findRecipients(find)), 250);
    return () => clearTimeout(t);
  }, [find]);
  const [onlyPicked, setOnlyPicked] = useState(false);
  // Ticks follow the choices at once; the server count catches up a moment later.
  const all = useMemo(() => (candidates ?? []).map((c) => ({ ...c, picked: isPicked(seg, c.id, c.matched) })), [candidates, seg]);
  const list = useMemo(() => all.filter((c) => !onlyPicked || c.picked), [all, onlyPicked]);
  const pickedCount = all.filter((c) => c.picked).length;
  const filtersOn = qText || seg.owner !== "all" || seg.q || seg.assigned || seg.status.length || seg.channel.length || seg.relationship.length || seg.buyingRole.length || seg.source || seg.country || seg.states.length || seg.tags.length || seg.show || seg.notContactedDays;
  const problem: Record<Candidate["problem"], string> = { "": "", no_email: L("no email", "sin correo"), bad_email: L("bad address", "dirección errada"), opted_out: L("unsubscribed", "dado de baja"), recent: L("emailed recently", "correo reciente") };

  return (
    <div className="space-y-3 text-sm">
      <div className="relative">
        <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
        <Input value={qText} onChange={(e) => setQText(e.target.value)} placeholder={L("Filter by name, company, email, city…", "Filtrar por nombre, empresa, correo, ciudad…")} className="pl-9" />
      </div>
      <div className="flex flex-wrap gap-2">
        {(
          <Select value={seg.owner} onChange={(e) => setSeg((s) => ({ ...s, owner: e.target.value }))} className="w-auto py-1.5" aria-label={L("Added by", "Agregado por")}>
            <option value="all">{L("Added by anyone", "Agregados por cualquiera")}</option>
            <option value="mine">{L("Added by me", "Agregados por mí")}</option>
            {reps.map((r) => <option key={r.id} value={r.id}>{L("Added by", "Agregados por")} {r.name}</option>)}
          </Select>
        )}
        <Select value={seg.assigned} onChange={(e) => setSeg((s) => ({ ...s, assigned: e.target.value }))} className="w-auto py-1.5" aria-label={L("Assigned to", "Asignado a")}>
          <option value="">{L("Assigned to anyone", "Asignados a cualquiera")}</option>
          <option value="me">{L("Assigned to me", "Asignados a mí")}</option>
          {reps.map((r) => <option key={r.id} value={r.id}>{L("Assigned to", "Asignados a")} {r.name}</option>)}
          {<option value="none">{L("Unassigned", "Sin asignar")}</option>}
        </Select>
        {shows.length > 0 && (
          <Select value={seg.show} onChange={(e) => setSeg((s) => ({ ...s, show: e.target.value }))} className="w-auto py-1.5" aria-label={L("Trade show", "Feria")}>
            <option value="">{L("Any trade show", "Cualquier feria")}</option>
            {shows.map((s) => <option key={s.value} value={s.value}>{s.label[lang]}</option>)}
          </Select>
        )}
        <Select value={seg.source} onChange={(e) => setSeg((s) => ({ ...s, source: e.target.value }))} className="w-auto py-1.5" aria-label={L("Came from", "Origen")}>
          <option value="">{L("Any source", "Cualquier origen")}</option>
          {LEAD_SOURCES.map((o) => <option key={o.value} value={o.value}>{o[lang]}</option>)}
        </Select>
        <Select value={seg.country} onChange={(e) => setSeg((s) => ({ ...s, country: e.target.value as Segment["country"] }))} className="w-auto py-1.5" aria-label={L("Country", "País")}>
          <option value="">{L("Any country", "Cualquier país")}</option>
          <option value="PE">{L("In the US", "En Perú")}</option>
          <option value="abroad">{L("Outside the US", "Fuera de Perú")}</option>
        </Select>
      </div>
      <div><p className="mb-1 text-xs text-muted">{L("Stage", "Etapa")}</p><div className="flex flex-wrap gap-1.5">{CONTACT_STATUSES.map((s) => <button key={s.value} type="button" onClick={() => toggle("status", s.value)} className={chip(seg.status.includes(s.value))}>{s[lang]}</button>)}</div></div>
      <div><p className="mb-1 text-xs text-muted">{L("Business type", "Tipo de negocio")}</p><div className="flex flex-wrap gap-1.5">{CHANNELS.filter((c) => !c.archived).map((s) => <button key={s.value} type="button" onClick={() => toggle("channel", s.value)} className={chip(seg.channel.includes(s.value))}>{s[lang]}</button>)}</div></div>
      <details open={seg.relationship.length + seg.buyingRole.length + seg.states.length + seg.tags.length > 0 || seg.notContactedDays > 0 || undefined}>
        <summary className="cursor-pointer text-xs font-medium text-brand-700">{L("More filters (relationship, role, states, tags, last contact)", "Más filtros (relación, rol, departamentos, etiquetas, último contacto)")}</summary>
        <div className="mt-2 space-y-3">
          <div><p className="mb-1 text-xs text-muted">{L("Relationship", "Relación")}</p><div className="flex flex-wrap gap-1.5">{RELATIONSHIPS.map((s) => <button key={s.value} type="button" onClick={() => toggle("relationship", s.value)} className={chip(seg.relationship.includes(s.value))}>{s[lang]}</button>)}</div></div>
          <div><p className="mb-1 text-xs text-muted">{L("Buying role", "Rol de compra")}</p><div className="flex flex-wrap gap-1.5">{BUYING_ROLES.map((s) => <button key={s.value} type="button" onClick={() => toggle("buyingRole", s.value)} className={chip(seg.buyingRole.includes(s.value))}>{s[lang]}</button>)}</div></div>
          <div>
            <p className="mb-1 text-xs text-muted">{L(`States ${seg.states.length ? `(${seg.states.length})` : "(any)"}`, `Departamentos ${seg.states.length ? `(${seg.states.length})` : "(todos)"}`)}</p>
            <div className="flex flex-wrap gap-1">{PROVINCES.map((p) => <button key={p.code} type="button" title={p.name} onClick={() => toggle("states", p.code)} className={chip(seg.states.includes(p.code))}>{p.code}</button>)}</div>
          </div>
          <div className="grid gap-2 sm:grid-cols-3">
            <label className="text-xs text-muted">{L("Tags (comma)", "Etiquetas (coma)")}<Input key={seg.tags.join(",")} defaultValue={seg.tags.join(", ")} onBlur={(e) => { const tags = e.target.value.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean); setSeg((s) => ({ ...s, tags })); }} placeholder="vegan, show" /></label>
            <label className="text-xs text-muted">{L("Not contacted for (days)", "Sin contacto hace (días)")}<Input type="number" min={0} value={seg.notContactedDays || ""} onChange={(e) => { const v = Number(e.target.value) || 0; setSeg((s) => ({ ...s, notContactedDays: v })); }} placeholder="0" /></label>
            <label className="text-xs text-muted">{L("Skip anyone emailed in the last (days)", "Omitir a quien recibió correos en los últimos (días)")}<Input type="number" min={0} value={seg.skipRecentDays} onChange={(e) => { const v = Number(e.target.value) || 0; setSeg((s) => ({ ...s, skipRecentDays: v })); }} /></label>
          </div>
        </div>
      </details>
      {filtersOn ? (
        // Back to everyone the campaign can reach: businesses, any rep (a rep's own list stays theirs).
        <ClearFilters lang={lang} onClick={() => { setQText(""); setSeg((s) => ({ ...s, audience: "both", owner: "all", q: "", assigned: "", status: [], channel: [], relationship: [], buyingRole: [], source: "", country: "", states: [], tags: [], show: "", notContactedDays: 0 })); }} />
      ) : null}

      <div className="rounded-xl border border-line">
        <div className="flex flex-wrap items-center gap-2 border-b border-line bg-stone-50/60 px-3 py-2">
          <span className="text-xs text-muted">{candidates ? L(`${matched} match the filters · ${pickedCount} ticked`, `${matched} en el filtro · ${pickedCount} seleccionados`) : L("Loading…", "Cargando…")}</span>
          <span className="ml-auto flex flex-wrap gap-1.5">
            <button type="button" onClick={() => setSeg((s) => ({ ...s, pickOnly: false, exclude: [] }))} className={chip(!seg.pickOnly && seg.exclude.length === 0)}>{L("Everyone in the filter", "Todos en el filtro")}</button>
            <button type="button" onClick={() => setSeg((s) => ({ ...s, pickOnly: true, include: [], exclude: [] }))} className={chip(seg.pickOnly && seg.include.length === 0)}>{L("Nobody (pick one by one)", "Ninguno (elige uno por uno)")}</button>
            <button type="button" onClick={() => setOnlyPicked((v) => !v)} className={chip(onlyPicked)}>{L("Show ticked only", "Solo seleccionados")}</button>
          </span>
        </div>
        <div className="relative border-b border-line px-3 py-2">
          <Input value={find} onChange={(e) => setFind(e.target.value)} placeholder={L("Add a person by name or email…", "Agrega una persona por nombre o correo…")} className="py-1.5 text-sm" />
          {find && <button type="button" onClick={() => setFind("")} className="absolute right-5 top-1/2 -translate-y-1/2 text-stone-400" aria-label="Clear"><X size={15} /></button>}
          {hits.length > 0 && (
            <ul className="absolute inset-x-3 top-full z-20 mt-1 max-h-64 overflow-auto rounded-xl border border-line bg-white shadow-lg">
              {hits.map((h) => {
                const already = seg.include.includes(h.id);
                return (
                  <li key={h.id}>
                    <button type="button" disabled={already} onClick={() => { setSeg((s) => ({ ...togglePick(s, h.id, false, true) })); setFind(""); }} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-stone-50 disabled:opacity-50">
                      <span className="min-w-0 flex-1 truncate"><b>{h.name}</b>{h.company && <span className="text-muted"> · {h.company}</span>}</span>
                      <span className="truncate text-xs text-muted">{h.email || L("no email", "sin correo")}</span>
                      <span className="text-xs font-medium text-brand-700">{already ? "✓" : "+"}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        {candidates && list.length === 0 ? (
          <p className="px-3 py-4 text-center text-xs text-muted">{L("Nobody here yet. Change the filters or add people by name.", "Nadie. Cambia los filtros o agrega personas por nombre.")}</p>
        ) : (
          <ul className="max-h-80 divide-y divide-line overflow-auto">
            {list.map((c) => (
              <li key={c.id}>
                <label className={clsx("flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-stone-50", c.problem && "text-stone-400")}>
                  <input type="checkbox" className="h-4 w-4 accent-brand-600" checked={c.picked} onChange={(e) => { const on = e.target.checked; setSeg((s) => togglePick(s, c.id, c.matched, on)); }} />
                  <span className="min-w-0 flex-1 truncate"><span className={clsx("font-medium", !c.problem && "text-ink")}>{c.name || c.email}</span>{c.company && <span className="text-muted"> · {c.company}</span>}{c.state && <span className="text-muted"> · {c.state}</span>}</span>
                  <span className="hidden truncate text-xs text-muted sm:inline sm:max-w-[14rem]">{c.email}</span>
                  {c.problem && c.picked && <span className="shrink-0 rounded bg-amber-50 px-1.5 text-[11px] text-amber-800">{problem[c.problem]}</span>}
                  {!c.matched && <span className="shrink-0 rounded bg-sky-50 px-1.5 text-[11px] text-sky-800">{L("added", "agregado")}</span>}
                </label>
              </li>
            ))}
            {(candidates?.length ?? 0) >= 600 && <li className="px-3 py-2 text-center text-xs text-muted">{L("Showing the first 600. Narrow the filters to see the rest; “Everyone in the filter” still includes them all.", "Se muestran los primeros 600. Reduce los filtros para ver los demás; «Todos en el filtro» los incluye igual.")}</li>}
          </ul>
        )}
      </div>
    </div>
  );
}
