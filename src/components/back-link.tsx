"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import Link from "@/components/link";
import { useT } from "@/components/i18n-provider";
import { previousPage, stepTrail } from "@/lib/nav-trail";

// The pages visited in this tab, so "Back" can return to where the rep really came from
// (a company, a deal, My day) instead of always to the full list. Kept in the tab only.
const KEY = "mc-trail";
const read = (): string[] => { try { return JSON.parse(sessionStorage.getItem(KEY) ?? "[]"); } catch { return []; } };

/** Records each page visited (mounted once in the app layout). */
export function NavTrail() {
  const path = usePathname();
  useEffect(() => {
    try { sessionStorage.setItem(KEY, JSON.stringify(stepTrail(read(), path))); } catch {}
  }, [path]);
  return null;
}

const NAMES: { test: RegExp; en: string; it: string }[] = [
  { test: /^\/companies\/[^/]+/, en: "company", it: "empresa" },
  { test: /^\/contacts\/[^/]+/, en: "contact", it: "contacto" },
  { test: /^\/companies$/, en: "Companies", it: "Empresas" },
  { test: /^\/contacts$/, en: "Contacts", it: "Contactos" },
  { test: /^\/deals/, en: "Deals", it: "Negocios" },
  { test: /^\/shows/, en: "Shows", it: "Ferias" },
  { test: /^\/map/, en: "Map", it: "Mapa" },
  { test: /^\/$/, en: "My day", it: "Mi día" },
];

/**
 * "← Back" that returns to the previous page in the CRM (the company you came from, the deal,
 * My day). Opened directly (a link, a new tab), it goes to the fallback list.
 */
export function BackLink({ href, label }: { href: string; label: string }) {
  const router = useRouter();
  const path = usePathname();
  const { lang } = useT();
  const [prev, setPrev] = useState<string | null>(null);
  useEffect(() => {
    setPrev(previousPage(read(), path));
  }, [path]);
  const name = prev ? NAMES.find((n) => n.test.test(prev.split("?")[0])) : null;
  const text = prev ? (lang === "it" ? `Volver${name ? ` (${name.it})` : ""}` : `Back${name ? ` to ${name.en}` : ""}`) : label;
  return (
    <Link href={prev ?? href} onClick={(e) => {
      if (!prev) return;
      e.preventDefault();
      // A tab opened from a link has the trail but no history to go back through: open the page instead.
      if (window.history.length > 1) router.back(); else router.push(prev);
    }} className="text-xs text-muted hover:text-ink">← {text}</Link>
  );
}
