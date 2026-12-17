"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import clsx from "clsx";
import { ClearFilters } from "@/components/clear-filters";
import { useT } from "@/components/i18n-provider";
import { CHANNELS, CONTACT_STATUSES, EMAIL_STATUSES, RELATIONSHIPS } from "@/lib/picklists";
import { PROVINCES, REGIONS } from "@/lib/provinces";

interface Opt { value: string; label: string }

function FilterSelect({ name, label, options, value, onChange }: { name: string; label: string; options: Opt[]; value: string; onChange: (k: string, v: string) => void }) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(name, e.target.value)}
      className={clsx("rounded-full border px-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-brand-100", value ? "border-brand-600 bg-brand-50 font-medium text-brand-700" : "border-line bg-white text-stone-700")}
    >
      <option value="">{label}</option>
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

/** One-tap views for what a rep looks for most; each sets a few filters at once. */
function quickViews(lang: "it" | "en", month: string, isRep: boolean): { key: string; label: string; set: Record<string, string> }[] {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  return [
    // My territory = people in my states (what My day works from); Added by me = people I put in the CRM.
    ...(isRep ? [{ key: "mine", label: L("My territory", "Mi zona"), set: { assigned: "me" } }] : []),
    { key: "added", label: L("Added by me", "Agregados por mí"), set: { owner: "me" } },
    { key: "unassigned", label: L("Unassigned", "Sin asignar"), set: { assigned: "none" } },
    ...(isRep ? [{ key: "everyone", label: L("All states", "Todos los departamentos"), set: { assigned: "all" } }] : []),
    { key: "clients", label: L("Clients", "Clientes"), set: { status: "client" } },
    { key: "leads", label: L("Leads", "Lead"), set: { status: "lead" } },
    { key: "prospects", label: L("Prospects", "Prospecto"), set: { status: "prospect" } },
    { key: "brokers", label: L("Brokers", "Intermediario"), set: { channel: "broker" } },
    { key: "distributors", label: L("Distributors", "Distribuidores"), set: { channel: "distributor" } },
    { key: "overdue", label: L("Follow-up overdue", "Seguimientos vencidos"), set: { next: "overdue" } },
    { key: "nonext", label: L("No next step", "Sin próximo paso"), set: { next: "none" } },
    { key: "quiet", label: L("No contact in 30+ days", "Sin contacto hace 30+ d"), set: { stale: "30" } },
    { key: "new", label: L("Added this month", "Agregados este mes"), set: { added: month } },
    { key: "abroad", label: L("Outside the US", "Fuera de Perú"), set: { country: "abroad" } },
  ];
}

const ADVANCED = ["assigned", "channel", "rel", "region", "province", "email", "stale", "next", "show", "country", "status", "owner", "sort"];

export function FilterBar({ owners, shows = [], reps = [], isRep = false }: { owners: { id: string; full_name: string }[]; shows?: { id: string; name: string }[]; reps?: { id: string; full_name: string }[]; isRep?: boolean }) {
  const { t, lang } = useT();
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();
  const [q, setQ] = useState(sp.get("q") ?? "");

  const set = (k: string, v: string) => {
    const p = new URLSearchParams(sp.toString());
    if (v) p.set(k, v);
    else p.delete(k);
    if (k === "region") p.delete("province");
    p.delete("page");
    router.replace(`${path}?${p.toString()}`);
  };

  useEffect(() => {
    const id = setTimeout(() => {
      if ((sp.get("q") ?? "") !== q) set("q", q);
    }, 300);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const pl = (list: { value: string; it: string; en: string }[]) => list.map((o) => ({ value: o.value, label: o[lang] }));
  const region = sp.get("region") ?? "";
  const provinces = PROVINCES.filter((p) => !region || p.region === region).map((p) => ({ value: p.code, label: `${p.code} · ${p.name}` }));
  const active = Array.from(sp.entries()).filter(([k, v]) => !["page", "who"].includes(k) && !(k === "assigned" && v === "me" && isRep)).length > 0;
  const nAdvanced = ADVANCED.filter((k) => sp.get(k)).length;
  const [more, setMore] = useState(false);
  const month = new Date().toISOString().slice(0, 7);
  const views = quickViews(lang === "it" ? "it" : "en", month, isRep);
  const isOn = (v: { set: Record<string, string> }) => Object.entries(v.set).every(([k, val]) => sp.get(k) === val);
  const toggleView = (v: { set: Record<string, string> }) => {
    const p = new URLSearchParams(sp.toString());
    const on = isOn(v);
    for (const [k, val] of Object.entries(v.set)) { if (on) p.delete(k); else p.set(k, val); }
    // A rep leaving their territory view goes to all states (an empty list would bring them back to it).
    if (on && isRep && "assigned" in v.set) p.set("assigned", "all");
    p.delete("page");
    router.replace(`${path}?${p.toString()}`);
  };

  return (
    <div className="space-y-2">
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder={`${t.filters}: ${t.name}, ${t.company}, ${t.email}…`}
        className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm placeholder:text-stone-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100 sm:max-w-sm"
      />
      <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 sm:flex-wrap sm:overflow-visible">
        {views.map((v) => (
          <button key={v.key} type="button" onClick={() => toggleView(v)} className={clsx("shrink-0 rounded-full border px-3 py-1.5 text-xs", isOn(v) ? "border-brand-600 bg-brand-600 font-medium text-white" : "border-line bg-white text-stone-700 hover:border-stone-300")}>{v.label}</button>
        ))}
        <button type="button" onClick={() => setMore((m) => !m)} className={clsx("shrink-0 rounded-full border px-3 py-1.5 text-xs font-medium", more || nAdvanced ? "border-brand-600 text-brand-700" : "border-dashed border-stone-300 text-muted")}>
          {lang === "it" ? "Más filtros" : "More filters"}{nAdvanced ? ` (${nAdvanced})` : ""}
        </button>
        {(active || q) && (
          // Back to the page's normal view: a rep lands on their territory again.
          <ClearFilters lang={lang} onClick={() => { setQ(""); setMore(false); router.replace(path); }} />
        )}
      </div>
      {(more || nAdvanced > 0) && <div className="flex flex-wrap gap-1.5 rounded-xl bg-stone-50 p-2">
        <FilterSelect name="sort" label={lang === "it" ? "Ordenar: recientes" : "Sort: recent"} value={sp.get("sort") ?? ""} onChange={set} options={[{ value: "name", label: lang === "it" ? "Ordenar: nombre" : "Sort: name" }, { value: "next", label: lang === "it" ? "Ordenar: próximo paso" : "Sort: next step" }, { value: "last_contact", label: lang === "it" ? "Ordenar: más descuidados" : "Sort: longest without contact" }]} />
        {shows.length > 0 && <FilterSelect name="show" label={lang === "it" ? "Feria" : "Trade show"} value={sp.get("show") ?? ""} onChange={set} options={shows.map((s) => ({ value: s.id, label: s.name }))} />}
        <FilterSelect name="country" label={lang === "it" ? "País" : "Country"} value={sp.get("country") ?? ""} onChange={set} options={[{ value: "PE", label: lang === "it" ? "Perú" : "United States" }, { value: "abroad", label: lang === "it" ? "Fuera de Perú" : "Outside the US" }, ...["IT", "ES", "MX", "CA", "FR", "DE", "PT", "GB"].map((c) => ({ value: c, label: new Intl.DisplayNames([lang === "it" ? "it" : "en"], { type: "region" }).of(c) ?? c }))]} />
        <FilterSelect name="assigned" label={lang === "it" ? "Asignado a" : "Assigned to"} value={sp.get("assigned") ?? ""} onChange={set} options={[...(isRep ? [{ value: "me", label: t.me }] : []), ...reps.map((o) => ({ value: o.id, label: o.full_name })), { value: "none", label: lang === "it" ? "Sin asignar" : "Unassigned" }]} />
        <FilterSelect name="owner" label={lang === "it" ? "Agregado por" : "Added by"} value={sp.get("owner") ?? ""} onChange={set} options={[{ value: "me", label: t.me }, ...owners.map((o) => ({ value: o.id, label: o.full_name }))]} />
        <FilterSelect name="channel" label={t.channel} value={sp.get("channel") ?? ""} onChange={set} options={pl(CHANNELS)} />
        <FilterSelect name="status" label={t.status} value={sp.get("status") ?? ""} onChange={set} options={pl(CONTACT_STATUSES)} />
        <FilterSelect name="rel" label={t.relationship} value={sp.get("rel") ?? ""} onChange={set} options={pl(RELATIONSHIPS)} />
        <FilterSelect name="region" label={t.region} value={region} onChange={set} options={REGIONS.map((r) => ({ value: r, label: r }))} />
        <FilterSelect name="province" label={t.province} value={sp.get("province") ?? ""} onChange={set} options={provinces} />
        <FilterSelect name="next" label={t.nextStep} value={sp.get("next") ?? ""} onChange={set} options={[{ value: "overdue", label: t.overdueStep }, { value: "week", label: t.thisWeek }, { value: "none", label: t.noneSet }]} />
        <FilterSelect name="stale" label={t.lastContact} value={sp.get("stale") ?? ""} onChange={set} options={[{ value: "30", label: t.noContact30 }, { value: "60", label: t.noContact60 }, { value: "90", label: t.noContact90 }]} />
        <FilterSelect name="email" label={t.emailHealth} value={sp.get("email") ?? ""} onChange={set} options={[...pl(EMAIL_STATUSES), { value: "bad", label: lang === "it" ? "No válidos o rebotados" : "Invalid or bounced" }, { value: "missing", label: lang === "it" ? "Falta" : "Missing" }]} />
      </div>}
    </div>
  );
}
