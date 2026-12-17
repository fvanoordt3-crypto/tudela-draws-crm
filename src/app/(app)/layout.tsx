import Link from "@/components/link";
import { Settings } from "lucide-react";
import { requireProfile, getT, canWrite, isManager, tourDoneInSession, savedZoneInSession } from "@/lib/session";
import { HelpTour } from "@/components/help-tour";
import { Nav } from "@/components/nav";
import { GlobalSearch } from "@/components/global-search";
import { NewMenu } from "@/components/new-menu";
import { I18nProvider } from "@/components/i18n-provider";
import { AlertBell } from "@/components/alert-bell";
import { Assistant } from "@/components/assistant";
import { QuickSignIn } from "@/components/quick-sign-in";
import { cookies } from "next/headers";
import { TimeZoneCookie } from "@/components/time-zone-cookie";
import { NavTrail } from "@/components/back-link";
import { NavProgress } from "@/components/nav-progress";
import { Suspense } from "react";
import { DictateEverywhere } from "@/components/dictate-everywhere";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const me = await requireProfile();
  const { t, lang } = await getT();
  const [tourDone, savedZone] = await Promise.all([tourDoneInSession(), savedZoneInSession()]);
  const enrolled = !!(await cookies()).get("mc_device")?.value;
  return (
    <I18nProvider lang={lang}>
      <div className="min-h-screen md:pl-60">
        <Nav t={t} lang={lang} name={me.full_name} role={me.role} manager={isManager(me)} />
        <header className="sticky top-0 z-30 border-b border-line bg-canvas/90 pt-[env(safe-area-inset-top)] backdrop-blur">
          <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3 sm:px-6">
            <div className="flex-1"><GlobalSearch placeholder={t.search} /></div>
            <Assistant canLog={canWrite(me)} myName={me.full_name} />
            <HelpTour role={me.role} tourDone={tourDone} />
            <AlertBell />
            {canWrite(me) && <span data-tour="quick-add" className="flex shrink-0 rounded-full"><NewMenu /></span>}
            <Link href="/account" className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-full border border-line bg-white text-stone-600 hover:text-brand-700 md:flex" aria-label={lang === "it" ? "Configuración" : "Settings"} title={lang === "it" ? "Configuración: correo, calendario, contraseña" : "Settings: email, calendar, password"}>
              <Settings size={17} />
            </Link>
            <Link href="/account" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-stone-200 text-sm font-semibold text-stone-700 md:hidden" aria-label={me.full_name}>
              {me.full_name.split(" ").map((w) => w[0]).slice(0, 2).join("").toUpperCase()}
            </Link>
          </div>
        </header>
        <main className="mx-auto max-w-6xl px-3 pb-28 pt-4 sm:px-6 sm:pt-5 md:pb-10">{children}</main>
        <Suspense fallback={null}><NavProgress /></Suspense>
        <TimeZoneCookie saved={savedZone} />
        <NavTrail />
        <QuickSignIn enrolled={enrolled} lang={lang} />
        <DictateEverywhere />
      </div>
    </I18nProvider>
  );
}
