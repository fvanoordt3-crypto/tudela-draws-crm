import { getT } from "@/lib/session";
import { LoginForms } from "./forms";
import { passkeySignInAvailable } from "@/app/actions/passkey";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ inactive?: string; signup?: string; email?: string; name?: string }> }) {
  const { t, lang } = await getT();
  const sp = await searchParams;
  const faceId = await passkeySignInAvailable();
  return (
    <main className="flex min-h-screen flex-col bg-[#f5e4ca] md:flex-row">
      <div aria-hidden className="h-44 shrink-0 bg-[url('/brand/wave.jpg')] bg-cover bg-center md:h-auto md:w-1/2 md:border-r-4 md:border-black/80" />
      <div className="flex flex-1 items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/logo-black.png" alt="Tudela Draws" className="mx-auto mb-3 h-16 w-auto" />
          <h1 className="sr-only">{t.appName}</h1>
          <p className="mt-1 text-xs font-semibold uppercase tracking-[0.2em] text-stone-700">Surf art · Lima, Perú</p>
        </div>
        {sp.inactive && <p className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{lang === "it" ? "Tu cuenta está esperando la aprobación del dueño, o fue desactivada. Te avisaremos apenas esté activa." : "Your account is waiting for the owner's approval, or has been turned off. You can sign in as soon as it's approved."}</p>}
        <LoginForms t={t} lang={lang} googleEnabled={process.env.NEXT_PUBLIC_AUTH_GOOGLE === "1"} signupEnabled faceId={faceId} start={sp.signup === "1" ? "up" : "in"} prefillEmail={(sp.email ?? "").slice(0, 120)} prefillName={(sp.name ?? "").slice(0, 80)} />
      </div>
      </div>
    </main>
  );
}
