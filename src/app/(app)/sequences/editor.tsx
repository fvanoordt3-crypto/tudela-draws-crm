"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Mail, Phone, Plus, Trash2, ListTodo } from "lucide-react";
import { saveSequence } from "@/app/actions/sequences";
import { MAX_STEPS, type SeqStep, type StepType } from "@/lib/sequences";
import { Button, Input, Label, Select, Textarea } from "@/components/ui";
import { useT } from "@/components/i18n-provider";

const ICON = { email: Mail, call: Phone, task: ListTodo };

/** Build the steps of a sequence: what happens on which day. */
export function SequenceEditor({ id, name: n0, steps: s0, shared: sh0, canEdit }: { id: string | null; name: string; steps: SeqStep[]; shared: boolean; canEdit: boolean }) {
  const { lang } = useT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const router = useRouter();
  const [name, setName] = useState(n0);
  const [steps, setSteps] = useState<SeqStep[]>(s0);
  const [shared, setShared] = useState(sh0);
  const [msg, setMsg] = useState("");
  const [pending, start] = useTransition();
  const set = (i: number, patch: Partial<SeqStep>) => setSteps((s) => s.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const add = (type: StepType) => setSteps((s) => [...s, { type, day: (s[s.length - 1]?.day ?? -3) + 3, subject: "", body: "" }]);
  const save = () => start(async () => {
    const r = await saveSequence(id, name, steps, shared);
    if (r.error) return setMsg(r.error);
    setMsg(L("Saved.", "Guardado."));
    if (!id && r.id) router.push(`/sequences/${r.id}`); else router.refresh();
  });
  const typeName = (t: StepType) => ({ email: L("Email", "Correo"), call: L("Call", "Llamada"), task: L("Task", "Actividades") })[t];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-[14rem] flex-1"><Label>{L("Name", "Nombre")}</Label><Input value={name} onChange={(e) => setName(e.target.value)} disabled={!canEdit} placeholder={L("e.g. New distributor intro", "ej. Bienvenida a nuevos clientes")} /></label>
        <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} disabled={!canEdit} /> {L("Team can use it", "El equipo puede usarla")}</label>
      </div>
      <p className="text-xs text-muted">{L("Write {first}, {company} and {me} and they are filled in for each person. Follow-up emails without a subject go out as “Re:” the first one, so they stay in one thread.", "Escribe {first}, {company} y {me}: se completan para cada persona. Los correos siguientes sin asunto salen como “Re:” del primero, en el mismo hilo.")}</p>
      <ol className="space-y-3">
        {steps.map((s, i) => {
          const Icon = ICON[s.type];
          return (
            <li key={i} className="rounded-xl border border-line bg-white p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-brand-50 text-xs font-semibold text-brand-700">{i + 1}</span>
                <Icon size={15} className="text-brand-600" />
                <Select value={s.type} onChange={(e) => set(i, { type: e.target.value as StepType })} disabled={!canEdit} className="w-auto py-1 text-sm">
                  {(["email", "call", "task"] as StepType[]).map((t) => <option key={t} value={t}>{typeName(t)}</option>)}
                </Select>
                <span className="text-sm text-muted">{L("on day", "el día")}</span>
                <Input type="number" min={0} max={365} value={s.day} onChange={(e) => set(i, { day: Number(e.target.value) })} disabled={!canEdit} className="w-20 py-1 text-sm" />
                {canEdit && <button type="button" onClick={() => setSteps((x) => x.filter((_, j) => j !== i))} className="ml-auto rounded p-1 text-muted hover:bg-stone-100" aria-label={L("Remove step", "Quitar")}><Trash2 size={15} /></button>}
              </div>
              {s.type === "email" ? (
                <div className="mt-2 space-y-2">
                  <Input value={s.subject} onChange={(e) => set(i, { subject: e.target.value })} disabled={!canEdit} placeholder={i === 0 || !steps.slice(0, i).some((x) => x.type === "email") ? L("Subject", "Asunto") : L("Subject (empty = reply in the same thread)", "Asunto (vacío = respuesta en el mismo hilo)")} />
                  <Textarea rows={6} value={s.body} onChange={(e) => set(i, { body: e.target.value })} disabled={!canEdit} placeholder={L("Hi {first}, …", "Hola {first}, …")} />
                </div>
              ) : (
                <Input className="mt-2" value={s.body} onChange={(e) => set(i, { body: e.target.value })} disabled={!canEdit} placeholder={s.type === "call" ? L("What to say on the call (shows on My Day)", "Qué decir en la llamada") : L("What to do", "Qué hacer")} />
              )}
            </li>
          );
        })}
      </ol>
      {canEdit && (
        <div className="flex flex-wrap items-center gap-2">
          {steps.length < MAX_STEPS && (["email", "call", "task"] as StepType[]).map((t) => (
            <Button key={t} type="button" variant="secondary" size="sm" onClick={() => add(t)}><Plus size={13} /> {typeName(t)}</Button>
          ))}
          <span className="flex-1" />
          {msg && <span className="text-sm text-muted">{msg}</span>}
          <Button onClick={save} disabled={pending}>{pending ? L("Saving…", "Guardando…") : L("Save", "Guardar")}</Button>
        </div>
      )}
    </div>
  );
}
