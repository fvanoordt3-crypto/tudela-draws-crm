"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, Mail, UserPlus } from "lucide-react";
import { QuickAdd } from "@/components/quick-add";
import { openQuickEmail, QuickEmail } from "@/components/quick-email";
import { useT } from "@/components/i18n-provider";

/**
 * Top bar "+ New ▾": the + is New contact (as before); the arrow opens New contact / New email.
 * The quick email (components/quick-email.tsx) is mounted here once, so it opens from any page.
 */
export function NewMenu() {
  const { lang } = useT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent | TouchEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", off); document.addEventListener("touchstart", off); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", off); document.removeEventListener("touchstart", off); document.removeEventListener("keydown", esc); };
  }, [open]);
  const item = "flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-stone-50";
  return (
    <span ref={box} className="relative flex shrink-0 items-center gap-0.5">
      <QuickAdd />
      <button type="button" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open} aria-label={L("More: new contact or new email", "Otro: nuevo contacto o nuevo correo")} title={L("New contact or email", "Nuevo contacto o correo")}
        className="flex h-9 w-7 items-center justify-center rounded-lg bg-brand-600 text-white transition hover:bg-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500">
        <ChevronDown size={16} />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-full z-40 mt-1 w-52 overflow-hidden rounded-xl border border-line bg-white shadow-lg">
          <button type="button" role="menuitem" className={item} onClick={() => { setOpen(false); window.dispatchEvent(new CustomEvent("quick-add:open", { detail: null })); }}>
            <UserPlus size={15} /> {L("New contact", "Nuevo contacto")} <kbd className="ml-auto text-[10px] text-muted">N</kbd>
          </button>
          <button type="button" role="menuitem" className={item} onClick={() => { setOpen(false); openQuickEmail(); }}>
            <Mail size={15} /> {L("New email", "Nuevo correo")} <kbd className="ml-auto text-[10px] text-muted">E</kbd>
          </button>
        </div>
      )}
      <QuickEmail />
    </span>
  );
}
