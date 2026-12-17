"use client";

import { useEffect, useState, useTransition } from "react";
import { Briefcase, ChevronDown, Clock3, FileText, Package, Phone, Users } from "lucide-react";
import Link from "@/components/link";
import { walkInBrief } from "@/app/actions/walk-in";
import { openAccountFile } from "@/app/actions/account-files";
import type { WalkInBrief } from "@/lib/walk-in";
import { ACTIVITY_OUTCOMES, ACTIVITY_TYPES, BUYING_ROLES, RELATIONSHIPS, label } from "@/lib/picklists";
import { stageInfo } from "@/lib/deals";
import { agoLabel, daysAgo } from "@/lib/dates";
import { kindLabel } from "@/lib/account-files";

type Lang = "en" | "it";
const usd = (n: number) => new Intl.NumberFormat("es-PE", { style: "currency", currency: "PEN", maximumFractionDigits: 0 }).format(n);

/**
 * "Before you walk in" (benchmark idea 7, 14 Dec): on a meeting or visit, everything to read in the car park:
 * last touches, open deals, samples sent, who's who at the account and its latest files.
 * joe 15 Dec: too much right before a call. Now folded by default to one line (last touch, open deal, sample);
 * one tap opens the full brief, and the choice is remembered. Samples are listed once, not also as touches.
 */
export function WalkInCard({ companyId, contactIds, lang }: { companyId?: string | null; contactIds?: string[]; lang: Lang }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const key = `${companyId ?? ""}|${(contactIds ?? []).join(",")}`;
  const [b, setB] = useState<WalkInBrief | null | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState("");
  const [, start] = useTransition();

  useEffect(() => {
    try { if (localStorage.getItem("walkin.open") === "1") setOpen(true); } catch { /* private mode */ }
  }, []);
  useEffect(() => {
    let live = true;
    setB(undefined);
    walkInBrief({ companyId, contactIds }).then((x) => live && setB(x)).catch(() => live && setB(null));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (!companyId && !contactIds?.length) return null;
  if (b === null) return null;
  const toggle = () => {
    setOpen((o) => {
      try { localStorage.setItem("walkin.open", o ? "0" : "1"); } catch { /* ignore */ }
      return !o;
    });
  };
  const ago = (iso: string) => { const d = daysAgo(iso); return d === null ? "" : agoLabel(d, lang); };
  const openFile = (path: string) => start(async () => {
    setMsg("");
    const w = window.open("about:blank", "_blank"); // phones block pop-ups opened after a wait
    const r = await openAccountFile(path);
    if (!r.url) { w?.close(); setMsg(r.error ?? ""); return; }
    if (w) w.location.href = r.url; else window.location.href = r.url;
  });
  // The folded line: what to know in two seconds.
  const gist = (x: WalkInBrief) => {
    const t = x.touches[0], d = x.deals[0], sm = x.samples[0];
    const parts = [
      t ? `${L("Last", "Último")}: ${label(ACTIVITY_TYPES, t.type, lang)} ${ago(t.at)}` : L("First contact", "Primer contacto"),
      d ? `${d.name} · ${stageInfo(d.stage)[lang]}${d.value ? ` ${usd(d.value)}` : ""}${x.deals.length > 1 ? ` (+${x.deals.length - 1})` : ""}` : null,
      sm ? `${L("Sample", "Muestra")} ${ago(sm.at)}` : null,
    ];
    return parts.filter(Boolean).join(" · ");
  };
  const H = ({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) => (
    <p className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-amber-900/70">{icon}{children}</p>
  );

  return (
    <section className="rounded-xl border border-amber-200 bg-amber-50/60 text-sm" aria-label={L("Before you walk in", "Antes de entrar")}>
      <button type="button" onClick={toggle} aria-expanded={open} className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left">
        <span className="min-w-0">
          <span className="block font-semibold text-amber-950">
            {L("Before you walk in", "Antes de entrar")}
            {b?.company && <span className="ml-1.5 font-normal text-amber-900/70">· {b.company.name}</span>}
          </span>
          {!open && b && <span className="block truncate text-xs text-stone-700">{gist(b)}</span>}
        </span>
        <ChevronDown size={16} className={`shrink-0 text-amber-900/60 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (b === undefined ? (
        <div className="space-y-2 px-3 pb-3" aria-label={L("Loading", "Cargando")}>
          <div className="h-3 w-3/4 animate-pulse rounded bg-amber-100" /><div className="h-3 w-1/2 animate-pulse rounded bg-amber-100" /><div className="h-3 w-2/3 animate-pulse rounded bg-amber-100" />
        </div>
      ) : (
        <div className="space-y-3 border-t border-amber-200/70 px-3 py-2.5">
          <div>
            <H icon={<Clock3 size={12} />}>{L("Last touches", "Últimos contactos")}</H>
            {b.touches.length ? (
              <ul className="space-y-1">
                {b.touches.map((t) => (
                  <li key={t.id} className="text-[13px] leading-snug">
                    <span className="font-medium">{label(ACTIVITY_TYPES, t.type, lang)}</span>
                    {t.outcome && <span className="text-stone-600"> · {label(ACTIVITY_OUTCOMES, t.outcome, lang)}</span>}
                    <span className="text-muted"> · {ago(t.at)}{t.by ? ` · ${t.by}` : ""}{t.who ? ` → ${t.who}` : ""}</span>
                    {t.text && <span className="block truncate text-stone-700" title={t.text}>{t.text}</span>}
                  </li>
                ))}
              </ul>
            ) : <p className="text-[13px] text-stone-600">{L("No contact logged yet: this is the first touch.", "Ningún contacto registrado: es el primero.")}</p>}
          </div>

          {b.deals.length > 0 && (
            <div>
              <H icon={<Briefcase size={12} />}>{L("Open deals", "Negocios abiertos")}</H>
              <ul className="space-y-1">
                {b.deals.slice(0, 3).map((d) => (
                  <li key={d.id} className="text-[13px] leading-snug">
                    <Link href={`/deals?deal=${d.id}`} className="font-medium text-brand-700">{d.name}</Link>
                    <span className="text-muted"> · {stageInfo(d.stage)[lang]}{d.value ? ` · ${usd(d.value)}` : ""}</span>
                    {d.nextStep && <span className="block text-stone-700">{L("Next step", "Próximo paso")}: {d.nextStep}</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {b.samples.length > 0 && (
            <div>
              <H icon={<Package size={12} />}>{L("Samples sent", "Muestras enviadas")}</H>
              <ul className="space-y-1">
                {b.samples.map((s) => (
                  <li key={s.id} className="text-[13px] leading-snug">
                    <span className="font-medium">{ago(s.at)}</span>{s.who && <span className="text-muted"> · {s.who}</span>}
                    {s.text && <span className="block truncate text-stone-700" title={s.text}>{s.text}</span>}
                  </li>
                ))}
              </ul>
              <p className="mt-0.5 text-[11px] text-amber-900/70">{L("Ask how the tasting went.", "Pregunta cómo les fue con la muestra.")}</p>
            </div>
          )}

          {b.people.length > 0 && (
            <div>
              <H icon={<Users size={12} />}>{L("Who's who", "Quién es quién")}</H>
              <ul className="space-y-1">
                {b.people.map((p) => (
                  <li key={p.id} className="flex items-start gap-2 text-[13px] leading-snug">
                    <span className="min-w-0 flex-1">
                      <Link href={`/contacts/${p.id}`} className="font-medium text-brand-700">{p.name}</Link>
                      {p.guest && <span className="ml-1 rounded bg-brand-50 px-1 text-[10px] font-medium text-brand-800">{L("in this meeting", "en esta reunión")}</span>}
                      <span className="block text-muted">
                        {[p.title, label(BUYING_ROLES, p.role, lang), label(RELATIONSHIPS, p.relationship, lang), p.lastContact ? `${L("last contact", "último contacto")} ${ago(p.lastContact)}` : null].filter(Boolean).join(" · ") || L("No role noted yet", "Cargo aún no indicado")}
                      </span>
                    </span>
                    {p.phone && <a href={`tel:${p.phone.replace(/[^\d+]/g, "")}`} aria-label={L(`Call ${p.name}`, `Llamar a ${p.name}`)} className="shrink-0 rounded-lg p-1.5 text-brand-700 hover:bg-white"><Phone size={14} /></a>}
                  </li>
                ))}
              </ul>
              {b.company && !b.people.some((p) => p.role === "decision_maker") && (
                <p className="mt-0.5 text-[11px] text-amber-900/80">{L("No decision maker known here yet: ask who signs off.", "Ningún decisor conocido: pregunta quién decide.")}</p>
              )}
            </div>
          )}

          {b.files.length > 0 && (
            <div>
              <H icon={<FileText size={12} />}>{L("Files", "Archivos")}</H>
              <ul className="space-y-0.5">
                {b.files.map((f) => (
                  <li key={f.id} className="text-[13px]">
                    <button type="button" onClick={() => openFile(f.path)} className="max-w-full truncate text-left font-medium text-brand-700 hover:underline">{f.name}</button>
                    <span className="text-muted"> · {kindLabel(f.kind, lang)} · {ago(f.at)}</span>
                  </li>
                ))}
              </ul>
              {msg && <p className="text-xs text-red-700">{msg}</p>}
            </div>
          )}

          {b.company && <Link href={`/companies/${b.company.id}`} className="inline-block text-xs font-medium text-brand-700">{L("Open the account", "Abrir la cuenta")} →</Link>}
        </div>
      ))}
    </section>
  );
}
