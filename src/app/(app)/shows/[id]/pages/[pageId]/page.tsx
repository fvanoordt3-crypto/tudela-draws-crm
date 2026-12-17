import { notFound } from "next/navigation";
import Link from "@/components/link";
import { createClient } from "@/lib/supabase/server";
import { getT, requireProfile } from "@/lib/session";
import { fmtDate } from "@/lib/dates";
import { TypeUp } from "./type-up";

export const dynamic = "force-dynamic";

/** Type up one photographed page of the paper show book: the photo on top, the lead form below. */
export default async function BookPage({ params }: { params: Promise<{ id: string; pageId: string }> }) {
  const { id, pageId } = await params;
  await requireProfile();
  const { lang } = await getT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const supabase = await createClient();
  const [{ data: show }, { data: page }, { data: all }] = await Promise.all([
    supabase.from("trade_shows").select("id, name, state").eq("id", id).maybeSingle(),
    supabase.from("show_pages").select("id, path, taken_at, done_at, leads_added, profiles!show_pages_taken_by_fkey(full_name)").eq("id", pageId).maybeSingle(),
    supabase.from("show_pages").select("id, done_at").eq("show_id", id).order("taken_at"),
  ]);
  if (!show || !page) notFound();
  const { data: signed } = await supabase.storage.from("contact-files").createSignedUrl(page.path, 60 * 60 * 6);
  const list = all ?? [];
  const idx = list.findIndex((p) => p.id === pageId);
  const next = list.slice(idx + 1).find((p) => !p.done_at) ?? list.slice(0, idx).find((p) => !p.done_at);
  const by = (page.profiles as unknown as { full_name: string } | null)?.full_name ?? "";
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div>
        <Link href={`/shows/${id}#book`} className="text-xs text-muted hover:text-ink">← {show.name}</Link>
        <h1 className="text-xl font-semibold tracking-tight">{L(`Book page ${idx + 1} of ${list.length}`, `Página ${idx + 1} de ${list.length}`)}</h1>
        <p className="text-sm text-muted">{[by, fmtDate(page.taken_at, lang), L(`${page.leads_added} lead(s) typed`, `${page.leads_added} leads transcritos`)].filter(Boolean).join(" · ")}</p>
      </div>
      <TypeUp
        show={{ id: show.id, name: show.name, state: show.state }}
        pageId={page.id}
        photo={signed?.signedUrl ?? ""}
        done={!!page.done_at}
        nextHref={next ? `/shows/${id}/pages/${next.id}` : null}
      />
    </div>
  );
}
