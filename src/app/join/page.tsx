import Link from "@/components/link";
import { getT } from "@/lib/session";
import { inviteFor } from "@/app/actions/join";
import { JoinForm } from "./form";

export const dynamic = "force-dynamic";

/** The page a new team member opens from their invite link: choose a password and you're in. */
export default async function JoinPage({ searchParams }: { searchParams: Promise<{ u?: string; t?: string }> }) {
  const { lang } = await getT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const sp = await searchParams;
  const who = sp.u && sp.t ? await inviteFor(sp.u, sp.t) : null;
  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/logo-black.png" alt="Tudela Draws" className="mx-auto mb-3 h-16 w-auto" />
          <h1 className="text-2xl font-semibold tracking-tight">{who ? L(`Welcome${who.name ? `, ${who.name.split(" ")[0]}` : ""}`, `Bienvenido${who.name ? `, ${who.name.split(" ")[0]}` : ""}`) : "Tudela Draws CRM"}</h1>
          {who && <p className="mt-1 text-sm text-muted">{L("Choose a password and you're in. That's it.", "Elige una contraseña y entras. Eso es todo.")}</p>}
        </div>
        {who ? (
          <JoinForm u={sp.u!} t={sp.t!} email={who.email} name={who.name} lang={lang === "it" ? "it" : "en"} />
        ) : (
          <div className="rounded-xl border border-line bg-white p-5 text-sm">
            <p className="mb-3">{L("This invite link has expired or was already used. Ask your manager for a new one, or sign in if you already chose a password.", "Esta invitación venció o ya se usó. Pide un nuevo enlace a tu encargado, o inicia sesión si ya elegiste una contraseña.")}</p>
            <Link href="/login" className="font-medium text-brand-700">{L("Go to sign in", "Ir al inicio de sesión")}</Link>
          </div>
        )}
      </div>
    </main>
  );
}
