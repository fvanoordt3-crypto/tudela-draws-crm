"use client";

import Link from "@/components/link";
import { useMemo, useState, useTransition } from "react";
import clsx from "clsx";
import { assignStates } from "@/app/actions/territories";
import { Button, Card, Select } from "@/components/ui";
import { TERRITORY_AREAS } from "@/lib/provinces";
import { repColor, repsByState, statesOf, suggestedSplit, TILES, territoryText } from "@/lib/territories";
type Rep = { id: string; name: string; territory: string | null; pending?: boolean };
type Stat = { contacts: number; companies: number };

export function Territories({ lang, meId, admin, reps, stats }: { lang: "en" | "it"; meId: string; admin: boolean; reps: Rep[]; stats: Record<string, Stat> }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [target, setTarget] = useState("");
  const owners = useMemo(() => repsByState(reps), [reps]);
  const color = (id: string) => repColor(reps, id);
  const [share, setShare] = useState(false);
  const split = useMemo(() => suggestedSplit(reps), [reps]);
  const nameOf = (id: string) => reps.find((r) => r.id === id)?.name ?? "";
  const mine = new Set(statesOf(reps.find((r) => r.id === meId)?.territory));

  const assign = (states: string[], repId: string | null, both = false) =>
    start(async () => {
      const r = await assignStates(states, repId, both);
      setMsg("error" in r && r.error ? r.error : repId ? L(`Done: ${nameOf(repId)} now has ${states.length} state${states.length > 1 ? "s" : ""}.`, `Listo: ${nameOf(repId)} ahora tiene ${states.length} departamentos.`) : L("Done: unassigned.", "Listo: sin asignar."));
      setPicked([]);
    });

  const unassigned = TERRITORY_AREAS.filter((p) => !owners.has(p.code)).map((p) => p.code);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{L("Territories", "Zonas")}</h1>
        <p className="text-sm text-muted">{L("An Account Executive's territory is exactly the states given to them. Two Account Executives can share a state (striped). Yours is outlined. The small number on a state is its contacts (counted in their company's state); open the map and click a state to see who they are.", "La zona de un vendedor es exactamente el conjunto de sus departamentos. Dos vendedores pueden compartir un departamento (a rayas). La tuya tiene el borde resaltado. El número en un departamento son sus contactos (contados en el departamento de su empresa); abre el mapa y haz clic en un departamento para ver quiénes son.")}</p>
      </div>

      <Card>
        <div className="grid gap-1" style={{ gridTemplateColumns: "repeat(11, minmax(0, 1fr))" }}>
          {TERRITORY_AREAS.map((p) => {
            const [r, c] = TILES[p.code];
            const os = owners.get(p.code) ?? [];
            const o = os[0];
            const sel = picked.includes(p.code);
            const s = stats[p.code];
            return (
              <button
                key={p.code}
                type="button"
                disabled={!admin}
                onClick={() => admin && setPicked((x) => (x.includes(p.code) ? x.filter((y) => y !== p.code) : [...x, p.code]))}
                title={`${p.name} · ${os.length ? os.map(nameOf).join(" + ") : L("nobody", "ninguno")} · ${s?.contacts ?? 0} ${L("contacts", "contactos")} · ${s?.companies ?? 0} ${L("companies", "empresas")}`}
                style={{ gridRow: r + 1, gridColumn: c + 1, backgroundColor: o ? color(o) : undefined, backgroundImage: os.length > 1 ? `repeating-linear-gradient(45deg, ${os.map((id, i) => `${color(id)} ${i * 6}px ${(i + 1) * 6}px`).join(", ")})` : undefined }}
                className={clsx(
                  "flex aspect-square flex-col items-center justify-center rounded-md text-[11px] font-semibold leading-none sm:text-xs",
                  o ? "text-white" : "border border-dashed border-stone-300 bg-stone-50 text-stone-400",
                  mine.has(p.code) && "ring-2 ring-ink ring-offset-1",
                  sel && "outline outline-[3px] outline-offset-1 outline-amber-400",
                  admin && "cursor-pointer hover:opacity-80",
                )}
              >
                {p.code}
                {s?.contacts ? <span className="mt-0.5 text-[9px] font-normal opacity-80">{s.contacts}</span> : null}
              </button>
            );
          })}
        </div>
        <ul className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-xs">
          {reps.map((r) => (
            <li key={r.id} className="flex items-center gap-1.5"><span className="h-3 w-3 rounded" style={{ backgroundColor: color(r.id) }} />{r.name}{r.pending && <span className="text-muted"> ({L("not joined yet", "aún no inscrito")})</span>}{r.id === meId && <b className="text-muted"> ({L("you", "tú")})</b>}</li>
          ))}
          <li className="flex items-center gap-1.5 text-muted"><span className="h-3 w-3 rounded" style={{ backgroundImage: "repeating-linear-gradient(45deg,#78716c 0 3px,#d6d3d1 3px 6px)" }} />{L("Shared", "Compartido")}</li>
          <li className="flex items-center gap-1.5 text-muted"><span className="h-3 w-3 rounded border border-dashed border-stone-300" />{L(`Not assigned (${unassigned.length})`, `Sin asignar (${unassigned.length})`)}</li>
        </ul>
        {admin && (
          <div className="mt-4 space-y-2 rounded-xl bg-stone-50 p-3 text-sm">
            <p className="font-medium">{L("Assign states", "Asignar departamentos")}</p>
            <p className="text-xs text-muted">{L("Tap states on the map (or pick an Account Executive's current states), choose the Account Executive, then press Assign. The state moves from the previous Account Executive, unless you tick \"Share\": then both work it.", "Toca los departamentos en el mapa (o elige los departamentos actuales de un vendedor), elige el vendedor y presiona Asignar. El departamento pasa del anterior, a menos que marques \"Compartir\": entonces lo siguen ambos.")}</p>
            <div className="flex flex-wrap items-center gap-2">
              <Select value="" onChange={(e) => { const v = e.target.value; if (v === "unassigned") setPicked(unassigned); else if (v) setPicked(statesOf(reps.find((r) => r.id === v)?.territory)); }} className="w-auto py-1.5 text-sm">
                <option value="">{L("Pick a group…", "Elige un grupo…")}</option>
                {reps.filter((r) => statesOf(r.territory).length).map((r) => <option key={r.id} value={r.id}>{L(`${r.name}'s states`, `Departamentos de ${r.name}`)}</option>)}
                <option value="unassigned">{L("All unassigned states", "Todos los departamentos sin asignar")}</option>
              </Select>
              <Select value={target} onChange={(e) => setTarget(e.target.value)} className="w-auto py-1.5 text-sm">
                <option value="">{L("Choose an AE…", "Elige un vendedor…")}</option>
                {reps.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                <option value="none">{L("Nobody (unassign)", "Nadie (quitar)")}</option>
              </Select>
              <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={share} disabled={target === "none"} onChange={(e) => setShare(e.target.checked)} className="h-4 w-4" />{L("Share (keep current Account Executive too)", "Compartir (se queda también el vendedor actual)")}</label>
              <Button disabled={pending || !picked.length || !target} onClick={() => assign(picked, target === "none" ? null : target, share && target !== "none")}>{L(`Assign ${picked.length || ""}`, `Asignar ${picked.length || ""}`)}</Button>
              {picked.length > 0 && <button className="text-xs text-muted underline" onClick={() => setPicked([])}>{L("Clear", "Cancelar")}</button>}
            </div>
            {picked.length > 0 && <p className="text-xs text-muted">{picked.join(", ")}</p>}
            {msg && <p className="text-xs text-emerald-700">{msg}</p>}
          </div>
        )}
        {admin && split.length > 0 && (
          <div className="mt-3 space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm">
            <p className="font-medium">{L(`${unassigned.length} states have no Account Executive yet. Suggested split, so every state is covered:`, `${unassigned.length} departamentos no tienen vendedor. División propuesta, así cada departamento está cubierto:`)}</p>
            <ul className="space-y-0.5 text-xs">
              {split.map(({ rep, states }) => <li key={rep.id} className="flex items-start gap-1.5"><span className="mt-0.5 h-3 w-3 shrink-0 rounded" style={{ backgroundColor: color(rep.id) }} /><span><b>{rep.name}</b>: {states.join(", ")}</span></li>)}
            </ul>
            <p className="text-xs text-muted">{L("Each Account Executive gets the open states next to the ones they already work. You can still move any state afterwards.", "Cada vendedor recibe los departamentos libres cercanos a los suyos. Puedes mover cualquier departamento después.")}</p>
            <Button size="sm" disabled={pending} onClick={() => start(async () => {
              for (const { rep, states } of split) {
                const r = await assignStates(states, rep.id, false);
                if ("error" in r && r.error) { setMsg(r.error); return; }
              }
              setMsg(L("Done: every state now has an Account Executive.", "Listo: cada departamento ahora tiene un vendedor."));
            })}>{L("Apply suggested split", "Aplicar la división propuesta")}</Button>
          </div>
        )}
      </Card>

      <div className="grid gap-3 md:grid-cols-2">
        {reps.map((r) => {
          const st = statesOf(r.territory);
          const tot = st.reduce((a, s) => ({ contacts: a.contacts + (stats[s]?.contacts ?? 0), companies: a.companies + (stats[s]?.companies ?? 0) }), { contacts: 0, companies: 0 });
          return (
            <div key={r.id} className={clsx("rounded-2xl border bg-white p-4", r.id === meId ? "border-ink" : "border-line")}>
              <p className="flex items-center gap-2 font-medium"><span className="h-3 w-3 rounded" style={{ backgroundColor: color(r.id) }} />{r.name}{r.id === meId && <span className="text-xs font-normal text-muted">({L("you", "tú")})</span>}{r.pending && <span className="text-xs font-normal text-muted">({L("not in the CRM yet: gets these states when they join", "aún no en el CRM: recibe estos departamentos cuando entre")})</span>}</p>
              <p className="mt-1 text-sm">{st.length ? territoryText(st) : <span className="text-muted">{L("No states assigned yet", "Ningún departamento asignado")}</span>}</p>
              {st.length > 0 && <p className="text-xs text-muted">{st.length} {L("states", "departamentos")} · {tot.contacts} {L("contacts", "contactos")} · {tot.companies} {L("companies", "empresas")}</p>}
              {!r.pending && <Link href={`/map?rep=${r.id}`} className="text-xs text-brand-700 hover:underline">{L("See on the map", "Ver en el mapa")}</Link>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
