import Link from "@/components/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { canWrite, getT, getTz, isManager, requireProfile } from "@/lib/session";
import { cleanSteps, STARTER_STEPS } from "@/lib/sequences";
import { fmtDate } from "@/lib/dates";
import { Badge, Card, Empty } from "@/components/ui";
import { SequenceEditor } from "../editor";
import { EnrollSearch } from "../enroll";
import { StopButtons } from "../runner";
import { ArchiveSequence } from "./archive";

export const dynamic = "force-dynamic";

const TONE: Record<string, "brand" | "green" | "neutral" | "red" | "amber"> = { active: "brand", replied: "green", finished: "neutral", stopped: "amber", bounced: "red" };

export default async function SequencePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await requireProfile();
  const { lang } = await getT();
  const tz = await getTz();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const lg = lang === "it" ? "it" : "en";
  if (id === "new") {
    return (
      <div className="space-y-5">
        <Link href="/sequences" className="text-sm text-muted hover:text-brand-700">← {L("Sequences", "Secuencias")}</Link>
        <h1 className="text-2xl font-semibold tracking-tight">{L("New sequence", "Nueva secuencia")}</h1>
        <Card><SequenceEditor id={null} name="" steps={STARTER_STEPS[lg]} shared canEdit={canWrite(me)} /></Card>
      </div>
    );
  }
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const supabase = await createClient();
  const [{ data: s }, { data: enr }] = await Promise.all([
    supabase.from("sequences").select("id, name, steps, shared, owner_id").eq("id", id).maybeSingle(),
    supabase.from("sequence_enrollments").select("id, status, step, next_at, stop_reason, owner_id, started_at, contacts(id, full_name, company_name), profiles(full_name)").eq("sequence_id", id).order("started_at", { ascending: false }).limit(500),
  ]);
  if (!s) notFound();
  const steps = cleanSteps(s.steps);
  const canEdit = canWrite(me) && (s.owner_id === me.id || isManager(me));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows = ((enr ?? []) as any[]).filter((e) => isManager(me) || e.owner_id === me.id);
  const label: Record<string, string> = { active: L("Running", "En curso"), replied: L("Replied", "Respondió"), finished: L("Finished", "Terminada"), stopped: L("Stopped", "Detenida"), bounced: L("Bounced", "Rebotado") };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <Link href="/sequences" className="text-sm text-muted hover:text-brand-700">← {L("Sequences", "Secuencias")}</Link>
        {canEdit && <ArchiveSequence id={s.id} />}
      </div>
      <h1 className="text-2xl font-semibold tracking-tight">{s.name}</h1>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-5 [&>*]:min-w-0">
        <Card title={L("Steps", "Pasos")} className="lg:col-span-3"><SequenceEditor id={s.id} name={s.name} steps={steps} shared={s.shared} canEdit={canEdit} /></Card>
        <div className="space-y-5 lg:col-span-2">
          {canWrite(me) && <Card title={L("Add people", "Agregar personas")}>
            <EnrollSearch sequenceId={s.id} />
            <p className="mt-2 text-xs text-muted">{L("To add many at once, filter the Contacts list (e.g. leads in Texas) and press “Add to sequence”.", "Para agregar muchas, filtra la lista de Contactos (ej. clientes en Lima) y presiona “Agregar a secuencia”.")}</p>
          </Card>}
          <Card title={L("People in this sequence", "Personas en la secuencia")}>
            {rows.length ? (
              <ul className="divide-y divide-line">
                {rows.map((e) => (
                  <li key={e.id} className="flex items-center gap-2 py-2 text-sm">
                    <div className="min-w-0 flex-1">
                      <Link href={`/contacts/${e.contacts?.id}`} className="block truncate font-medium hover:text-brand-700">{e.contacts?.full_name}</Link>
                      <p className="truncate text-xs text-muted">
                        {e.contacts?.company_name}{e.status === "active" ? ` · ${L("step", "paso")} ${e.step + 1}/${steps.length}${e.next_at ? ` · ${fmtDate(e.next_at, lg, tz)}` : ""}` : e.stop_reason ? ` · ${e.stop_reason}` : ""}{isManager(me) && e.profiles?.full_name ? ` · ${e.profiles.full_name.split(" ")[0]}` : ""}
                      </p>
                    </div>
                    <Badge tone={TONE[e.status]}>{label[e.status] ?? e.status}</Badge>
                    {e.status === "active" && (e.owner_id === me.id || isManager(me)) && <StopButtons id={e.id} />}
                  </li>
                ))}
              </ul>
            ) : <Empty>{L("Nobody yet.", "Aún nadie.")}</Empty>}
          </Card>
        </div>
      </div>
    </div>
  );
}
