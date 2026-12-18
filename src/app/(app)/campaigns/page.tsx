import Link from "@/components/link";
import { Settings } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { canWrite, getT, requireProfile } from "@/lib/session";
import { Badge, Card, Empty } from "@/components/ui";
import { sendStatus } from "@/lib/send-route.server";
import { NewCampaign } from "./new-campaign";
import { DirectOutreach, type OutreachContact } from "./direct-outreach";
import { templateChoices } from "@/lib/campaign-templates";

export const dynamic = "force-dynamic";

export default async function CampaignsPage() {
  const me = await requireProfile();
  const { lang } = await getT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const supabase = await createClient();
  const [{ data: camps }, { data: recips }, { data: mine }, { data: people }] = await Promise.all([
    supabase.from("campaigns").select("id, name, subject, status, created_at, sent_at, owner_id, profiles(full_name)").order("created_at", { ascending: false }).limit(100),
    supabase.from("campaign_recipients").select("campaign_id, status").limit(100000),
    supabase.from("campaign_templates").select("id, name, category, subject, body").order("name"),
    supabase.from("contacts").select("id, full_name, mobile, status, audience, city, custom").is("deleted_at", null).order("full_name").limit(5000),
  ]);
  // Last purchase per person, for "bought recently / not in 90 days / never bought" segments.
  const { data: buys } = await supabase.from("purchases").select("contact_id, purchased_on").eq("status", "done").not("contact_id", "is", null).limit(20000);
  const lastBuy = new Map<string, string>();
  for (const b of buys ?? []) if (!lastBuy.has(b.contact_id as string) || lastBuy.get(b.contact_id as string)! < (b.purchased_on as string)) lastBuy.set(b.contact_id as string, b.purchased_on as string);
  const { data: catalogFile } = await supabase.from("sales_files").select("path").eq("kind", "catalog").like("path", "https://%").order("created_at", { ascending: false }).limit(1).maybeSingle();
  // Direct messages: everyone with a mobile (WhatsApp), an Instagram or a Facebook.
  const outreach: OutreachContact[] = (people ?? []).map((c) => {
    const custom = (c.custom ?? {}) as Record<string, unknown>;
    const s = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
    return { id: c.id as string, name: (c.full_name as string) ?? "", mobile: s(c.mobile), instagram: s(custom.instagram), facebook: s(custom.facebook), status: (c.status as string) ?? null, audience: (c.audience as string) ?? null,
      city: (c.city as string) ?? null, lastBuy: lastBuy.get(c.id as string) ?? null };
  }).filter((c) => c.mobile || c.instagram || c.facebook);
  const info = await sendStatus(supabase, me.id, me.email);
  const count = new Map<string, { sent: number; failed: number; queued: number }>();
  for (const r of recips ?? []) {
    const c = count.get(r.campaign_id as string) ?? { sent: 0, failed: 0, queued: 0 };
    if (r.status === "sent") c.sent++; else if (r.status === "failed") c.failed++; else if (r.status === "queued") c.queued++;
    count.set(r.campaign_id as string, c);
  }
  const templates = templateChoices(lang === "it" ? "it" : "en", (mine ?? []).map((t) => ({ id: t.id as string, name: t.name as string, subject: (t.subject as string) ?? "", body: (t.body as string) ?? "" })), { consumer: true });
  const tone = (s: string) => (s === "sent" ? "green" : s === "sending" ? "amber" : "neutral") as "green" | "amber" | "neutral";
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Outreach</h1>
        <p className="text-sm text-muted">{L("Reach your people where they are: WhatsApp, Instagram, Facebook and email.", "Llega a tu gente donde está: WhatsApp, Instagram, Facebook y correo.")}</p>
      </div>
      <DirectOutreach catalogUrl={(catalogFile?.path as string) ?? null} contacts={outreach} lang={lang === "it" ? "it" : "en"} canWrite={canWrite(me)} />
      <h2 className="pt-2 text-lg font-semibold tracking-tight">{L("Email campaigns", "Campañas de correo")}</h2>
      <p className="-mt-3 text-sm text-muted">{L("Send one email to many people. Each one gets their own name, and the unsubscribe link and your company footer are added for you.", "Envía un correo a muchas personas. Cada uno recibe su propio nombre; el enlace para darse de baja y el pie de página se agregan solos.")}</p>
      {info.via && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl bg-emerald-50 px-4 py-2.5 text-sm text-emerald-900">
          <span className="h-2 w-2 rounded-full bg-emerald-500" />
          <span className="flex-1">{info.via === "service" ? L("Sending is on (company mail service).", "Envío activo (servicio de correo de la empresa).") : L(`Sending from your ${info.via === "gmail" ? "Gmail" : "Outlook"}: ${info.email ?? ""}`, `Envío desde tu bandeja de ${info.via === "gmail" ? "Gmail" : "Outlook"}: ${info.email ?? ""}`)}</span>
          <a href="/account#mailbox" className="inline-flex items-center gap-1 text-xs font-medium underline"><Settings size={13} /> {L("Email settings", "Configuración de correo")}</a>
        </div>
      )}
      {!info.via && (
        <div className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <p className="font-medium">{L("Sending is not switched on yet.", "El envío aún no está activo.")}</p>
          <p className="text-xs">{L("You can write campaigns and see who would get them now. To send, connect your Gmail or Outlook once: emails then go out from your own address, for free.", "Puedes escribir campañas y ver quién las recibiría. Para enviar, conecta una vez Gmail u Outlook: los correos saldrán desde tu dirección, gratis.")}{" "}<a href="/connect" className="font-medium underline">{L("Connect now", "Conectar ahora")}</a></p>
          <a href="/connect" className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-700"><Settings size={13} /> {L("Connect Gmail or Outlook", "Conectar Gmail u Outlook")}</a>
        </div>
      )}
      {canWrite(me) && <NewCampaign lang={lang === "it" ? "it" : "en"} templates={templates} />}
      <Card title={L("Your campaigns", "Tus campañas")}>
        {(camps ?? []).length === 0 ? <Empty>{L("No campaigns yet.", "Ninguna campaña.")}</Empty> : (
          <ul className="divide-y divide-line">
            {(camps ?? []).map((c) => {
              const n = count.get(c.id as string);
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              const owner = (c as any).profiles?.full_name as string | undefined;
              return (
                <li key={c.id as string}>
                  <Link href={`/campaigns/${c.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3 hover:bg-stone-50">
                    <span className="min-w-0 flex-1 basis-full sm:basis-auto"><span className="block truncate font-medium">{c.name as string}</span><span className="block truncate text-xs text-muted">{(c.subject as string) || "—"}{owner && c.owner_id !== me.id ? ` · ${owner}` : ""}</span></span>
                    <Badge tone={tone(c.status as string)}>{c.status === "sent" ? L("Sent", "Enviada") : c.status === "sending" ? L("Sending", "Enviando") : L("Draft", "Borrador")}</Badge>
                    {n && <span className="tabular text-xs text-muted">{n.sent} {L("sent", "enviados")}{n.failed ? ` · ${n.failed} ${L("failed", "fallidos")}` : ""}{n.queued ? ` · ${n.queued} ${L("waiting", "en espera")}` : ""}</span>}
                    <span className="text-xs text-muted">{new Date((c.sent_at ?? c.created_at) as string).toLocaleDateString(lang === "it" ? "es-PE" : "en-US", { month: "short", day: "numeric" })}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
