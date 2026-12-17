"use client";

import Link from "@/components/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import clsx from "clsx";
import { BarChart3, Brush, Heart, Sparkles, Receipt, BookOpen, Handshake, Send, Building2, CalendarCheck, LogOut, Map as MapIcon, Presentation, Upload, Users, UserCog, Settings } from "lucide-react";
import { setLanguage, signOut } from "@/app/actions/session";
import type { Dict, Lang } from "@/lib/i18n";
import { label, ROLES } from "@/lib/picklists";

export function Nav({ t, lang, name, role, manager }: { t: Dict; lang: Lang; name: string; role: string; manager: boolean }) {
  const path = usePathname();
  // Ask Tudela can point at a menu item: it pulses for a few seconds.
  const [pulse, setPulse] = useState<string | null>(null);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    const on = (e: Event) => { setPulse((e as CustomEvent<string>).detail); clearTimeout(t); t = setTimeout(() => setPulse(null), 9000); };
    window.addEventListener("nav:pulse", on);
    return () => { window.removeEventListener("nav:pulse", on); clearTimeout(t); };
  }, []);
  const supervisor = manager || role === "viewer";
  // Most used on top (walkthrough with the sales team, 10 Dec): home, weekly log, contacts, companies,
  // map & territories; everything else below. Sequences are archived: the page still works at
  // /sequences, it is just off the menu.
  const items = [
    // Admins, managers and leadership supervise the team; reps run their own day.
    // Admins and managers: ONE "Today" item (11 Dec, joe: don't waste menu space). The page opens on the team,
    // with a Team / My day switch at the top. Leadership (view only) has no day of their own: "Team today".
    role === "viewer" ? { href: "/", label: lang === "it" ? "El equipo hoy" : "Team today", short: lang === "it" ? "Equipo" : "Team", icon: Users, phone: true }
      : supervisor ? { href: "/", label: lang === "it" ? "Hoy: equipo y mío" : "Today: team & me", short: lang === "it" ? "Hoy" : "Today", icon: CalendarCheck, phone: true }
      : { href: "/", label: t.myDay, icon: CalendarCheck, phone: true },
    { href: "/contacts", label: t.contacts, icon: Users, phone: true },
    // Customers are accounts (companies) more than people, so reps need them on the phone bar.
    { href: "/companies", label: t.companies, short: lang === "it" ? "Empresas" : "Companies", icon: Building2, phone: false },
    { href: "/map", label: lang === "it" ? "Mapa y zonas" : "Map & territories", short: lang === "it" ? "Mapa" : "Map", icon: MapIcon, phone: true, also: ["/territories", "/near"] },
    ...(supervisor ? [{ href: "/insights", label: lang === "it" ? "Dashboard" : "Dashboard", icon: BarChart3, phone: false }] : []),
    // Client sales ranking (15 Dec): admin and managers only; reps see sales on each account page.
    // Maestri's B2B ranking by invoices (/sales) is hidden: Tudela's sales live in /ventas.
    // Tudela: loyalty for past buyers (B2C), services pipeline (murals, collabs, licensing), brand collaborations, B2B deals.
    { href: "/ventas", label: lang === "it" ? "Ventas" : "Sales", icon: Receipt, phone: false },
    { href: "/loyalty", label: lang === "it" ? "Fidelización" : "Loyalty", icon: Heart, phone: true },
    { href: "/services", label: lang === "it" ? "Servicios" : "Services", icon: Brush, phone: false },
    { href: "/collabs", label: lang === "it" ? "Colaboraciones" : "Collaborations", icon: Sparkles, phone: false },
    { href: "/deals", label: lang === "it" ? "Negocios B2B" : "B2B deals", icon: Handshake, phone: false },
    // The samples tracker (/samples) still exists but is hidden from the menu: add the line back if needed.
    { href: "/catalog", label: lang === "it" ? "Catálogo" : "Catalog", icon: BookOpen, phone: true },
    { href: "/shows", label: lang === "it" ? "Ferias" : "Shows", icon: Presentation, phone: true },
    ...(role === "viewer" ? [] : [{ href: "/campaigns", label: "Outreach", icon: Send, phone: false }]),
    ...(role === "viewer" ? [] : [{ href: "/import", label: t.import, icon: Upload, phone: false }]),
    // Team (users, roles, security, handing over a departing rep's records) is for the admin only.
    ...(role === "admin" ? [{ href: "/team", label: t.team, icon: UserCog, phone: false }] : []),
    { href: "/account", label: lang === "it" ? "Configuración" : "Settings", icon: Settings, phone: false },
  ];
  const active = (href: string) => (href === "/" ? path === "/" : path.startsWith(href) || !!items.find((i) => i.href === href && "also" in i && i.also?.some((a) => path.startsWith(a))));
  return (
    <>
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-60 flex-col border-r border-line bg-white md:flex">
        <Link href="/" className="flex items-center gap-2.5 px-5 py-5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/logo-black.png" alt={t.appName} className="h-10 w-auto" />
        </Link>
        <nav className="flex-1 space-y-0.5 px-3">
          {items.map((i) => (
            <Link key={i.href} href={i.href} data-nav={i.href} className={clsx("flex items-center gap-3 rounded-lg px-3 py-2 text-sm", active(i.href) ? "bg-brand-50 font-medium text-brand-700" : "text-stone-600 hover:bg-stone-50 hover:text-ink", pulse === i.href && "animate-pulse ring-2 ring-brand-500 ring-offset-2")}>
              <i.icon size={18} strokeWidth={1.8} />
              {i.label}
            </Link>
          ))}
        </nav>
        <div className="border-t border-line p-4">
          <Link href="/account" className="block truncate text-sm font-medium hover:text-brand-700">{name}</Link>
          <p className="text-xs text-muted">{label(ROLES, role, lang)}</p>
          <div className="mt-3 flex items-center justify-between">
            <div className="flex gap-2 text-xs">
              {(["en", "it"] as const).map((l) => (
                <button key={l} onClick={() => setLanguage(l)} className={l === lang ? "font-semibold" : "text-muted hover:text-ink"}>{l === "it" ? "ES" : "EN"}</button>
              ))}
            </div>
            <form action={signOut}>
              <button className="flex items-center gap-1 text-xs text-muted hover:text-ink" title={t.signOut}><LogOut size={14} />{t.signOut}</button>
            </form>
          </div>
        </div>
      </aside>
      {/* Phone: bottom tab bar */}
      <nav className="fixed inset-x-0 bottom-0 z-40 flex border-t border-line bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden">
        {items.filter((i) => i.phone).map((i) => (
          <Link key={i.href} href={i.href} data-nav={i.href} className={clsx("flex min-w-0 flex-1 flex-col items-center gap-0.5 py-2 text-[11px]", active(i.href) ? "text-brand-700" : "text-stone-500", pulse === i.href && "animate-pulse rounded-lg bg-brand-50 text-brand-700 ring-2 ring-brand-500")}>
            <i.icon size={20} strokeWidth={1.8} />
            <span className="max-w-full truncate px-0.5">{"short" in i && i.short ? i.short : i.label}</span>
          </Link>
        ))}
      </nav>
    </>
  );
}
