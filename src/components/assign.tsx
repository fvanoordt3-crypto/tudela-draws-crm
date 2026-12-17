"use client";

import { createContext, useContext, useMemo, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { Mail, UserCheck, X } from "lucide-react";
import { assignRecords, type AssignTarget } from "@/app/actions/assign";
import { emailPeople } from "@/app/actions/campaigns";
import { useT } from "@/components/i18n-provider";
import { useDangerConfirm } from "@/components/confirm-danger";
import type { ContactFilters } from "@/lib/contact-filters";
import type { CompanyListParams } from "@/lib/company-list";

export interface RepOption { id: string; name: string }

const BY_TERRITORY = "__territory";

/**
 * "Assigned to" that a manager can change in place: pick a rep, or give it back to the territory rule.
 * Everyone else just reads the name.
 */
export function AssignPicker({ kind, id, current, manual, reps, canAssign, consumer, compact, passedBy }: {
  kind: "contact" | "company"; id: string; current: string | null; manual: boolean; reps: RepOption[]; canAssign: boolean; consumer?: boolean; compact?: boolean;
  passedBy?: { name: string; at: string } | null;
}) {
  const { lang } = useT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const router = useRouter();
  const [pending, start] = useTransition();
  const [err, setErr] = useState("");
  const name = current ? reps.find((r) => r.id === current)?.name ?? "" : "";
  const day = passedBy?.at ? new Date(passedBy.at).toLocaleDateString(lang === "it" ? "es-PE" : "en-US", { day: "numeric", month: "short" }) : "";
  const byLine = manual && passedBy ? L(`Passed by ${passedBy.name.split(" ")[0]}${day ? ` · ${day}` : ""}`, `Pasado por ${passedBy.name.split(" ")[0]}${day ? ` · ${day}` : ""}`) : "";
  if (consumer) return <span className="text-stone-400">—</span>;
  if (!canAssign) return <span className={current ? "text-stone-700" : "font-medium text-amber-700"}>{name || L("Unassigned", "Sin asignar")}{byLine && <span className="block text-[11px] font-normal text-muted">{byLine}</span>}</span>;
  return (
    <span className="inline-flex flex-col">
      <select
        aria-label={L("Assigned to", "Asignado a")}
        disabled={pending}
        value={current ?? ""}
        title={manual ? `${L("Picked by hand (wins over the territory)", "Elegido a mano (vale más que la zona)")}${byLine ? ` · ${byLine}` : ""}` : L("Follows the territory. Pick an Account Executive to hand it to someone else.", "Sigue la zona. Elige un vendedor para asignarlo a mano.")}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => {
          const v = e.target.value;
          setErr("");
          const to = v === BY_TERRITORY || v === "" ? L("the territory rule", "la regla de la zona") : reps.find((r) => r.id === v)?.name ?? "";
          if (!confirm(L(`Pass this ${kind === "contact" ? "contact" : "company"} to ${to}?`, `¿Pasar ${kind === "contact" ? "este contacto" : "esta empresa"} a ${to}?`))) { e.target.value = current ?? ""; return; }
          start(async () => {
            const r = await assignRecords(kind, { ids: [id] }, v === BY_TERRITORY || v === "" ? null : v);
            if ("error" in r && r.error) setErr(r.error);
            router.refresh();
          });
        }}
        className={clsx(
          "max-w-[11rem] cursor-pointer appearance-none rounded-md border border-transparent bg-transparent py-0.5 pr-5 text-xs hover:border-line hover:bg-white focus:border-brand-500 focus:outline-none",
          "bg-[url('data:image/svg+xml;utf8,<svg xmlns=%22http://www.w3.org/2000/svg%22 width=%2210%22 height=%2210%22 viewBox=%220 0 24 24%22 fill=%22none%22 stroke=%22%2378716c%22 stroke-width=%222%22><path d=%22m6 9 6 6 6-6%22/></svg>')] bg-[length:10px] bg-[right_4px_center] bg-no-repeat",
          current ? "text-stone-700" : "font-medium text-amber-700",
          compact ? "pl-0" : "pl-1",
          pending && "opacity-50",
        )}
      >
        {!current && <option value="">{L("Unassigned", "Sin asignar")}</option>}
        {reps.map((r) => <option key={r.id} value={r.id}>{r.name}{manual && r.id === current ? " ✋" : ""}</option>)}
        {manual && <option value={BY_TERRITORY}>{L("↺ Back to territory rule", "↺ Volver a la zona")}</option>}
      </select>
      {byLine && <span className="text-[11px] font-normal text-muted">{byLine}</span>}
      {err && <span className="text-[11px] text-red-700">{err}</span>}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Ticking rows in a list, then acting on them (assign, email).

interface Sel { picked: Set<string>; toggle: (id: string) => void; setMany: (ids: string[], on: boolean) => void; all: boolean; setAll: (v: boolean) => void }
const SelCtx = createContext<Sel | null>(null);

export function SelectionProvider({ children }: { children: ReactNode }) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [all, setAll] = useState(false);
  const value = useMemo<Sel>(() => ({
    picked, all, setAll,
    toggle: (id) => { setAll(false); setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; }); },
    setMany: (ids, on) => { setAll(false); setPicked((p) => { const n = new Set(p); for (const id of ids) { if (on) n.add(id); else n.delete(id); } return n; }); },
  }), [picked, all]);
  return <SelCtx.Provider value={value}>{children}</SelCtx.Provider>;
}

export function RowCheck({ id, label }: { id: string; label?: string }) {
  const s = useContext(SelCtx);
  if (!s) return null;
  return <input type="checkbox" aria-label={label ?? "Select"} className="h-4 w-4 cursor-pointer accent-brand-600" checked={s.all || s.picked.has(id)} onChange={() => s.toggle(id)} onClick={(e) => e.stopPropagation()} />;
}

export function PageCheck({ ids }: { ids: string[] }) {
  const s = useContext(SelCtx);
  if (!s) return null;
  const on = s.all || (ids.length > 0 && ids.every((id) => s.picked.has(id)));
  return <input type="checkbox" aria-label="Select all on this page" className="h-4 w-4 cursor-pointer accent-brand-600" checked={on} onChange={() => s.setMany(ids, !on)} />;
}

/**
 * Appears once something is ticked: how many, "select all N in this filter", and what to do with them.
 * `filter` is what the list shows, so "all N" means exactly the filtered list, not just this page.
 */
export function SelectionBar({ kind, total, pageIds, reps, canAssign, canAssignAll, canEmail, contactFilter, companyFilter }: {
  kind: "contact" | "company"; total: number; pageIds: string[]; reps: RepOption[]; canAssign: boolean; canAssignAll?: boolean; canEmail: boolean;
  contactFilter?: ContactFilters; companyFilter?: CompanyListParams;
}) {
  const s = useContext(SelCtx);
  const { lang } = useT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState("");
  const { ask, dialog } = useDangerConfirm();
  if (!s) return null;
  const n = s.all ? total : s.picked.size;
  if (!n && !msg) return null;
  const target = (): AssignTarget => (s.all ? (kind === "contact" ? { contactFilter: contactFilter ?? {} } : { companyFilter: companyFilter ?? {} }) : { ids: [...s.picked] });
  const clear = () => { s.setAll(false); s.setMany([...s.picked], false); };
  const allOnPage = pageIds.length > 0 && pageIds.every((id) => s.picked.has(id));
  return (
    <div className="sticky top-[62px] z-30 flex flex-wrap items-center gap-2 rounded-xl border border-brand-600/30 bg-brand-50 px-3 py-2 text-sm shadow-sm">
      {dialog}
      {n > 0 && <span className="font-medium text-brand-700">{L(`${n} selected`, `${n} seleccionados`)}</span>}
      {n > 0 && !s.all && allOnPage && total > pageIds.length && (
        <button type="button" onClick={() => s.setAll(true)} className="text-xs font-medium text-brand-700 underline">{L(`Select all ${total} in this filter`, `Seleccionar los ${total} del filtro`)}</button>
      )}
      {n > 0 && canAssign && (!s.all || canAssignAll) && (
        <label className="flex items-center gap-1.5 text-xs">
          <UserCheck size={15} className="text-brand-700" />
          <select
            disabled={pending}
            value=""
            onChange={(e) => {
              const v = e.target.value;
              if (!v) return;
              const rep = v === BY_TERRITORY ? null : v;
              const who = rep ? reps.find((r) => r.id === rep)?.name : L("the territory rule", "la regla de la zona");
              const what = L(`${n} ${kind === "contact" ? "contacts" : "companies"}`, `${n} ${kind === "contact" ? "contactos" : "empresas"}`);
              // Moving many records at once is hard to put back: ask twice (one record: once).
              const go = n > 1
                ? ask({ title: L(`Assign ${what} to ${who}?`, `¿Asignar ${what} a ${who}?`), body: L(`Their My day and lists change at once.${kind === "company" ? " The people at these companies move too." : ""}`, `Su Mi día y sus listas cambian al instante.${kind === "company" ? " También pasan las personas de estas empresas." : ""}`), confirmLabel: L(`Assign ${what}`, `Asignar ${what}`) })
                : Promise.resolve(confirm(L(`Assign ${what} to ${who}?`, `¿Asignar ${what} a ${who}?`)));
              go.then((ok) => ok && start(async () => {
                const r = await assignRecords(kind, target(), rep);
                if ("error" in r && r.error) setMsg(r.error);
                else if ("n" in r) { setMsg(L(`Done: ${r.n} ${kind === "contact" ? "contacts" : `companies${r.people ? ` and ${r.people} contacts` : ""}`} → ${r.name || L("territory rule", "zona")}.`, `Listo: ${r.n} ${kind === "contact" ? "contactos" : `empresas${r.people ? ` y ${r.people} contactos` : ""}`} → ${r.name || "zona"}.`)); clear(); }
                router.refresh();
              }));
            }}
            className="rounded-lg border border-line bg-white px-2 py-1.5 text-xs font-medium"
          >
            <option value="">{L("Assign to…", "Asignar a…")}</option>
            {reps.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            <option value={BY_TERRITORY}>{L("↺ Back to territory rule", "↺ Volver a la zona")}</option>
          </select>
        </label>
      )}
      {n > 0 && canEmail && kind === "contact" && (
        <button
          type="button"
          disabled={pending}
          onClick={() => start(async () => {
            const r = await emailPeople(s.all ? { contactFilter: contactFilter ?? {} } : { ids: [...s.picked] });
            if ("error" in r && r.error) setMsg(r.error);
            else if ("id" in r && r.id) router.push(`/campaigns/${r.id}`);
          })}
          className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-medium hover:bg-stone-50"
        >
          <Mail size={14} /> {L("Email them", "Enviar correo")}
        </button>
      )}
      {pending && <span className="text-xs text-muted">…</span>}
      {msg && <span className="text-xs text-stone-700">{msg}</span>}
      <button type="button" onClick={() => { clear(); setMsg(""); }} className="ml-auto text-stone-500 hover:text-ink" aria-label={L("Clear selection", "Cancelar selección")}><X size={16} /></button>
    </div>
  );
}
