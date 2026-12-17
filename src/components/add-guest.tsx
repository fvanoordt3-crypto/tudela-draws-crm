"use client";

import { useEffect, useState } from "react";
import { Check, UserPlus } from "lucide-react";
import Link from "@/components/link";
import { matchCompany } from "@/app/actions/contacts";
import { guestFromEmail } from "@/lib/calendar-import";
import { isFreeMail } from "@/lib/card-parse";

/**
 * A meeting guest who isn't in the CRM: one tap opens New contact with what we already know
 * (name guessed from the email, the email, and the company found from the email's domain).
 */
export function AddGuest({ email, lang }: { email: string; lang: "en" | "it" }) {
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState<{ id: string; name: string } | null>(null);
  // Saved from here: show the new contact at once (the page refreshes behind it).
  useEffect(() => {
    const on = (e: Event) => { const d = (e as CustomEvent<{ id: string; name: string; email: string }>).detail; if (d?.email === email) setAdded({ id: d.id, name: d.name }); };
    window.addEventListener("quick-add:saved", on);
    return () => window.removeEventListener("quick-add:saved", on);
  }, [email]);
  const open = async () => {
    setBusy(true);
    try { sessionStorage.setItem("quick-add-stay", email); } catch {}
    const g = guestFromEmail(email);
    const company = await matchCompany("", email).catch(() => null);
    try {
      sessionStorage.setItem("quick-add-draft:new", JSON.stringify({
        // The company is not guessed here: the form suggests it (from our CRM or the company's own website) for the rep to tap.
        prefill: "1", first_name: g.first, last_name: g.last, email, website: g.domain && !isFreeMail(g.domain) ? g.domain : "",
      }));
    } catch {}
    window.dispatchEvent(new CustomEvent("quick-add:open", { detail: company }));
    setBusy(false);
  };
  if (added) return (
    <Link href={`/contacts/${added.id}`} className="inline-flex max-w-full items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800">
      <Check size={12} className="shrink-0" /> <span className="truncate">{added.name}</span>
    </Link>
  );
  return (
    <button type="button" onClick={open} disabled={busy} title={lang === "it" ? "No está en el CRM: agrégalo" : "Not in the CRM yet: add them"}
      className="inline-flex max-w-full items-center gap-1 rounded-full border border-dashed border-brand-500/50 px-2 py-0.5 text-[11px] font-medium text-brand-700 hover:bg-brand-50 disabled:opacity-50">
      <UserPlus size={12} className="shrink-0" /> <span className="truncate">{email}</span>
    </button>
  );
}
