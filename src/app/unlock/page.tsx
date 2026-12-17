import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getT } from "@/lib/session";
import { UnlockView } from "./unlock-view";

export const dynamic = "force-dynamic";

/** Open the app with Face ID / fingerprint on a device that has it turned on. */
export default async function UnlockPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: me } = await supabase.from("profiles").select("full_name").eq("id", user.id).maybeSingle();
  const { lang } = await getT();
  const { next } = await searchParams;
  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm text-center">
        {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/logo-black.png" alt="Tudela Draws" className="mx-auto mb-3 h-16 w-auto" />
        <h1 className="text-2xl font-semibold tracking-tight">Tudela Draws CRM</h1>
        <p className="mt-1 text-sm text-muted">{me?.full_name ?? ""}</p>
        <UnlockView lang={lang} next={next ?? "/"} />
      </div>
    </main>
  );
}
