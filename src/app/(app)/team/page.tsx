import Link from "@/components/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getT, requireProfile } from "@/lib/session";
import { Card, Empty } from "@/components/ui";
import { ApproveButton, ConflictButtons, ReassignForm, RoleSelect, ActiveToggle } from "./parts";
import { SignupList } from "./signup-list";
import { InviteCard, NewLinkButton } from "./invite";
import { invitesInstant } from "@/app/actions/team";
import { LeadCaptureCard } from "./lead-capture-card";
import { OrdersSettings } from "./orders-settings";
import { DEFAULT_RULES } from "@/lib/moq";
import { ordersEmail, orderRules } from "@/app/actions/orders";
import { samplesCcSetting } from "@/app/actions/samples";
import { ItSettings } from "./it-settings";
import { itHelpEmail } from "@/app/actions/it-help";

export const dynamic = "force-dynamic";

export default async function TeamPage() {
  const me = await requireProfile();
  // Admin only (walkthrough 10 Dec): managers and reps have nothing to change here.
  if (me.role !== "admin") redirect("/");
  const { t, lang } = await getT();
  const supabase = await createClient();
  const [{ data: users }, { data: counts }, { data: conflicts }, { data: allow }, { data: sec }, { data: seats }] = await Promise.all([
    supabase.from("profiles").select("*").order("full_name"),
    supabase.from("contacts").select("owner_id, seat:custom->>sales_manager, pending:custom->>seat_pending").is("deleted_at", null).eq("audience", "business").limit(20000),
    supabase
      .from("ownership_conflicts")
      .select("id, created_at, contact_id, contacts(full_name, company_name), claimer:profiles!ownership_conflicts_claimed_by_fkey(full_name), owner:profiles!ownership_conflicts_current_owner_fkey(full_name)")
      .eq("status", "open")
      .order("created_at"),
    supabase.from("signup_allowlist").select("entry").order("entry"),
    supabase.rpc("team_security"),
    supabase.from("sales_seats").select("key, display_name, email, territory, profile_id").order("display_name"),
  ]);
  const [instant, csEmail, itEmail, rules, samplesCc] = await Promise.all([invitesInstant(), ordersEmail().catch(() => ""), itHelpEmail().catch(() => ""), orderRules().catch(() => DEFAULT_RULES), samplesCcSetting().catch(() => "")]);
  const security = new Map(((sec ?? []) as { id: string; last_sign_in_at: string | null; two_step: boolean }[]).map((r) => [r.id, r]));
  const pending = (users ?? []).filter((u) => !u.active && !security.get(u.id)?.last_sign_in_at && u.id !== me.id);
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const perSeat = new Map<string, number>();
  // Contacts held for a rep who hasn't joined count for that rep, not for the admin holding them.
  (counts ?? []).forEach((c) => {
    if (c.pending && c.seat) perSeat.set(c.seat, (perSeat.get(c.seat) ?? 0) + 1);
  });
  const waiting = (seats ?? []).filter((s) => !s.profile_id);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const any = (x: unknown) => x as any;

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-semibold tracking-tight">{t.team}</h1>
      {pending.length > 0 && (
        <Card title={L(`Waiting for your approval (${pending.length})`, `Esperando aprobación (${pending.length})`)}>
          <p className="mb-3 text-sm text-muted">{L("These people created an account with a company email but were not invited by name. They can't see anything until you approve them.", "Estas personas crearon una cuenta con el correo de la empresa pero no fueron invitadas por nombre. No ven nada hasta que las apruebes.")}</p>
          <ul className="divide-y divide-line">
            {pending.map((u) => (
              <li key={u.id} className="flex flex-wrap items-center gap-3 py-2.5 text-sm">
                <div className="min-w-0 flex-1"><p className="font-medium">{u.full_name}</p><p className="text-xs text-muted">{u.email}</p></div>
                <ApproveButton userId={u.id} disabled={me.role !== "admin"} />
              </li>
            ))}
          </ul>
        </Card>
      )}
      {waiting.length > 0 && (
        <Card title={L(`Sales team not in the CRM yet (${waiting.length})`, `Equipo de ventas aún no en el CRM (${waiting.length})`)}>
          <p className="mb-3 text-sm text-muted">{L("Their companies, contacts and territory are ready. Add them below with the email shown: when they sign in, everything here moves to them.", "Clientes, contactos y zona están listos. Agrégalos abajo con el correo indicado: al primer ingreso todo pasa a ellos.")}</p>
          <ul className="divide-y divide-line">
            {waiting.map((s) => (
              <li key={s.key} className="flex flex-wrap items-center gap-3 py-2.5 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{s.display_name}</p>
                  <p className="text-xs text-muted">{[s.email ?? L("email still needed", "correo por ingresar"), s.territory ? `${L("Territory", "Zona")}: ${s.territory.replaceAll(",", ", ")}` : null].filter(Boolean).join(" · ")}</p>
                </div>
                <Link href={`/contacts?owner=seat:${encodeURIComponent(s.key)}`} className="tabular text-xs hover:text-brand-700">{perSeat.get(s.key) ?? 0} {t.contacts.toLowerCase()}</Link>
                <Link href={`/companies?seat=${encodeURIComponent(s.key)}`} className="text-xs hover:text-brand-700">{L("Companies", "Empresas")}</Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Card title={L("Add someone to the team", "Agregar a alguien al equipo")}>
        <InviteCard lang={lang} isAdmin={me.role === "admin"} instant={instant} />
      </Card>
      <Card title={t.users}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted"><tr><th className="py-2 font-medium">{t.name}</th><th className="py-2 font-medium">{t.role}</th><th className="py-2 font-medium">{L("Security", "Seguridad")}</th><th className="py-2 font-medium">{t.active}</th></tr></thead>
            <tbody className="divide-y divide-line">
              {(users ?? []).map((u) => (
                <tr key={u.id}>
                  <td className="py-2"><p className="font-medium">{u.full_name}</p><p className="text-xs text-muted">{u.email}</p></td>
                  <td className="py-2"><RoleSelect userId={u.id} role={u.role} disabled={me.role !== "admin" || u.id === me.id} /></td>
                  <td className="py-2 text-xs">
                    <p className={security.get(u.id)?.two_step ? "font-medium text-emerald-700" : "text-amber-700"}>{security.get(u.id)?.two_step ? L("Two-step on", "Dos pasos activo") : L("Password only", "Solo contraseña")}</p>
                    <p className="text-muted">{security.get(u.id)?.last_sign_in_at ? L("Last sign-in ", "Último ingreso ") + new Date(security.get(u.id)!.last_sign_in_at!).toLocaleDateString(lang === "it" ? "es-PE" : "en-US", { month: "short", day: "numeric" }) : L("Not joined yet", "Aún no ingresa")}</p>
                    {instant && !security.get(u.id)?.last_sign_in_at && u.id !== me.id && !u.email?.endsWith(".invalid") && <div className="mt-1"><NewLinkButton userId={u.id} lang={lang} /></div>}
                  </td>
                  <td className="py-2"><ActiveToggle userId={u.id} name={u.full_name} active={u.active} disabled={me.role !== "admin" || u.id === me.id} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <ReassignForm users={(users ?? []).map((u) => ({ id: u.id, full_name: u.full_name }))} />
      </Card>

      {/* Weekly call/meeting quotas were dropped (10 Dec): owners judge results, not activity counts. */}
      {me.role === "admin" && <LeadCaptureCard lang={lang === "it" ? "it" : "en"} />}
      <OrdersSettings lang={lang === "it" ? "it" : "en"} email={csEmail} rules={rules} samplesCc={samplesCc} />
      {me.role === "admin" && <ItSettings lang={lang === "it" ? "it" : "en"} email={itEmail} />}

      <details className="rounded-2xl border border-line bg-white p-4 text-sm">
        <summary className="cursor-pointer font-medium">{L("Advanced: who may create an account on their own", "Avanzado: quién puede crear una cuenta solo")}</summary>
        <div className="mt-3"><SignupList entries={(allow ?? []).map((a) => a.entry)} lang={lang} /></div>
      </details>

      <Card title={<span id="conflicts">{t.ownershipConflicts}</span>}>
        {(conflicts?.length ?? 0) === 0 ? <Empty>—</Empty> : (
          <ul className="divide-y divide-line">
            {conflicts!.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-3 py-2.5 text-sm">
                <div className="min-w-0 flex-1">
                  <Link href={`/contacts/${c.contact_id}`} className="font-medium hover:text-brand-700">{any(c.contacts)?.full_name}</Link>
                  <span className="text-muted">{any(c.contacts)?.company_name ? ` · ${any(c.contacts).company_name}` : ""}</span>
                  <p className="text-xs text-muted">{t.owner}: <b>{any(c.owner)?.full_name}</b> · {t.claimedBy}: <b>{any(c.claimer)?.full_name}</b></p>
                </div>
                <ConflictButtons id={c.id} />
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
