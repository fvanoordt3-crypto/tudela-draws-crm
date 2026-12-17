"use client";

import { zonedIso, zoneHm, zoneYmd } from "@/lib/time-zones";
import { DateTimeInput } from "@/components/date-input";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Pencil } from "lucide-react";
import { deleteActivity, updateActivity } from "@/app/actions/contacts";
import { Button, Label, Select, Textarea } from "@/components/ui";
import { Modal } from "@/components/modal";
import { useT } from "@/components/i18n-provider";
import { ACTIVITY_OUTCOMES, ACTIVITY_TYPES } from "@/lib/picklists";
import { isAutoActivity, isScheduledEntry } from "@/lib/invite-log";

export interface EditableActivity { id: string; type: string; outcome: string | null; subject?: string | null; body: string | null; note?: string | null; private: boolean; occurred_at: string }

/** datetime-local value on the AE's own clock (their time zone in Settings). */
function localInput(iso: string): string {
  const d = new Date(iso);
  return `${zoneYmd(d)}T${zoneHm(d)}`;
}

/**
 * Pencil next to every activity line. `full` (who logged it, or a manager): change type, outcome, notes,
 * date and time, or delete it. Anyone else on the team: write a note and set the outcome.
 * Entries the CRM wrote itself (emails, bookings, calendar meetings) keep their text; a note goes beside it.
 */
export function EditActivity({ a, full = false }: { a: EditableActivity; full?: boolean }) {
  const { lang } = useT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [type, setType] = useState(a.type);
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();
  const auto = isAutoActivity(a);
  const editBody = full && !auto;
  const showOutcome = !isScheduledEntry(a) && type !== "note";
  const types = ACTIVITY_TYPES.some((t) => t.value === a.type) ? ACTIVITY_TYPES : [...ACTIVITY_TYPES, { value: a.type, en: a.type, it: a.type }];
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="rounded p-1 text-stone-400 hover:bg-stone-100 hover:text-brand-700" aria-label={L("Edit activity", "Editar actividad")} title={full ? L("Edit or delete", "Editar o eliminar") : L("Add a note or outcome", "Agregar nota o resultado")}><Pencil size={13} /></button>
      {open && (
        <Modal onClose={() => setOpen(false)} className="sm:max-w-md">
          <h2 className="mb-3 text-lg font-semibold">{L("Edit activity", "Editar actividad")}</h2>
          <form
            className="space-y-3"
            action={(f) => start(async () => {
              const local = String(f.get("occurred_at") ?? "");
              if (local) f.set("occurred_at", zonedIso(local.slice(0, 10), local.slice(11, 16)));
              const r = await updateActivity(a.id, f);
              if ("error" in r && r.error) return setErr(r.error);
              setOpen(false);
              router.refresh();
            })}
          >
            {editBody && <div className="flex flex-wrap gap-1.5">
              {types.map((t) => (
                <button type="button" key={t.value} onClick={() => setType(t.value)} className={`rounded-full border px-2.5 py-1 text-xs ${type === t.value ? "border-brand-600 bg-brand-600 text-white" : "border-line bg-white"}`}>{t[lang]}</button>
              ))}
              <input type="hidden" name="type" value={type} />
            </div>}
            {editBody && <label className="block"><Label>{L("When", "Cuándo")}</Label><DateTimeInput name="occurred_at" defaultValue={localInput(a.occurred_at)} lang={lang} /></label>}
            {!editBody && a.body && <p className="max-h-32 overflow-y-auto whitespace-pre-wrap rounded-lg bg-stone-50 px-3 py-2 text-xs text-stone-600">{a.body}</p>}
            {showOutcome && (
              <label className="block"><Label>{L("Outcome", "Resultado")}</Label>
                <Select name="outcome" defaultValue={a.outcome ?? ""}><option value="">—</option>{ACTIVITY_OUTCOMES.map((o) => <option key={o.value} value={o.value}>{o[lang]}</option>)}</Select>
              </label>
            )}
            {editBody && <label className="block"><Label>{L("Notes", "Notas")}</Label><Textarea name="body" rows={4} defaultValue={a.body ?? ""} /></label>}
            {(!editBody || a.note) && (
              <label className="block"><Label>{editBody ? L("Team note", "Nota del equipo") : L("Note", "Nota")}</Label>
                <Textarea name="note" rows={3} defaultValue={a.note ?? ""} placeholder={a.type === "email" ? L("What was it for? e.g. sent the price list after the show", "¿Para qué era? ej. envié el catálogo después de la feria") : L("How did it go? What's next?", "¿Cómo fue? ¿Próximos pasos?")} autoFocus={!editBody} />
              </label>
            )}
            {editBody && <label className="flex items-center gap-2 text-xs text-muted"><input type="checkbox" name="private" defaultChecked={a.private} /> {L("Private note (you and managers only)", "Nota privada (solo tú y los encargados)")}</label>}
            {err && <p className="text-sm text-red-700">{err}</p>}
            <div className="flex items-center justify-between gap-2 pt-1">
              {!full ? <span /> : <Button type="button" variant="ghost" size="sm" disabled={pending} className="text-red-700" onClick={() => {
                if (!confirm(L("Delete this activity?", "¿Eliminar esta actividad?"))) return;
                start(async () => {
                  const r = await deleteActivity(a.id);
                  if ("error" in r && r.error) return setErr(r.error);
                  setOpen(false);
                  router.refresh();
                });
              }}>{L("Delete", "Eliminar")}</Button>}
              <span className="flex gap-2">
                <Button type="button" variant="secondary" onClick={() => setOpen(false)}>{L("Cancel", "Cancelar")}</Button>
                <Button disabled={pending}>{pending ? "…" : L("Save", "Guardar")}</Button>
              </span>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
