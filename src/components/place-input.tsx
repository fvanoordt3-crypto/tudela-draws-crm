"use client";

import { useEffect, useId, useRef, useState } from "react";
import clsx from "clsx";
import { Building2, MapPin, Navigation } from "lucide-react";
import { crmPlaces } from "@/app/actions/places";
import { mapsLink, parsePhoton, photonUrl, type PlaceHit } from "@/lib/place";
import { AddressOfferPrompt } from "@/components/address-offer";

/**
 * A "Where" box that finds real places while you type, like Google Maps, for free:
 * the accounts of the people you're meeting first (from the CRM), then shops, cafés and
 * street addresses from OpenStreetMap. The chosen place is saved as full text, so a tap
 * on it later opens Google Maps (the Maps app on a phone).
 */
export function PlaceInput({ value, onChange, onPick, placeholder, lang, contactIds, companyIds, near, compact, className, offerSave = true }: {
  value: string; onChange: (v: string) => void; onPick?: (v: string) => void; placeholder: string; lang: "en" | "it";
  contactIds?: string[]; companyIds?: (string | null)[]; near?: { lat: number; lon: number } | null; compact?: boolean; className?: string;
  /** ask "Save as this company's address?" when a street address is typed for an account without it (default on) */
  offerSave?: boolean;
}) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [open, setOpen] = useState(false);
  const [crm, setCrm] = useState<PlaceHit[]>([]);
  const [map, setMap] = useState<PlaceHit[]>([]);
  const [busy, setBusy] = useState(false);
  const [idx, setIdx] = useState(-1);
  // The settled place (picked from the list or left), for "Save as this company's address?".
  const [settled, setSettled] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seq = useRef(0);
  const box = useRef<HTMLDivElement>(null);
  const listId = useId();
  const ids = (contactIds ?? []).join(",");
  const cids = (companyIds ?? []).filter(Boolean).join(",");

  // The places of the people you're meeting, ready before you type.
  useEffect(() => {
    if (!ids && !cids) return;
    let live = true;
    crmPlaces({ contactIds: ids ? ids.split(",") : [], companyIds: cids ? cids.split(",") : [] }).then((r) => { if (live && !value.trim()) setCrm(r); }).catch(() => {});
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids, cids]);

  useEffect(() => {
    const off = (e: MouseEvent | TouchEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", off); document.addEventListener("touchstart", off);
    return () => { document.removeEventListener("mousedown", off); document.removeEventListener("touchstart", off); };
  }, []);

  const lookup = (v: string) => {
    if (timer.current) clearTimeout(timer.current);
    const q = v.trim();
    const n = ++seq.current;
    if (/^https?:\/\//i.test(q)) { setMap([]); return; }
    timer.current = setTimeout(async () => {
      setBusy(true);
      const [c, m] = await Promise.all([
        crmPlaces({ q, contactIds: ids ? ids.split(",") : [], companyIds: cids ? cids.split(",") : [] }).catch(() => [] as PlaceHit[]),
        q.length >= 3 ? fetch(photonUrl(q, near, lang)).then((r) => (r.ok ? r.json() : null)).then(parsePhoton).catch(() => [] as PlaceHit[]) : Promise.resolve([] as PlaceHit[]),
      ]);
      if (n !== seq.current) return; // a newer search is on its way
      const words = q.toLowerCase().split(/\s+/).filter(Boolean);
      setCrm(q.length < 2 ? c : c.filter((h) => words.every((w) => `${h.label} ${h.address}`.toLowerCase().includes(w)) || words.length === 0));
      setMap(m);
      setBusy(false);
      setIdx(-1);
    }, q.length < 3 ? 150 : 350); // a pause between keys, to stay well inside the free service's fair use
  };

  const list = [...crm, ...map.filter((m) => !crm.some((c) => c.value === m.value))];
  const pick = (h: PlaceHit) => { onChange(h.value); onPick?.(h.value); setSettled(h.value); setOpen(false); setMap([]); };
  const link = mapsLink(value);

  return (
    <div ref={box} className={className}>
      <div className="relative">
      <MapPin size={compact ? 13 : 14} className={clsx("pointer-events-none absolute top-1/2 -translate-y-1/2 text-muted", compact ? "left-2" : "left-3")} />
      <input
        value={value}
        onChange={(e) => { onChange(e.target.value); setOpen(true); lookup(e.target.value); }}
        onFocus={() => setOpen(true)}
        onBlur={(e) => { onPick?.(e.target.value); setSettled(e.target.value); }}
        onKeyDown={(e) => {
          if (!open || !list.length) return;
          if (e.key === "ArrowDown") { e.preventDefault(); setIdx((i) => Math.min(list.length - 1, i + 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setIdx((i) => Math.max(0, i - 1)); }
          else if (e.key === "Enter" && idx >= 0) { e.preventDefault(); pick(list[idx]); }
          else if (e.key === "Escape") setOpen(false);
        }}
        placeholder={placeholder}
        autoComplete="off"
        role="combobox"
        aria-controls={listId}
        aria-expanded={open && list.length > 0}
        className={clsx(
          "w-full border border-line bg-white placeholder:text-stone-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100",
          compact ? "rounded-md py-1 pl-7 pr-8 text-xs" : "rounded-lg py-2 pl-9 pr-10 text-base sm:text-sm",
        )}
      />
      {link && (
        <a href={link} target="_blank" rel="noopener noreferrer" title={L("Open in Google Maps", "Abrir en Google Maps")} aria-label={L("Open in Google Maps", "Abrir en Google Maps")}
          className={clsx("absolute top-1/2 -translate-y-1/2 rounded-md p-1 text-brand-700 hover:bg-brand-50", compact ? "right-1" : "right-2")}>
          <Navigation size={compact ? 13 : 15} />
        </a>
      )}
      {open && (list.length > 0 || busy) && (
        <ul id={listId} role="listbox" className="absolute z-30 mt-1 max-h-72 w-full overflow-auto rounded-xl border border-line bg-white py-1 shadow-lg">
          {list.map((h, i) => (
            <li key={h.source + h.value}>
              <button type="button" role="option" aria-selected={i === idx} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(h)}
                className={clsx("flex w-full items-start gap-2.5 px-3 py-2 text-left", i === idx ? "bg-brand-50" : "hover:bg-stone-50")}>
                {h.source === "crm" ? <Building2 size={15} className="mt-0.5 shrink-0 text-brand-600" /> : <MapPin size={15} className="mt-0.5 shrink-0 text-muted" />}
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-ink">{h.label}</span>
                  {h.address && <span className="block truncate text-xs text-muted">{h.address}</span>}
                </span>
                {h.source === "crm" && <span className="ml-auto shrink-0 rounded-full bg-brand-50 px-1.5 py-0.5 text-[10px] font-medium text-brand-700">CRM</span>}
              </button>
            </li>
          ))}
          {busy && !map.length && <li className="px-3 py-2 text-xs text-muted">{L("Searching places…", "Buscando lugares…")}</li>}
          {map.length > 0 && <li className="border-t border-line px-3 pt-1.5 text-[10px] text-stone-400">{L("Places", "Lugares")} © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer" className="underline">OpenStreetMap</a></li>}
        </ul>
      )}
      </div>
      {offerSave && (ids || cids) && settled.trim() && settled === value && <AddressOfferPrompt text={settled} contactIds={contactIds} companyIds={companyIds} lang={lang} />}
    </div>
  );
}

/** A saved meeting place as a link: one tap opens Google Maps (the Maps app on a phone). */
export function PlaceLink({ place, className, lang }: { place: string | null | undefined; className?: string; lang: "en" | "it" }) {
  const href = mapsLink(place);
  if (!href || !place) return null;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} title={lang === "it" ? "Abrir en Google Maps" : "Open in Google Maps"}
      className={clsx("text-brand-700 underline decoration-brand-200 underline-offset-2 hover:decoration-brand-600", className)}>
      {place}
    </a>
  );
}
