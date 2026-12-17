"use client";

import Link from "@/components/link";
import { useEffect, useRef, useState } from "react";
import { Building2, Search, User } from "lucide-react";
import { searchAll, type SearchHit } from "@/app/actions/contacts";
import { useT } from "@/components/i18n-provider";
import { agoLabel, daysAgo } from "@/lib/dates";

export function GlobalSearch({ placeholder }: { placeholder: string }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const { lang } = useT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const first = (n: string | null | undefined) => (n ? n.split(" ")[0] : null);
  const meta = (h: SearchHit) => {
    const parts: string[] = [];
    if (h.owner) parts.push(L(`Owner: ${first(h.owner)}`, `De: ${first(h.owner)}`));
    if (h.last) {
      const ago = agoLabel(daysAgo(h.last.at) ?? 0, lang);
      parts.push(h.last.by ? L(`last contact ${ago} by ${first(h.last.by)}`, `último contacto ${ago} (${first(h.last.by)})`) : L(`last contact ${ago}`, `último contacto ${ago}`));
    } else if (h.owner) parts.push(L("no contact logged", "ningún contacto registrado"));
    return parts.join(" · ");
  };

  useEffect(() => {
    if (q.trim().length < 2) {
      setHits([]);
      return;
    }
    const id = setTimeout(() => searchAll(q).then(setHits), 180);
    return () => clearTimeout(id);
  }, [q]);

  useEffect(() => {
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => {
      if (e.key === "/" && !(e.target as HTMLElement).closest("input,textarea,select")) {
        e.preventDefault();
        box.current?.querySelector("input")?.focus();
      }
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", key);
    };
  }, []);

  return (
    <div ref={box} className="relative max-w-xl">
      <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
      <input
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        placeholder={placeholder}
        className="w-full rounded-xl border border-line bg-white py-2 pl-9 pr-3 text-sm placeholder:text-stone-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100"
      />
      {open && hits.length > 0 && (
        <ul className="absolute inset-x-0 top-full z-50 mt-1 max-h-96 overflow-auto rounded-xl border border-line bg-white py-1 shadow-lg">
          {hits.map((h) => (
            <li key={h.kind + h.id}>
              <Link href={`/${h.kind === "contact" ? "contacts" : "companies"}/${h.id}`} onClick={() => setOpen(false)} className="flex items-center gap-3 px-3 py-2 text-sm hover:bg-stone-50">
                {h.kind === "contact" ? <User size={15} className="text-stone-400" /> : <Building2 size={15} className="text-stone-400" />}
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline gap-3"><span className="font-medium">{h.title}</span><span className="truncate text-muted">{h.subtitle}</span></span>
                  {meta(h) && <span className="block truncate text-[11px] text-muted">{meta(h)}</span>}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
