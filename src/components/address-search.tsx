"use client";

import { useEffect, useId, useRef, useState, type ComponentProps } from "react";
import clsx from "clsx";
import { MapPin, X } from "lucide-react";
import { addressQueries, addressSearchUrl, parseAddressHits, shorterQuery, type AddrHit, type AddrMode } from "@/lib/place";

/**
 * An address box that suggests real addresses while you type, like Google's checkout
 * forms, for free (OpenStreetMap, no key, no billing). Picking one hands back street,
 * city, state, ZIP and country so the form fills its other boxes at once.
 *
 * mode "street": the street box of an address. mode "city": a town box.
 * Works controlled (value + onChange) or inside a plain form (name + defaultValue).
 */
export function AddressSearch({ value, defaultValue, onChange, onPick, mode = "street", lang, near, className, inputClassName, ...rest }: {
  value?: string; defaultValue?: string; onChange?: (v: string) => void; onPick: (hit: AddrHit, input: HTMLInputElement | null) => void;
  mode?: AddrMode; lang: "en" | "it"; near?: { lat: number; lon: number } | null; className?: string; inputClassName?: string;
} & Omit<ComponentProps<"input">, "value" | "defaultValue" | "onChange" | "className">) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [hits, setHits] = useState<AddrHit[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [idx, setIdx] = useState(-1);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seq = useRef(0);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();

  useEffect(() => {
    const off = (e: MouseEvent | TouchEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", off); document.addEventListener("touchstart", off);
    return () => { document.removeEventListener("mousedown", off); document.removeEventListener("touchstart", off); if (timer.current) clearTimeout(timer.current); };
  }, []);

  const lookup = (v: string) => {
    if (timer.current) clearTimeout(timer.current);
    const q = v.trim();
    const n = ++seq.current;
    if (q.length < 3) { setHits([]); setBusy(false); return; }
    setBusy(true);
    timer.current = setTimeout(async () => {
      const ask = (text: string) => Promise.all(addressQueries(text, mode).map((x) =>
        fetch(addressSearchUrl(x, mode, lang, near)).then((res) => (res.ok ? res.json() : null)).then((j) => (j?.features ?? []) as unknown[]).catch(() => [] as unknown[]),
      )).then((all) => all.flat());
      let feats = await ask(q);
      const shorter = shorterQuery(q);
      if (!feats.length && shorter.length >= 3 && n === seq.current) feats = await ask(shorter); // e.g. "Katy TX" -> "Katy"
      const r = parseAddressHits({ features: feats }, q, mode);
      if (n !== seq.current) return; // a newer search is on its way
      setHits(r); setBusy(false); setIdx(-1);
    }, 350); // a short pause between keys keeps us inside the free service's fair use
  };

  const pick = (h: AddrHit) => {
    const text = mode === "street" ? h.street : h.city;
    if (value === undefined && input.current) input.current.value = text; // a plain form box
    onChange?.(text);
    try { onPick(h, input.current); } catch { /* never break the form over a suggestion */ }
    seq.current++; setOpen(false); setHits([]); setBusy(false);
  };

  const showList = open && (hits.length > 0 || busy);

  return (
    <div ref={box} className={clsx("relative", className)}>
      <input
        {...rest}
        ref={input}
        {...(value !== undefined ? { value } : { defaultValue })}
        onChange={(e) => { onChange?.(e.target.value); setOpen(true); lookup(e.target.value); }}
        onFocus={(e) => { setOpen(true); rest.onFocus?.(e); }}
        onKeyDown={(e) => {
          if (showList && hits.length) {
            if (e.key === "ArrowDown") { e.preventDefault(); setIdx((i) => Math.min(hits.length - 1, i + 1)); return; }
            if (e.key === "ArrowUp") { e.preventDefault(); setIdx((i) => Math.max(0, i - 1)); return; }
            if (e.key === "Enter" && idx >= 0) { e.preventDefault(); pick(hits[idx]); return; }
          }
          if (e.key === "Escape" && showList) { e.preventDefault(); setOpen(false); return; }
          rest.onKeyDown?.(e);
        }}
        autoComplete="off"
        role="combobox"
        aria-autocomplete="list"
        aria-controls={listId}
        aria-expanded={showList}
        className={clsx("w-full rounded-lg border border-line bg-white px-3 py-2 text-base placeholder:text-stone-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100 sm:text-sm", inputClassName)}
      />
      {showList && (
        <div className="absolute left-0 z-40 mt-1 w-full min-w-[16rem] overflow-hidden rounded-xl border border-line bg-white shadow-lg sm:min-w-[22rem]">
          <div className="flex items-center justify-between border-b border-line px-3 py-1.5 text-[11px] text-muted">
            <span>{L("Suggestions", "Sugerencias")} © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer" className="underline">OpenStreetMap</a></span>
            <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => setOpen(false)} aria-label={L("Close suggestions", "Cerrar sugerencias")} className="rounded p-0.5 hover:bg-stone-100"><X size={13} /></button>
          </div>
          <ul id={listId} role="listbox" className="max-h-64 overflow-auto py-1">
            {hits.map((h, i) => (
              <li key={`${h.label}|${h.detail}`}>
                <button type="button" role="option" aria-selected={i === idx} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(h)}
                  className={clsx("flex w-full items-start gap-2 px-3 py-2 text-left text-sm", i === idx ? "bg-brand-50" : "hover:bg-stone-50")}>
                  <MapPin size={14} className="mt-0.5 shrink-0 text-muted" />
                  <span className="min-w-0"><span className="font-semibold text-ink">{h.label}</span> <span className="text-muted">{h.detail}</span></span>
                </button>
              </li>
            ))}
            {busy && !hits.length && <li className="px-3 py-2 text-xs text-muted">{L("Searching addresses…", "Buscando direcciones…")}</li>}
          </ul>
          <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => setOpen(false)} className="block w-full border-t border-line px-3 py-1.5 text-left text-xs text-muted hover:bg-stone-50">
            {L("Enter address manually", "Ingresa la dirección a mano")}
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Fill other boxes of the same form (by name) from a picked address, the way a person
 * would: React-controlled boxes see the change too. Only boxes that exist are touched.
 */
export function fillFormFields(from: HTMLElement | null, values: Record<string, string | undefined>) {
  const form = from?.closest("form");
  if (!form) return;
  for (const [name, v] of Object.entries(values)) {
    if (v === undefined) continue;
    const el = form.elements.namedItem(name);
    if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement)) continue;
    if (el instanceof HTMLSelectElement && v && !Array.from(el.options).some((o) => o.value === v)) continue; // a value the list doesn't have
    const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, v);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }
}
