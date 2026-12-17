"use client";

import { useRouter } from "next/navigation";
import { CalendarSearch } from "lucide-react";

/** Jump to any week: pick a day, the log opens on the week that holds it. */
export function WeekJump({ value, rep, label, base = "/log" }: { value: string; rep?: string; label: string; base?: string }) {
  const router = useRouter();
  return (
    <label className="relative inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-2.5 py-1.5 text-sm text-muted hover:bg-stone-50" title={label}>
      <CalendarSearch size={15} />
      <span className="hidden sm:inline">{label}</span>
      <input
        type="date"
        value={value}
        aria-label={label}
        onChange={(e) => { if (e.target.value) router.push(`${base}${base.includes("?") ? "&" : "?"}week=${e.target.value}${rep ? `&rep=${rep}` : ""}${base.startsWith("/?") || base === "/" ? "#week" : ""}`); }}
        onClick={(e) => { try { e.currentTarget.showPicker?.(); } catch {} }}
        className="absolute inset-0 cursor-pointer opacity-0"
      />
    </label>
  );
}
