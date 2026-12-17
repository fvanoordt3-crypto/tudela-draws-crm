"use client";

import clsx from "clsx";
import { Flame, Snowflake, Thermometer } from "lucide-react";
import { DEAL_TEMPERATURES } from "@/lib/picklists";

// Deal temperature (Hot / Mild / Cold) has its own icons and colours so it never looks like a
// contact's relationship chips (Cold / Warm / Hot / Champion, plain brand chips without icons).
export const TEMP_STYLE: Record<string, { Icon: typeof Flame; on: string; text: string }> = {
  hot: { Icon: Flame, on: "border-red-500 bg-red-500 text-white", text: "text-red-600" },
  mild: { Icon: Thermometer, on: "border-amber-500 bg-amber-500 text-white", text: "text-amber-600" },
  cold: { Icon: Snowflake, on: "border-sky-500 bg-sky-500 text-white", text: "text-sky-600" },
};

/** Read-only badge, e.g. on a deal line elsewhere. */
export function TempBadge({ value, lang }: { value: string | null | undefined; lang: "it" | "en" }) {
  const opt = DEAL_TEMPERATURES.find((t) => t.value === value);
  if (!opt) return null;
  const st = TEMP_STYLE[opt.value];
  return (
    <span className={clsx("inline-flex items-center gap-0.5 text-[11px] font-medium", st.text)} title={lang === "it" ? "Temperatura del negocio" : "Deal temperature"}>
      <st.Icon size={12} /> {opt[lang]}
    </span>
  );
}

/** One-tap Hot / Mild / Cold on a deal card. Tapping the chosen one clears it. */
export function TempPicker({ value, lang, disabled, onPick }: { value: string | null | undefined; lang: "it" | "en"; disabled?: boolean; onPick: (v: string | null) => void }) {
  return (
    <div className="flex items-center gap-1" role="group" aria-label={lang === "it" ? "Temperatura del negocio" : "Deal temperature"}>
      {DEAL_TEMPERATURES.map((t) => {
        const st = TEMP_STYLE[t.value];
        const on = value === t.value;
        return (
          <button key={t.value} type="button" disabled={disabled} title={`${lang === "it" ? "Temperatura del negocio" : "Deal temperature"}: ${t[lang]}. ${t.hint[lang]}`}
            onClick={() => onPick(on ? null : t.value)}
            className={clsx("inline-flex items-center gap-0.5 rounded-md border px-1.5 py-0.5 text-[10px] leading-none",
              on ? st.on : clsx("border-line bg-white hover:bg-stone-50", st.text), disabled && !on && "opacity-40")}>
            <st.Icon size={11} />{on && <span>{t[lang]}</span>}
          </button>
        );
      })}
    </div>
  );
}
