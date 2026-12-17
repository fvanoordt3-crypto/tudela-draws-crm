"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, NotebookPen, Paperclip } from "lucide-react";
import { joinNotes, splitNotes } from "@/lib/meeting-summary";
import { Modal } from "@/components/modal";
import { clearDraft, readDraft, writeDraft } from "@/lib/drafts";
import { Button, Textarea } from "@/components/ui";
import { Dictate } from "@/components/dictate";
import { RecordMeetingButton } from "@/components/record-meeting";
import { useT } from "@/components/i18n-provider";
import { AccountFiles } from "@/components/account-files";
import { addNoteFollowUp, loadActivityExtras, saveMeetingNotes, type ActivityExtras } from "@/app/actions/account-files";
import { NoteFollowUpChips } from "@/components/note-follow-ups";
import { followUpTitle, type NoteFollowUp } from "@/lib/note-follow-ups";
import { isMeetingType, MAX_MEETING_NOTES } from "@/lib/account-files";

/**
 * On each activity in a feed. Meetings and visits get "Meeting notes": their own page with notes
 * (typed or dictated) and files, so long notes stay out of the activity feed. Other activities get a
 * small paperclip for files (a quote sent after a call). Nothing loads until it is opened.
 */
export function MeetingNotes({ activityId, type, title, hasNotes, fileCount, meId, manager, canEdit }: {
  activityId: string;
  type: string;
  /** "Meeting · 3 Dec · with Franco", shown on top of the notes */
  title: string;
  hasNotes?: boolean;
  fileCount?: number;
  meId: string;
  manager: boolean;
  canEdit: boolean;
}) {
  const { lang } = useT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const router = useRouter();
  // A recorded phone call keeps its transcript here too.
  const meeting = isMeetingType(type) || (type === "call" && !!hasNotes);
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<ActivityExtras | null>(null);
  const [notes, setNotes] = useState("");
  const [saved, setSaved] = useState("");
  // A recording's full transcript: kept under the notes, folded away (joe, 15 Dec).
  const [transcript, setTranscript] = useState("");
  const [showTr, setShowTr] = useState(false);
  const [msg, setMsg] = useState("");
  const [pending, start] = useTransition();
  const box = useRef<HTMLTextAreaElement>(null);
  const [tasked, setTasked] = useState<string[]>([]);
  // "Call him next Tuesday" in the notes: one tap puts a follow-up task on My day for that day.
  const followUp = (f: NoteFollowUp) => start(async () => {
    setMsg("");
    const r = await addNoteFollowUp(activityId, followUpTitle(f, lang === "it" ? "it" : "en"), f.date, f.time);
    if (r.error) { setMsg(r.error); return; }
    setTasked((t) => [...t, f.date]);
  });

  const show = () => {
    setOpen(true); setMsg("");
    start(async () => {
      const r = await loadActivityExtras(activityId);
      if ("error" in r) { setMsg(r.error); return; }
      // Unsaved notes kept from before (Back, reload): put them back instead of the saved text.
      const kept = readDraft<unknown>(`notes:${activityId}`)?.data;
      const parts = splitNotes(r.notes);
      setTranscript(parts.transcript); setShowTr(false);
      setData(r); setNotes(typeof kept === "string" && kept !== parts.notes ? kept : parts.notes); setSaved(parts.notes);
    });
  };
  // Unsaved notes stay in this tab until saved or thrown away, so Back or a reload never loses them.
  useEffect(() => {
    if (!open || !data) return;
    writeDraft(`notes:${activityId}`, notes !== saved ? notes : null);
  }, [open, data, notes, saved, activityId]);
  // The meeting with unsaved notes was open when the page went away: open it again.
  useEffect(() => { if (readDraft(`notes:${activityId}`)?.open) show(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const close = () => {
    if (notes !== saved && !window.confirm(L("Close without saving the notes?", "¿Cerrar sin guardar las notas?"))) return;
    clearDraft(`notes:${activityId}`);
    setOpen(false);
  };
  const save = () => start(async () => {
    setMsg("");
    const r = await saveMeetingNotes(activityId, joinNotes(notes, transcript));
    if (r.error) { setMsg(r.error); return; }
    clearDraft(`notes:${activityId}`); setSaved(notes); setOpen(false); router.refresh();
  });

  if (!meeting && !canEdit && !fileCount) return null;
  const files = fileCount ?? 0;

  return (
    <>
      {meeting ? (
        <button type="button" onClick={show} className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium ${hasNotes || files ? "border-brand-100 bg-brand-50 text-brand-700" : "border-line bg-white text-stone-600 hover:bg-stone-50"}`}>
          <NotebookPen size={12} /> {hasNotes ? L("Meeting notes", "Notas de reunión") : L("Add meeting notes", "Agregar notas")}{files ? ` · 📎 ${files}` : ""}
        </button>
      ) : (
        <button type="button" onClick={show} title={L("Files", "Archivos")} aria-label={L("Files", "Archivos")} className={`inline-flex items-center gap-0.5 rounded p-0.5 text-xs ${files ? "text-brand-700" : "text-muted hover:text-ink"}`}>
          <Paperclip size={12} />{files ? files : ""}
        </button>
      )}
      {open && (
        <Modal onClose={close} onBack={() => { setOpen(false); if (notes !== saved) writeDraft(`notes:${activityId}`, notes, false); }} className="sm:max-w-xl">
          <h2 className="text-lg font-semibold">{meeting ? L("Meeting notes", "Notas de la reunión") : L("Files", "Archivos")}</h2>
          <p className="mb-3 text-sm text-muted">{title}</p>
          {!data ? <p className="text-sm text-muted">{msg || L("Loading…", "Cargando…")}</p> : (
            <div className="space-y-4">
              {data.setup && <p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-900">{L("Notes and files need a one-time database update by the admin (step 19).", "Notas y archivos requieren una actualización única de la base de datos (paso 19).")}</p>}
              {meeting && (
                <div>
                  <div className="flex items-end justify-between">
                    <label htmlFor={`mn-${activityId}`} className="text-sm font-medium">{L("What was said, what was agreed, next steps", "Qué se dijo, qué se decidió, próximos pasos")}</label>
                    {canEdit && !data.setup && (
                      <span className="flex items-center gap-1">
                        <RecordMeetingButton activityId={activityId} label={L("Record", "Registrar")} className="mb-1 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs text-muted hover:bg-stone-100 hover:text-ink" onSaved={() => { clearDraft(`notes:${activityId}`); setOpen(false); }} />
                        <Dictate target={box} />
                      </span>
                    )}
                  </div>
                  <Textarea id={`mn-${activityId}`} ref={box} rows={9} value={notes} maxLength={MAX_MEETING_NOTES} readOnly={!canEdit || data.setup} onChange={(e) => setNotes(e.target.value)} placeholder={L("Type, or tap Dictate and talk. Say \"call him next Tuesday\" and the CRM offers the follow-up.", "Escribe, o toca Dictar y habla. Di \"llamarlo el próximo martes\" y el CRM propone el recontacto.")} />
                  {transcript && (
                    <div className="mt-2 rounded-lg border border-line">
                      <button type="button" onClick={() => setShowTr((v) => !v)} aria-expanded={showTr} className="flex w-full items-center justify-between px-3 py-1.5 text-left text-xs font-medium text-stone-700">
                        <span>{showTr ? L("Hide full transcript", "Ocultar transcripción completa") : L("Show full transcript", "Mostrar transcripción completa")} <span className="font-normal text-muted">· {transcript.split(/\s+/).filter(Boolean).length} {L("words", "palabras")}</span></span>
                        <ChevronDown size={14} className={`text-muted transition-transform ${showTr ? "rotate-180" : ""}`} />
                      </button>
                      {showTr && <div className="max-h-72 overflow-auto whitespace-pre-wrap border-t border-line p-2 text-sm text-stone-700">{transcript}</div>}
                    </div>
                  )}
                  {canEdit && !data.setup && <div className="mt-1.5"><NoteFollowUpChips text={notes} picked={tasked} onPick={followUp} busy={pending} /></div>}
                  {tasked.length > 0 && <p className="mt-1 text-[11px] text-muted">{L("Added to your tasks on My day.", "Agregado a tus tareas en Mi día.")}</p>}
                </div>
              )}
              <div>
                <p className="mb-1 text-sm font-medium">{meeting ? L("Files from this meeting", "Archivos de esta reunión") : L("Files", "Archivos")}</p>
                <AccountFiles companyId={data.companyId} activityId={activityId} files={data.files} meId={meId} manager={manager} canAdd={canEdit && !data.setup} compact />
                {!data.files.length && <p className="mt-1 text-[11px] text-muted">{L("Quotes, proposals or a photo of your paper notes. They also show under Files on the company.", "Cotizaciones, propuestas o la foto de tus apuntes. También aparecen en Archivos de la empresa.")}</p>}
              </div>
              {msg && <p className="text-xs text-amber-800">{msg}</p>}
              <div className="flex justify-end gap-2">
                <Button type="button" variant="secondary" onClick={close}>{L("Close", "Cerrar")}</Button>
                {meeting && canEdit && !data.setup && <Button type="button" onClick={save} disabled={pending || notes === saved}>{pending ? L("Saving…", "Guardando…") : L("Save notes", "Guardar notas")}</Button>}
              </div>
            </div>
          )}
        </Modal>
      )}
    </>
  );
}
