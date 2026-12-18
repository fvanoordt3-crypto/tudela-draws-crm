"use client";

import Link from "@/components/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import clsx from "clsx";
import { Brush, Building2, Heart, MoreHorizontal, Sparkles, Receipt, BookOpen, Handshake, Send, CalendarCheck, LogOut, Map as MapIcon, Presentation, TrendingUp, Upload, Users, UserCog, Settings } from "lucide-react";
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
  // Most used on top (walkthrough with the sales team, 10 Dec): home, weekly log, contacts, companies,
  // map & territories; everything else below. Sequences are archived: the page still works at
  // /sequences, it is just off the menu.
  const { items, more, es } = menu(t, lang, role);
  void manager;
  const all = [...items, ...more];
  const active = (href: string) => (href === "/" ? path === "/" : path.startsWith(href) || !!all.find((i) => i.href === href && ((i as { also?: string[] }).also ?? []).some((a) => path.startsWith(a))));
  const inMore = !items.some((i) => i.phone && active(i.href)) && path !== "/";
  return (
    <>
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-60 flex-col border-r border-line bg-white md:flex">
        <Link href="/" className="flex items-center gap-2.5 px-5 py-5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/logo-black.png" alt={t.appName} className="h-10 w-auto" />
        </Link>
        <nav className="flex-1 space-y-0.5 px-3">
          {items.map((i) => (
            <Link key={i.href} href={i.href} data-nav={i.href} className={clsx("flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm", active(i.href) ? "bg-brand-50 font-medium text-brand-700" : "text-stone-600 hover:bg-stone-50 hover:text-ink", pulse === i.href && "animate-pulse ring-2 ring-brand-500 ring-offset-2")}>
              <i.icon size={18} strokeWidth={1.8} />
              {i.label}
            </Link>
          ))}
          <button type="button" onClick={() => setOpen(!showMore)} className="mt-2 flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-stone-500 hover:bg-stone-50 hover:text-ink">
            <MoreHorizontal size={18} strokeWidth={1.8} />
            {es ? "Más" : "More"}
            <ChevronDown size={14} className={clsx("ml-auto transition-transform", showMore && "rotate-180")} />
          </button>
          {showMore && more.map((i) => (
            <Link key={i.href} href={i.href} data-nav={i.href} className={clsx("flex items-center gap-3 rounded-lg py-1.5 pl-6 pr-3 text-[13px]", active(i.href) ? "bg-brand-50 font-medium text-brand-700" : "text-stone-500 hover:bg-stone-50 hover:text-ink", pulse === i.href && "animate-pulse ring-2 ring-brand-500 ring-offset-2")}>
              <i.icon size={16} strokeWidth={1.8} />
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
        <Link href="/mas" data-nav="/mas" className={clsx("flex min-w-0 flex-1 flex-col items-center gap-0.5 py-2 text-[11px]", path === "/mas" || inMore ? "text-brand-700" : "text-stone-500")}>
          <MoreHorizontal size={20} strokeWidth={1.8} />
          <span>{es ? "Más" : "More"}</span>
        </Link>
      </nav>
    </>
  );
}

// Few tabs, quick to reach (client feedback 17 Dec): five main tabs, everything else under "Más".
// To bring a page back to the main menu, move its line from `more` to `items`.
function menu(t: Dict, lang: Lang, role: string) {
  const es = lang === "it";
  // Maestri-style flat menu (Franco, 18 Dec): the 9 tabs Tudela uses every week, then Configuración.
  // Other pages are opened from inside these (Fidelización from Ventas, Servicios and Colaboraciones from
  // Empresas, Importar from Contactos, Usuarios from Configuración). To show one in the menu, move it to `items`.
  const items = [
    { href: "/", label: es ? "Hoy" : "Today", icon: CalendarCheck, phone: true },
    { href: "/contacts", label: t.contacts, icon: Users, phone: true },
    { href: "/companies", label: es ? "Empresas" : "Companies", icon: Building2, phone: false, also: ["/deals", "/services", "/collabs"] },
    { href: "/map", label: es ? "Mapa" : "Map", icon: MapIcon, phone: false, also: ["/territories", "/near"] },
    { href: "/ventas", label: es ? "Ventas" : "Sales", icon: Receipt, phone: true, also: ["/loyalty"] },
    { href: "/utilidad", label: es ? "Utilidad" : "Profit", icon: TrendingUp, phone: true },
    { href: "/shows", label: es ? "Ferias" : "Fairs", icon: Presentation, phone: false },
    { href: "/catalog", label: es ? "Catálogo y stock" : "Catalog & stock", short: es ? "Catálogo" : "Catalog", icon: BookOpen, phone: false },
    ...(role === "viewer" ? [] : [{ href: "/campaigns", label: "Outreach", icon: Send, phone: false }]),
    { href: "/account", label: es ? "Configuración" : "Settings", icon: Settings, phone: false, also: ["/team"] },
  ];
  // Not in the menu: reached from the pages above (and listed on the phone's "Más" page).
  const more = [
    { href: "/loyalty", label: es ? "Fidelización" : "Loyalty", icon: Heart },
    { href: "/services", label: es ? "Murales y servicios" : "Murals & services", icon: Brush },
    { href: "/collabs", label: es ? "Colaboraciones" : "Collaborations", icon: Sparkles },
    { href: "/deals", label: es ? "Negocios B2B" : "B2B deals", icon: Handshake },
    ...(role === "viewer" ? [] : [{ href: "/import", label: t.import, icon: Upload }]),
    ...(role === "admin" ? [{ href: "/team", label: es ? "Usuarios" : "Users", icon: UserCog }] : []),
  ];
  return { items, more, es };
}

/** Phone "Más" page: the pages that are not on the bottom bar. */
export function MoreList({ t, lang, role }: { t: Dict; lang: Lang; role: string }) {
  const { items, more } = menu(t, lang, role);
  const extra = [...items.filter((i) => !i.phone), ...more];
  return (
    <div className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-white">
      {extra.map((i) => (
        <Link key={i.href} href={i.href} className="flex items-center gap-3 px-4 py-3.5 text-sm hover:bg-stone-50">
          <i.icon size={18} strokeWidth={1.8} className="text-brand-700" />
          {i.label}
        </Link>
      ))}
      <form action={signOut}>
        <button className="flex w-full items-center gap-3 px-4 py-3.5 text-sm text-red-700 hover:bg-stone-50"><LogOut size={18} />{t.signOut}</button>
      </form>
    </div>
  );
}
