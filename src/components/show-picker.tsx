"use client";

import { useId, useMemo, useState } from "react";
import clsx from "clsx";
import { CalendarDays, Search, X } from "lucide-react";
import { useT } from "@/components/i18n-provider";
import { editionLabel } from "@/lib/show-series";
import { localDay, rankShows, showDates, whenTag, isOn, daysAway, type PickShow } from "@/lib/show-pick";

/**
 * "Met at a show?": a picked show shows as one big line with an ✕; with none picked, a box
 * where the rep types a few letters (typos are fine) and taps the show. Today's show, if
 * any, is picked by the parent; a show from the last or next few days is offered as one tap.
 */
export function ShowPicker({ shows, value, onChange, other }: {
  shows: PickShow[];
  value: string;
  onChange: (id: string) => void;
  /** Extra last line, e.g. "Not in the list…" on imports. */
  other?: { value: string; label: string };
}) {
  const { lang } = useT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const today = localDay();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const listId = useId();
  const list = useMemo(() => rankShows(shows, q, today, 8), [shows, q, today]);
  const picked = shows.find((s) => s.id === value);
  const pick = (id: string) => { onChange(id); setQ(""); setOpen(false); };

  if (picked) {
    const tag = whenTag(picked, today, lang);
    return (
      <div className="flex items-center gap-2 rounded-lg border border-brand-500/40 bg-brand-50 px-3 py-2">
        <CalendarDays size={18} className="shrink-0 text-brand-700" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-brand-700">{editionLabel(picked)}</span>
          <span className="block text-xs text-muted">{showDates(picked, lang)}{tag && ` · ${tag}`}</span>
        </span>
        <button type="button" onClick={() => onChange("")} className="flex shrink-0 items-center gap-1 rounded-full border border-line bg-white px-3 py-1.5 text-xs font-medium hover:bg-stone-50" aria-label={L("Not met at a show", "No lo conocí en una feria")}>
          <X size={14} /> {L("No", "No")}
        </button>
      </div>
    );
  }
  if (other && value === other.value) {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-line bg-white px-3 py-2 text-sm">
        <span className="flex-1">{other.label}</span>
        <button type="button" onClick={() => onChange("")} className="rounded-full border border-line px-3 py-1 text-xs"><X size={14} /></button>
      </div>
    );
  }

  // One-tap offer when nothing is picked: a show from the last 3 days or the next one (rep typing up last night's cards).
  const nearby = !q && !open ? list.find((s) => !isOn(s, today) && daysAway(s, today) <= 3) : undefined;
  return (
    <div className="relative">
      <div className="relative">
        <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
        <input
          value={q}
          onChange={(e) => { setQ(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={(e) => { if (e.key === "Enter" && open && list[0]) { e.preventDefault(); pick(list[0].id); } if (e.key === "Escape") setOpen(false); }}
          placeholder={L("No · type a show name to pick one", "No · escribe el nombre de la feria")}
          className="w-full rounded-lg border border-line bg-white py-2 pl-9 pr-3 text-base placeholder:text-stone-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100 sm:text-sm"
          role="combobox" aria-controls={listId} aria-expanded={open} aria-autocomplete="list"
        />
      </div>
      {nearby && (
        <button type="button" onClick={() => pick(nearby.id)} className="mt-1.5 flex items-center gap-1.5 rounded-full border border-brand-500/40 bg-brand-50 px-3 py-1.5 text-xs font-medium text-brand-700 hover:bg-brand-100">
          <CalendarDays size={14} /> {editionLabel(nearby)} · {whenTag(nearby, today, lang)}
        </button>
      )}
      {open && (
        <ul id={listId} role="listbox" className="absolute z-20 mt-1 max-h-72 w-full overflow-auto rounded-lg border border-line bg-white py-1 shadow-lg">
          {list.map((s) => {
            const tag = whenTag(s, today, lang);
            return (
              <li key={s.id}>
                {/* onMouseDown so the tap lands before the box loses focus and closes the list. */}
                <button type="button" onMouseDown={(e) => { e.preventDefault(); pick(s.id); }} className="flex w-full items-center gap-2 px-3 py-2.5 text-left hover:bg-stone-50">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{editionLabel(s)}</span>
                    <span className="block text-xs text-muted">{showDates(s, lang)}{s.city ? ` · ${s.city}` : ""}</span>
                  </span>
                  {tag && <span className={clsx("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold", isOn(s, today) ? "bg-brand-600 text-white" : "bg-stone-100 text-stone-600")}>{tag}</span>}
                </button>
              </li>
            );
          })}
          {!list.length && <li className="px-3 py-2.5 text-sm text-muted">{L("No show with that name.", "Ninguna feria con este nombre.")}</li>}
          {other && (
            <li><button type="button" onMouseDown={(e) => { e.preventDefault(); onChange(other.value); setQ(""); setOpen(false); }} className="w-full border-t border-line px-3 py-2.5 text-left text-sm text-brand-700 hover:bg-stone-50">{other.label}</button></li>
          )}
        </ul>
      )}
    </div>
  );
}
