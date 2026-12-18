"use client";

import Link from "@/components/link";
import { useEffect, useState } from "react";
import { AlertTriangle, Building2, RefreshCw, Users } from "lucide-react";
import { companySnapshot } from "@/app/actions/contacts";
import type { CompanySummary } from "@/lib/company-summary";
import { CHANNELS, CONTACT_STATUSES, label } from "@/lib/picklists";
import { stageInfo } from "@/lib/deals";
import { daysAgo, fmtDate } from "@/lib/dates";
import { useT } from "@/components/i18n-provider";

const usd = (n: number) => new Intl.NumberFormat("es-PE", { style: "currency", currency: "PEN", maximumFractionDigits: 0 }).format(n);
const ACCOUNT: Record<string, { en: string; it: string; tone: string }> = {
  customer: { en: "Client", it: "Cliente", tone: "bg-emerald-50 text-emerald-800" },
  prospect: { en: "Prospect", it: "Prospecto", tone: "bg-sky-50 text-sky-800" },
  partner: { en: "Partner", it: "Aliado", tone: "bg-violet-50 text-violet-800" },
  former_customer: { en: "Former client", it: "Ex cliente", tone: "bg-stone-100 text-stone-700" },
  supplier: { en: "Supplier", it: "Proveedor", tone: "bg-stone-100 text-stone-700" },
};

/**
 * What we already know about a company, shown the moment a rep picks it while
 * adding a person: who else we know there, who owns it, orders and deals.
 */
export function CompanySnapshot({ companyId }: { companyId: string }) {
  const { lang } = useT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [s, setS] = useState<CompanySummary | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    setS(undefined);
    companySnapshot(companyId).then((x) => live && setS(x)).catch(() => live && setS(null));
    return () => { live = false; };
  }, [companyId]);

  if (s === undefined) return <div className="h-24 animate-pulse rounded-xl bg-stone-100" aria-label={L("Loading company", "Cargando la empresa")} />;
  if (!s) return null;
  const acct = ACCOUNT[s.account_type] ?? ACCOUNT.prospect;
  const since = daysAgo(s.lastContact);
  const statusLine = CONTACT_STATUSES.filter((o) => s.byStatus[o.value]).map((o) => `${s.byStatus[o.value]} ${o[lang].toLowerCase()}`).join(" · ");

  return (
    <div className="space-y-2.5 rounded-xl border border-line bg-stone-50/70 p-3 text-sm">
      <div className="flex flex-wrap items-center gap-1.5">
        <Building2 size={15} className="text-stone-400" />
        <Link href={`/companies/${s.id}`} target="_blank" className="font-medium hover:text-brand-700">{s.name}</Link>
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${acct.tone}`}>{acct[lang]}</span>
        {s.channel && <span className="rounded-full bg-white px-2 py-0.5 text-[11px] text-stone-600 ring-1 ring-line">{label(CHANNELS, s.channel, lang)}</span>}
        {s.owner_name && <span className="text-xs text-muted">{L("Account owner", "Responsable")}: {s.owner_name}</span>}
      </div>

      <dl className="grid grid-cols-3 gap-2 text-center">
        <div className="rounded-lg bg-white px-2 py-1.5 ring-1 ring-line">
          <dt className="text-[11px] text-muted">{L("People", "Personas")}</dt>
          <dd className="tabular font-semibold">{s.people.length}</dd>
        </div>
        <div className="rounded-lg bg-white px-2 py-1.5 ring-1 ring-line">
          <dt className="text-[11px] text-muted">{L("Orders, 90 days", "Pedidos, 90 d")}</dt>
          <dd className="tabular font-semibold">{s.orders90}</dd>
        </div>
        <div className="rounded-lg bg-white px-2 py-1.5 ring-1 ring-line">
          <dt className="text-[11px] text-muted">{L("Open deals", "Negocios")}</dt>
          <dd className="tabular font-semibold">{s.openDeals ? usd(s.openValue) : "0"}</dd>
        </div>
      </dl>

      <p className="text-xs text-muted">
        {statusLine || L("Nobody known here yet. This person will be the first.", "Nadie aún. Esta persona será la primera.")}
        {since !== null && <> · {L("last contact", "último contacto")} {since === 0 ? L("today", "hoy") : L(`${since} days ago`, `hace ${since} días`)}</>}
      </p>

      {s.people.length > 0 && (
        <ul className="space-y-1">
          {s.people.slice(0, 4).map((p) => (
            <li key={p.id} className="flex items-center gap-2 text-xs">
              <Users size={12} className="shrink-0 text-stone-400" />
              <Link href={`/contacts/${p.id}`} target="_blank" className="font-medium hover:text-brand-700">{p.full_name}</Link>
              <span className="min-w-0 flex-1 truncate text-muted">{[p.job_title, label(CONTACT_STATUSES, p.status, lang), p.owner_name].filter(Boolean).join(" · ")}</span>
            </li>
          ))}
          {s.people.length > 4 && <li className="text-xs text-muted">+{s.people.length - 4} {L("more", "otros")}</li>}
        </ul>
      )}

      {s.deals.filter((d) => stageInfo(d.stage).open).slice(0, 2).map((d) => (
        <p key={d.id} className="text-xs"><span className="font-medium">{d.name}</span> <span className="text-muted">· {stageInfo(d.stage)[lang]}{d.value ? ` · ${usd(d.value)}` : ""}</span></p>
      ))}

      {s.reorder && (
        <p className={`flex items-center gap-1.5 text-xs ${s.reorder.dueIn <= 0 ? "text-amber-800" : "text-muted"}`}>
          <RefreshCw size={12} /> {L(`Orders about every ${s.reorder.every} days, last on ${fmtDate(s.reorder.last, lang)}`, `Compra cada ~${s.reorder.every} días, último el ${fmtDate(s.reorder.last, lang)}`)}{s.reorder.dueIn <= 0 ? L(": reorder due", ": recompra esperada") : ""}
        </p>
      )}
      {s.people.length > 0 && !s.hasDecisionMaker && (
        <p className="flex items-center gap-1.5 text-xs text-amber-800"><AlertTriangle size={12} /> {L("No decision maker known at this company yet.", "Ningún decisor conocido en esta empresa.")}</p>
      )}
    </div>
  );
}
