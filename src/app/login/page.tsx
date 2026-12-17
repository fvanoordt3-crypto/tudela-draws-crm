import { getT } from "@/lib/session";
import { LoginForms } from "./forms";
import { passkeySignInAvailable } from "@/app/actions/passkey";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ inactive?: string; signup?: string; email?: string; name?: string }> }) {
  const { t, lang } = await getT();
  const sp = await searchParams;
  const faceId = await passkeySignInAvailable();
  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-600 text-xl font-bold text-white">TD</div>
          <h1 className="text-2xl font-semibold tracking-tight">{t.appName}</h1>
          <p className="mt-1 text-sm text-muted">Surf art · Lima, Perú</p>
        </div>
        {sp.inactive && <p className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{lang === "it" ? "Tu cuenta está esperando la aprobación del dueño, o fue desactivada. Te avisaremos apenas esté activa." : "Your account is waiting for the owner's approval, or has been turned off. You can sign in as soon as it's approved."}</p>}
        <LoginForms t={t} lang={lang} googleEnabled={process.env.NEXT_PUBLIC_AUTH_GOOGLE === "1"} signupEnabled faceId={faceId} start={sp.signup === "1" ? "up" : "in"} prefillEmail={(sp.email ?? "").slice(0, 120)} prefillName={(sp.name ?? "").slice(0, 80)} />
      </div>
    </main>
  );
}
