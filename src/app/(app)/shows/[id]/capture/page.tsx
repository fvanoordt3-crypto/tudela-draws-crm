import { notFound } from "next/navigation";
import { editionLabel } from "@/lib/show-series";
import Link from "@/components/link";
import { createClient } from "@/lib/supabase/server";
import { getT, requireProfile } from "@/lib/session";
import { CaptureForm } from "./capture-form";
import { BookPhoto } from "../book-photo";

export const dynamic = "force-dynamic";

export default async function CapturePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requireProfile();
  const { lang } = await getT();
  const supabase = await createClient();
  const [{ data: show }, { count }] = await Promise.all([
    supabase.from("trade_shows").select("id, name, state, starts_on").eq("id", id).maybeSingle(),
    supabase.from("contacts").select("id", { count: "exact", head: true }).eq("trade_show_id", id).is("deleted_at", null),
  ]);
  if (!show) notFound();
  return (
    <div className="mx-auto max-w-lg space-y-4">
      <div>
        <Link href={`/shows/${id}`} className="text-xs text-muted hover:text-ink">← {editionLabel(show)}</Link>
        <h1 className="text-xl font-semibold tracking-tight">{lang === "it" ? "Nuevo lead en la feria" : "New lead at the show"}</h1>
        <p className="text-sm text-muted">{lang === "it" ? `${count ?? 0} leads ya registrados. Cada lead recibe un seguimiento en una semana.` : `${count ?? 0} leads so far. Each one gets a follow-up a week from today.`}</p>
      </div>
      <CaptureForm show={{ id: show.id, name: editionLabel(show), state: show.state }} />
      <BookPhoto showId={show.id} lang={lang === "it" ? "it" : "en"} />
    </div>
  );
}
