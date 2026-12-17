import Link from "@/components/link";
import { Mail, Phone, ListTodo, Plus } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { canWrite, getT, isManager, requireProfile } from "@/lib/session";
import { cleanSteps, STARTER_SEQUENCES } from "@/lib/sequences";
import { Badge, Card, Empty } from "@/components/ui";
import { RunNow } from "./runner";
import { AddStarters } from "./starters";

export const dynamic = "force-dynamic";

const ICON = { email: Mail, call: Phone, task: ListTodo };
const ownerName = (s: { profiles?: unknown }) => { const p = s.profiles as { full_name?: string } | { full_name?: string }[] | null | undefined; return (Array.isArray(p) ? p[0]?.full_name : p?.full_name) ?? ""; };

export default async function SequencesPage() {
  const me = await requireProfile();
  const { lang } = await getT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const supabase = await createClient();
  const [{ data: seqs, error }, { data: enr }] = await Promise.all([
    supabase.from("sequences").select("id, name, steps, shared, owner_id, profiles(full_name)").eq("archived", false).order("name"),
    supabase.from("sequence_enrollments").select("sequence_id, status, owner_id").limit(20000),
  ]);
  const lg = lang === "it" ? "it" : "en";
  const have = new Set((seqs ?? []).map((s) => s.name.trim().toLowerCase()));
  const missingStarters = error ? 0 : STARTER_SEQUENCES[lg].filter((s) => !have.has(s.name.toLowerCase())).length;
  const stats = (id: string) => {
    const rows = (enr ?? []).filter((e) => e.sequence_id === id && (isManager(me) || e.owner_id === me.id));
    return { active: rows.filter((r) => r.status === "active").length, replied: rows.filter((r) => r.status === "replied").length, total: rows.length };
  };
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{L("Sequences", "Secuencias")}</h1>
          <p className="max-w-2xl text-sm text-muted">{L("Follow-up on autopilot: a series of emails, calls and tasks on set days. Emails go from your own mailbox, calls land on My Day, and it stops for anyone you log a conversation with.", "Seguimiento automático: correos, llamadas y tareas en días fijos. Los correos salen desde tu bandeja, las llamadas aparecen en Mi día, y se detiene apenas registras una conversación.")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canWrite(me) && <AddStarters lang={lg} missing={missingStarters} />}
          <RunNow />
          {canWrite(me) && <Link href="/sequences/new" className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-brand-700"><Plus size={15} /> {L("New sequence", "Nueva secuencia")}</Link>}
        </div>
      </div>
      <details className="rounded-2xl border border-line bg-white px-4 py-3 text-sm" open={!(seqs ?? []).length}>
        <summary className="cursor-pointer font-medium">{L("How sequences work", "Cómo funcionan las secuencias")}</summary>
        <div className="mt-2 grid gap-3 text-stone-700 md:grid-cols-2">
          <ol className="list-decimal space-y-1.5 pl-5">
            <li>{L("A sequence is your follow-up plan for one person, written once and reused: e.g. email today, call on day 3, email on day 7.", "Una secuencia es tu plan de seguimiento para una persona, escrito una vez y reutilizado: ej. correo hoy, llamada el día 3, correo el día 7.")}</li>
            <li>{L("You put people in it from their contact page or from a list (after a show, after sending samples…).", "Pones a las personas desde su ficha o desde una lista (después de una feria, después de una compra…).")}</li>
            <li>{L("On each day, emails go out from your own mailbox, and calls and tasks appear on My Day, so you always know the next move.", "El día previsto los correos salen desde tu bandeja, y las llamadas y tareas aparecen en Mi día: siempre sabes el próximo paso.")}</li>
            <li>{L("It stops by itself as soon as you log a real conversation (reached, meeting set, order, not interested), or if the email bounces.", "Se detiene sola apenas registras una conversación real (hablamos, reunión fijada, pedido, no interesado) o si el correo rebota.")}</li>
          </ol>
          <div className="space-y-1.5">
            <p>{L("Ready-made to start from (everyone can edit them):", "Listas para usar (todos pueden editarlas):")}</p>
            <ul className="space-y-1 text-xs text-muted">
              <li><b className="text-stone-700">{L("New prospect intro", "Nuevo prospecto: presentación")}</b>: {L("email, call day 3, email day 7, last note day 14.", "correo, llamada d3, correo d7, último mensaje d14.")}</li>
              <li><b className="text-stone-700">{L("After a trade show", "Después de una feria")}</b>: {L("thank-you email, send samples day 2, call day 7, email day 14 and day 30.", "correo de agradecimiento, muestras d2, llamada d7, correos d14 y d30.")}</li>
              <li><b className="text-stone-700">{L("Samples follow-up", "Seguimiento de muestras")}</b>: {L("call day 3, email day 7, call day 12 asking for the first order, email day 21.", "llamada d3, correo d7, llamada d12 por el primer pedido, correo d21.")}</li>
            </ul>
            <p className="text-xs text-muted">{L("{first}, {company} and {me} are filled in for each person.", "{first}, {company} y {me} se completan para cada persona.")}</p>
          </div>
        </div>
      </details>
      {error ? (
        <Card><p className="text-sm text-amber-800">{L("Sequences are not switched on yet: the database change (file 4-sequences.sql) has to be run once in Supabase.", "Las secuencias aún no están activas: hay que ejecutar una vez en Supabase el archivo de secuencias.")}</p></Card>
      ) : !(seqs ?? []).length ? (
        <Empty>{L("No sequences yet. Start with “New sequence”: it comes with a 4-step example you can change.", "Ninguna secuencia. Empieza con “Nueva secuencia”: hay un ejemplo de 4 pasos para editar.")}</Empty>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {(seqs ?? []).map((s) => {
            const steps = cleanSteps(s.steps);
            const st = stats(s.id);
            return (
              <Link key={s.id} href={`/sequences/${s.id}`} className="rounded-2xl border border-line bg-white p-4 hover:border-brand-500/40">
                <div className="flex items-start justify-between gap-2">
                  <p className="font-medium">{s.name}</p>
                  {!s.shared && <Badge>{L("Private", "Privada")}</Badge>}
                </div>
                <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                  {steps.map((x, i) => { const I = ICON[x.type]; return <span key={i} className="inline-flex items-center gap-0.5"><I size={12} />{L("d", "g")}{x.day}</span>; })}
                </p>
                <p className="mt-2 text-xs text-muted">{L(`${st.active} running · ${st.replied} replied · ${st.total} total`, `${st.active} en curso · ${st.replied} respuestas · ${st.total} en total`)}{ownerName(s) ? ` · ${ownerName(s)}` : ""}</p>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
