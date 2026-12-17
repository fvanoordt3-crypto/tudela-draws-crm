"use client";

import { useEffect, useRef, useState } from "react";
import clsx from "clsx";
import { useFitInView } from "@/components/use-fit";
import { Building2, User } from "lucide-react";
import { searchPriceListClients } from "@/app/actions/catalog";
import { Input } from "@/components/ui";
import { clientLabel, type ClientHit } from "@/lib/price-list-client";

/**
 * "Prepared for" box: suggests people and accounts already in the CRM while typing; any other name can
 * still be typed as is. Picking a person fills "Name, Company".
 */
export function ClientSuggest({ lang, value, onChange, onPick, placeholder, className, drop = "down" }: {
  lang: "en" | "it"; value: string; placeholder: string; className?: string;
  /** "up" when the box sits at the bottom of the screen */
  drop?: "up" | "down";
  /** typing: the picked CRM record (if any) no longer applies */
  onChange: (text: string) => void;
  onPick: (hit: ClientHit) => void;
}) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [hits, setHits] = useState<ClientHit[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const asked = useRef("");
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const type = (v: string) => {
    onChange(v);
    setActive(-1);
    if (timer.current) clearTimeout(timer.current);
    if (v.trim().length < 2) { setHits([]); setOpen(false); return; }
    timer.current = setTimeout(async () => {
      asked.current = v;
      const r = await searchPriceListClients(v).catch(() => [] as ClientHit[]);
      if (asked.current !== v) return; // a newer search is on its way
      setHits(r);
      setOpen(true);
    }, 220);
  };
  const pick = (h: ClientHit) => {
    onChange(clientLabel(h));
    onPick(h);
    setOpen(false);
    setHits([]);
  };
  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open || !hits.length) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((i) => (i + 1) % hits.length); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => (i <= 0 ? hits.length - 1 : i - 1)); }
    else if (e.key === "Enter" && active >= 0) { e.preventDefault(); pick(hits[active]); }
    else if (e.key === "Escape") setOpen(false);
  };

  const list = useRef<HTMLUListElement>(null);
  useFitInView(list, open);
  return (
    <div className={clsx("relative", className)}>
      <Input value={value} onChange={(e) => type(e.target.value)} onKeyDown={onKey} onFocus={() => hits.length && setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)} placeholder={placeholder} className="w-full py-1.5 text-sm"
        aria-label={L("Client name", "Nombre del cliente")} role="combobox" aria-expanded={open} aria-autocomplete="list" autoComplete="off" />
      {open && (
        <ul ref={list} role="listbox" className={clsx("absolute left-0 z-40 max-h-72", drop === "up" ? "bottom-full mb-1" : "top-full mt-1", "w-[min(22rem,90vw)] overflow-auto rounded-xl border border-line bg-white py-1 text-sm shadow-lg")}>
          {hits.length === 0 && <li className="px-3 py-2 text-xs text-muted">{L("Not in the CRM. The name you typed will be used.", "No está en el CRM. Se usará el nombre escrito.")}</li>}
          {hits.map((h, i) => (
            <li key={`${h.kind}-${h.id}`} role="option" aria-selected={i === active}>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(h)}
                className={clsx("flex w-full items-start gap-2 px-3 py-1.5 text-left hover:bg-brand-50", i === active && "bg-brand-50")}>
                {h.kind === "contact" ? <User size={14} className="mt-0.5 shrink-0 text-muted" /> : <Building2 size={14} className="mt-0.5 shrink-0 text-muted" />}
                <span className="min-w-0">
                  <span className="block truncate font-medium text-ink">{h.name}</span>
                  <span className="block truncate text-xs text-muted">
                    {h.kind === "contact" ? [h.company, h.email].filter(Boolean).join(" · ") || L("Contact", "Contacto") : [L("Account", "Empresa"), h.place].filter(Boolean).join(" · ")}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
