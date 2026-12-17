"use client";

import { useState, useTransition } from "react";
import { setCompanyTier } from "@/app/actions/keep-in-touch";
import { TIERS, TIER_DAYS, TIER_LABEL, type Tier } from "@/lib/keep-in-touch";

const TONE: Record<Tier, string> = {
  a: "bg-emerald-600 text-white border-emerald-600",
  b: "bg-amber-500 text-white border-amber-500",
  c: "bg-stone-500 text-white border-stone-500",
  d: "bg-sky-600 text-white border-sky-600",
};

/**
 * One-tap tier: A (every 30 days), B (60), C (90), D (120, about 3 times a year). Tap the chosen one again to clear it.
 * `compact` = small chips for list rows (My day); otherwise a labelled control for the account page.
 */
export function TierPicker({ id, tier, lang, canEdit = true, compact = false }: { id: string; tier: string | null; lang: string; canEdit?: boolean; compact?: boolean }) {
  const it = lang === "it";
  const [value, setValue] = useState<Tier | null>((tier as Tier | null) ?? null);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const pick = (t: Tier) => {
    const next = value === t ? null : t;
    const prev = value;
    setValue(next);
    setErr(null);
    start(async () => {
      const r = await setCompanyTier(id, next);
      if (r?.error) { setValue(prev); setErr(r.error); }
    });
  };
  const hint = value ? TIER_LABEL[value].hint[it ? "it" : "en"] : it ? "Sin nivel: recordatorio cada 30 días" : "No tier: reminder every 30 days";
  return (
    <span className="inline-flex items-center gap-1.5" title={hint}>
      {!compact && <span className="text-xs text-muted">{it ? "Nivel" : "Tier"}:</span>}
      <span className={`inline-flex overflow-hidden rounded-full border border-line bg-white ${pending ? "opacity-60" : ""}`} role="group" aria-label={it ? "Nivel del cliente" : "Account tier"}>
        {TIERS.map((t) => (
          <button
            key={t}
            type="button"
            disabled={!canEdit || pending}
            onClick={() => pick(t)}
            aria-pressed={value === t}
            title={TIER_LABEL[t].hint[it ? "it" : "en"]}
            className={`${compact ? "px-1.5 py-0 text-[11px]" : "px-2.5 py-0.5 text-xs"} border-l first:border-l-0 font-semibold transition ${value === t ? TONE[t] : "border-line text-stone-500 hover:bg-stone-50"} disabled:cursor-default`}
          >
            {t.toUpperCase()}
          </button>
        ))}
      </span>
      {!compact && <span className="text-xs text-muted">{value ? (it ? `cada ${TIER_DAYS[value]} d` : `every ${TIER_DAYS[value]} days`) : it ? "cada 30 d (sin nivel)" : "every 30 days (no tier)"}</span>}
      {err && <span className="text-xs text-red-700">{err}</span>}
    </span>
  );
}
