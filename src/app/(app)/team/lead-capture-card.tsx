import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { Badge, Card } from "@/components/ui";
import { fmtDate } from "@/lib/dates";
import { SOURCE_LABEL, type CaptureSource } from "@/lib/lead-capture";
import { CopyField, RotateKey } from "./lead-capture";

/**
 * Admin setup for automatic lead capture: the secret links to paste in the online
 * store (Shopify webhooks) and in the website's forms, and the last sign-ups received.
 */
export async function LeadCaptureCard({ lang }: { lang: "it" | "en" }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const supabase = await createClient();
  const [{ data: info, error }, { data: recent }] = await Promise.all([
    supabase.rpc("lead_capture_info"),
    supabase.from("inbound_leads").select("id, received_at, source, created, error, contact_id, contacts(full_name, audience)").order("received_at", { ascending: false }).limit(8),
  ]);
  const title = L("Lead capture: online store and website", "Captura de leads: tienda online y web");
  if (error || !info?.key) {
    return (
      <Card title={title}>
        <p className="text-sm text-muted">{L("Not switched on yet. Run crm-import/5-lead-capture.sql once in Supabase (SQL editor), then reload this page.", "Aún no está activa. Ejecuta una vez el archivo de lead-capture en Supabase (SQL editor), luego recarga la página.")}</p>
      </Card>
    );
  }
  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("host")}`;
  const link = (s: string) => `${origin}/api/leads/${s}?key=${info.key}`;
  const form = `<form action="${link("website")}" method="POST">
  <input name="name" placeholder="Name" required>
  <input name="email" type="email" placeholder="Email" required>
  <input name="phone" placeholder="Phone">
  <input name="company" placeholder="Company (for wholesale)">
  <input name="state" placeholder="State">
  <textarea name="message" placeholder="Message"></textarea>
  <input name="_gotcha" style="display:none" tabindex="-1" autocomplete="off">
  <input type="hidden" name="redirect" value="https://www.tudeladraws.com/thank-you">
  <button>Send</button>
</form>`;
  return (
    <Card title={title} action={<RotateKey lang={lang} />}>
      <div className="space-y-4 text-sm">
        <p className="text-muted">{L(
          "Trade leads from the website arrive in the CRM by themselves, tagged with where they came from. Anyone who gives a company name is a trade lead: the Account Executive who covers their state owns it and gets a follow-up for today. The same email twice is one person. Online-store shoppers are not saved here: e-commerce will have its own CRM.",
          "Los leads y compradores de la web entran solos al CRM, indicando de dónde vienen. Quien indica una empresa es un lead B2B: lo recibe el vendedor de su departamento, con un seguimiento para hoy. El mismo correo dos veces es una sola persona.")}</p>
        <div className="space-y-1.5">
          <p className="font-medium">1. {L("Website forms", "Formularios de la web")}</p>
          <p className="text-xs text-muted">{L("Point the contact or wholesale form here (form builders call it \"webhook\" or \"form action\"). Field names like name, email, phone, company, state and message are understood.", "Conecta aquí el formulario de contacto o de pedidos (en los creadores de formularios se llama \"webhook\" o \"acción del formulario\"). Campos como name, email, phone, company, state y message se reconocen.")}</p>
          <CopyField value={link("website")} label={L("Copy", "Copiar")} />
          <details className="text-xs">
            <summary className="cursor-pointer text-brand-700">{L("Ready-made form for the web designer", "Formulario listo para el diseñador web")}</summary>
            <div className="mt-1.5"><CopyField value={form} label={L("Copy", "Copiar")} /></div>
          </details>
        </div>
        <div className="space-y-1.5">
          <p className="font-medium">2. {L("Referral form (optional)", "Formulario de referidos (opcional)")}</p>
          <CopyField value={link("referral")} label={L("Copy", "Copiar")} />
        </div>
        <p className="text-xs text-muted">{L("Keep these links private: anyone with one can add people. If one leaks, make new secret links and paste them again.", "Mantén privados estos enlaces: quien los tenga puede agregar personas. Si uno circula, crea nuevos enlaces secretos y pégalos de nuevo.")}</p>
        <div>
          <p className="mb-1 font-medium">{L("Last received", "Últimos recibidos")}</p>
          {(recent ?? []).length ? (
            <ul className="divide-y divide-line">
              {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
              {((recent ?? []) as any[]).map((r) => (
                <li key={r.id} className="flex items-center gap-2 py-1.5 text-xs">
                  <span className="tabular w-20 shrink-0 text-muted">{fmtDate(r.received_at, lang)}</span>
                  <span className="w-28 shrink-0">{SOURCE_LABEL[r.source as CaptureSource]?.[lang] ?? r.source}</span>
                  {r.contact_id ? <a href={`/contacts/${r.contact_id}`} className="min-w-0 flex-1 truncate font-medium hover:text-brand-700">{r.contacts?.full_name ?? "—"}</a> : <span className="min-w-0 flex-1 truncate text-red-700">{r.error}</span>}
                  {r.contact_id && <Badge tone={r.created ? "green" : "neutral"}>{r.created ? L("new", "nuevo") : L("already in CRM", "ya en el CRM")}</Badge>}
                </li>
              ))}
            </ul>
          ) : <p className="text-xs text-muted">{L("Nothing yet. Test it: fill your website form once and it appears here.", "Aún nada. Prueba: llena una vez el formulario de la web y aparecerá aquí.")}</p>}
        </div>
      </div>
    </Card>
  );
}
