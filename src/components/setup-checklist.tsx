import Link from "@/components/link";
import { CheckCircle2, Circle } from "lucide-react";
import { createClient } from "@/lib/supabase/server";

/**
 * "Get set up" on My day for a new rep: the one-time 10-minute setup an
 * experienced sales team does on day one (sales expert, 8 Dec 2026). Each step
 * links to where it is done; the card disappears once every step is done.
 */
export async function SetupChecklist({ userId, lang }: { userId: string; lang: "it" | "en" }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const supabase = await createClient();
  const [cal, mfa, contacts, acts] = await Promise.all([
    supabase.from("calendar_connections").select("status").eq("user_id", userId).maybeSingle(),
    supabase.auth.mfa.listFactors(),
    supabase.from("contacts").select("id", { count: "exact", head: true }).eq("owner_id", userId).is("deleted_at", null),
    supabase.from("activities").select("id", { count: "exact", head: true }).eq("owner_id", userId),
  ]);
  const steps = [
    { done: cal.data?.status === "ok", href: "/connect", en: "Connect your Google or Outlook calendar and email", it: "Conecta calendario y correo de Google u Outlook", why: { en: "Meetings land in your calendar and emails are logged for you.", it: "Las reuniones van al calendario y los correos se registran solos." } },
    { done: (mfa.data?.totp ?? []).some((f) => f.status === "verified"), href: "/account", en: "Turn on two-step sign-in", it: "Activar el acceso en dos pasos", why: { en: "Keeps customer data safe if your password leaks.", it: "Protege los datos de los clientes si la contraseña se filtra." } },
    { done: (contacts.count ?? 0) > 0, href: "/contacts", en: "Add or scan your first contact", it: "Agrega o escanea el primer contacto", why: { en: "Use + or the camera for a business card.", it: "Usa + o importa tu lista de clientes." } },
    { done: (acts.count ?? 0) > 0, href: "/contacts", en: "Log your first call or visit", it: "Registra la primera llamada, mensaje o venta", why: { en: "One tap on a contact; add the next step and date.", it: "Un toque en el contacto; agrega próximo paso y fecha." } },
  ];
  const left = steps.filter((s) => !s.done).length;
  if (!left) return null;
  return (
    <section className="rounded-2xl border border-brand-500/30 bg-brand-50/40 px-4 py-3">
      <h2 className="text-sm font-semibold">{L(`Get set up: ${steps.length - left} of ${steps.length} done`, `Configuración: ${steps.length - left} de ${steps.length} listos`)}</h2>
      <p className="text-xs text-muted">{L("About 10 minutes, once.", "Unos 10 minutos, una sola vez.")}</p>
      <ul className="mt-2 space-y-1.5">
        {steps.map((s) => (
          <li key={s.en} className="flex items-start gap-2 text-sm">
            {s.done ? <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-emerald-600" /> : <Circle size={16} className="mt-0.5 shrink-0 text-stone-400" />}
            <span>
              {s.done ? <span className="text-muted line-through">{s[lang]}</span> : <Link href={s.href} className="font-medium hover:text-brand-700">{s[lang]} →</Link>}
              {!s.done && <span className="block text-xs text-muted">{s.why[lang]}</span>}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
