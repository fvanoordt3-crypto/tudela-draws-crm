"use client";

import { useEffect, useRef, useState } from "react";
import { Building2, Check, Plus } from "lucide-react";
import { searchCompanies, type CompanyHit } from "@/app/actions/contacts";
import { Input } from "@/components/ui";
import { useT } from "@/components/i18n-provider";

/**
 * Company field with a dropdown of existing companies, so new people land
 * under the right account. Typing a name that isn't listed adds a new company.
 */
export function CompanyPicker({ onPick, placeholder, initial, initialText, preset }: {
  onPick?: (c: CompanyHit | null) => void;
  placeholder?: string;
  initial?: CompanyHit | null;
  /** A company name typed earlier but not linked to a company record: shown as is, so saving doesn't erase it. */
  initialText?: string | null;
  /** Set from outside (a scanned card): an existing company to select, or the name of a new one. */
  preset?: { hit: CompanyHit | null; name: string; seq: number } | null;
}) {
  const { lang } = useT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [text, setText] = useState(initial?.name ?? initialText ?? "");
  const [picked, setPicked] = useState<CompanyHit | null>(initial ?? null);
  const [hits, setHits] = useState<CompanyHit[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const onPickRef = useRef(onPick);
  useEffect(() => { onPickRef.current = onPick; });

  const [loading, setLoading] = useState(false);
  const cache = useRef(new Map<string, CompanyHit[]>());
  // Load the recent list as soon as the form opens, so the first tap shows it at once.
  useEffect(() => { searchCompanies("").then((h) => cache.current.set("", h)).catch(() => {}); }, []);
  useEffect(() => {
    if (!open) return;
    const key = text.trim().toLowerCase();
    const cached = cache.current.get(key);
    if (cached) setHits(cached);
    else {
      // Meanwhile, narrow what we already have so the list never sits empty.
      const all = Array.from(cache.current.values()).flat();
      const seen = new Set<string>();
      setHits(all.filter((h) => h.name.toLowerCase().includes(key) && !seen.has(h.id) && seen.add(h.id)).slice(0, 8));
    }
    setLoading(!cached);
    const id = setTimeout(() => searchCompanies(text).then((h) => { cache.current.set(key, h); setHits(h); }).catch(() => {}).finally(() => setLoading(false)), cached ? 400 : 150);
    return () => clearTimeout(id);
  }, [text, open]);

  useEffect(() => {
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  // A filled-in value from outside (business card scan, restored draft) clears the link.
  useEffect(() => {
    const input = box.current?.querySelector<HTMLInputElement>("input[name=company]");
    if (!input) return;
    const sync = () => { if (input.value !== text) { setText(input.value); setPicked((was) => { if (was) onPickRef.current?.(null); return null; }); } };
    input.addEventListener("change", sync);
    const t = setInterval(sync, 500);
    return () => { input.removeEventListener("change", sync); clearInterval(t); };
  }, [text]);

  // A scanned card: select the company already in the CRM, or fill in the new name.
  useEffect(() => {
    if (!preset) return;
    if (preset.hit) { setPicked(preset.hit); setText(preset.hit.name); onPickRef.current?.(preset.hit); }
    else { setPicked(null); setText(preset.name); onPickRef.current?.(null); }
    setOpen(false);
  }, [preset]);

  const exact = hits.find((h) => h.name.toLowerCase() === text.trim().toLowerCase());
  const options: ({ kind: "hit"; hit: CompanyHit } | { kind: "new" })[] = [
    ...hits.map((hit) => ({ kind: "hit" as const, hit })),
    ...(text.trim() && !exact ? [{ kind: "new" as const }] : []),
  ];

  const choose = (o: (typeof options)[number] | undefined) => {
    if (!o) return;
    if (o.kind === "hit") { setPicked(o.hit); setText(o.hit.name); onPick?.(o.hit); }
    else { setPicked(null); onPick?.(null); }
    setOpen(false);
  };

  return (
    <div ref={box} className="relative">
      <input type="hidden" name="company_id" value={picked?.id ?? ""} />
      <div className="relative">
        <Input
          name="company"
          autoComplete="off"
          value={text}
          placeholder={placeholder}
          onFocus={() => setOpen(true)}
          onChange={(e) => { setText(e.target.value); if (picked) onPick?.(null); setPicked(null); setOpen(true); setActive(0); }}
          onKeyDown={(e) => {
            if (!open || !options.length) return;
            if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, options.length - 1)); }
            if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
            if (e.key === "Enter") { e.preventDefault(); choose(options[active]); }
            if (e.key === "Escape") { e.stopPropagation(); setOpen(false); }
          }}
          className={picked || text.trim() ? "pr-24" : ""}
        />
        {picked && <span className="pointer-events-none absolute right-2 top-1/2 flex -translate-y-1/2 items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] text-emerald-700"><Check size={12} /> {L("existing", "existente")}</span>}
        {!picked && text.trim() && !open && <span className="pointer-events-none absolute right-2 top-1/2 flex -translate-y-1/2 items-center gap-1 rounded-full bg-brand-50 px-2 py-0.5 text-[11px] text-brand-700"><Plus size={12} /> {L("new", "nueva")}</span>}
      </div>
      {open && (options.length > 0 || loading) && (
        <ul className="absolute z-10 mt-1 max-h-64 w-full overflow-auto rounded-xl border border-line bg-white py-1 shadow-lg">
          {!text.trim() && <li className="px-3 pb-1 pt-1.5 text-[11px] uppercase tracking-wide text-muted">{L("Recent companies", "Empresas recientes")}</li>}
          {loading && text.trim() && !hits.length && <li className="px-3 py-2 text-xs text-muted">{L("Searching…", "Buscando…")}</li>}
          {options.map((o, i) => (
            <li key={o.kind === "hit" ? o.hit.id : "new"}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(o)}
                onMouseEnter={() => setActive(i)}
                className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm ${i === active ? "bg-stone-50" : ""}`}
              >
                {o.kind === "hit" ? (
                  <>
                    <Building2 size={15} className="shrink-0 text-stone-400" />
                    <span className="min-w-0 flex-1 truncate">{o.hit.name}<span className="text-xs text-muted">{[o.hit.city, o.hit.province].filter(Boolean).length ? ` · ${[o.hit.city, o.hit.province].filter(Boolean).join(", ")}` : ""}</span></span>
                    <span className="shrink-0 text-xs text-muted">{o.hit.contacts} {L(o.hit.contacts === 1 ? "person" : "people", "personas")}</span>
                  </>
                ) : (
                  <>
                    <Plus size={15} className="shrink-0 text-brand-600" />
                    <span className="truncate text-brand-700">{L(`Add new company “${text.trim()}”`, `Agregar nueva empresa “${text.trim()}”`)}</span>
                  </>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
