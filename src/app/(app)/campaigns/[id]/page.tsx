import Link from "@/components/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { canWrite, getT, isManager, requireProfile } from "@/lib/session";
import { cleanSegment, showOptions, type ShowEdition } from "@/lib/campaign-segment";
import { sendStatus } from "@/lib/send-route.server";
import { Editor } from "./editor";

export const dynamic = "force-dynamic";

export default async function CampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await requireProfile();
  const { lang } = await getT();
  const supabase = await createClient();
  const { data: c } = await supabase.from("campaigns").select("*").eq("id", id).maybeSingle();
  if (!c) notFound();
  const [{ data: reps }, { data: recips }, { data: shows }] = await Promise.all([
    supabase.from("profiles").select("id, full_name").eq("active", true).neq("role", "viewer").order("full_name"),
    c.status === "draft" ? Promise.resolve({ data: [] as { email: string; status: string; error: string | null }[] }) : supabase.from("campaign_recipients").select("email, status, error").eq("campaign_id", id).limit(5000),
    supabase.from("trade_shows").select("*").is("deleted_at", null).order("starts_on", { ascending: false }).limit(300),
  ]);
  const info = await sendStatus(supabase, me.id, me.email);
  const missing = info.addressMissing ? ["MAIL_ADDRESS"] : [];
  const stats = { sent: 0, failed: 0, skipped: 0, queued: 0 };
  for (const r of recips ?? []) stats[r.status as keyof typeof stats]++;
  return (
    <div className="space-y-4">
      <Link href="/campaigns" className="text-xs text-muted hover:text-ink">← {lang === "it" ? "Campañas" : "Campaigns"}</Link>
      <Editor
        lang={lang === "it" ? "it" : "en"}
        id={id}
        status={c.status as "draft" | "sending" | "sent"}
        initial={{ name: c.name, subject: c.subject, body: c.body, segment: cleanSegment(c.segment) }}
        manager={isManager(me)}
        reps={(reps ?? []).map((r) => ({ id: r.id as string, name: r.full_name as string }))}
        canSend={canWrite(me)}
        ready={info.via !== null}
        cap={Math.max(0, info.cap - info.usedToday)}
        sendInfo={info}
        stats={stats}
        problems={(recips ?? []).filter((r) => r.status === "failed" || r.status === "skipped").slice(0, 20).map((r) => ({ email: r.email, why: r.error ?? "" }))}
        meName={me.full_name}
        shows={showOptions((shows ?? []) as ShowEdition[])}
        missing={me.role === "admin" ? missing : []}
      />
    </div>
  );
}
