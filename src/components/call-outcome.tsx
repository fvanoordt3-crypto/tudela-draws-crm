"use client";

import { myZone } from "@/lib/time-zones";
import { DateInput } from "@/components/date-input";
import { useState, useTransition } from "react";
import { logCall, setCallNextStep, setTapOutcome } from "@/app/actions/direct-email";
import { CALL_OUTCOMES, NEXT_STEP_CHIPS, nextStepTitle, outcomeClearsFollowUp, suggestedNextStep, type CallOutcome } from "@/lib/call-outcome";
import { ACTIVITY_OUTCOMES } from "@/lib/picklists";
import { addDays, localDate } from "@/lib/dates";
import { useT } from "@/components/i18n-provider";

/**
 * After a rep taps Call, this sheet waits for them to come back from the phone. Nothing is logged on the tap
 * (a web page can't see whether the phone dialed): the call is logged only when they pick how it went, then one
 * more optional tap sets the next step. "Didn't call" closes it and nothing is logged.
 * With `activityId` (an existing call entry) the outcome is added to that entry instead.
 */
export function CallOutcomeSheet({ contactId, activityId: existingId, onClose }: { contactId: string; activityId?: string; onClose: () => void }) {
  const { lang: l } = useT();
  const lang = l === "it" ? "it" : "en";
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [note, setNote] = useState("");
  const [outcome, setOutcome] = useState<CallOutcome | null>(null);
  const [activityId, setActivityId] = useState<string | null>(existingId ?? null);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [pickDate, setPickDate] = useState(false);
  const [busy, start] = useTransition();
  const today = localDate(new Date(), myZone());

  const finish = (text: string) => { setMsg({ text, ok: true }); setTimeout(onClose, 1800); };

  const choose = (o: CallOutcome) => start(async () => {
    try {
      if (activityId) {
        const r = await setTapOutcome(activityId, o, note);
        if (r.error) { setMsg({ text: L(`Not saved: ${r.error}`, `No guardado: ${r.error}`), ok: false }); return; }
      } else {
        const r = await logCall(contactId, o, note);
        if (r.error || !r.id) { setMsg({ text: L(`Call not logged: ${r.error ?? "try again"}`, `Llamada no registrada: ${r.error ?? "intenta de nuevo"}`), ok: false }); return; }
        setActivityId(r.id);
      }
      setMsg(null);
      setOutcome(o);
    } catch { setMsg({ text: L("Couldn't save it. Reload and try again.", "No guardado. Recarga e intenta de nuevo."), ok: false }); }
  });

  const next = (day: string) => start(async () => {
    try {
      if (!activityId) return;
      const r = await setCallNextStep(activityId, day, nextStepTitle(outcome, lang));
      if (r.error) { setMsg({ text: L(`Not saved: ${r.error}`, `No guardado: ${r.error}`), ok: false }); return; }
      finish(L("Saved. It will show on My day.", "Guardado. Aparecerá en Mi día."));
    } catch { setMsg({ text: L("Couldn't save it. Reload and try again.", "No guardado. Recarga e intenta de nuevo."), ok: false }); }
  });

  const label = (o: string) => ACTIVITY_OUTCOMES.find((p) => p.value === o)?.[lang] ?? o;
  const chip = "rounded-full border px-3 py-1.5 text-sm font-medium disabled:opacity-50";
  const suggested = suggestedNextStep(outcome);

  return (
    <div className="space-y-2 rounded-xl border border-brand-100 bg-brand-50 p-3" role="dialog" aria-label={L("How did the call go?", "¿Cómo fue la llamada?")}>
      {!outcome ? (
        <>
          <p className="text-sm font-medium">{L("After the call: how did it go?", "Después de la llamada: ¿cómo fue?")}</p>
          {!activityId && <p className="text-xs text-muted">{L("The call is logged only when you pick one.", "La llamada se registra solo cuando eliges una opción.")}</p>}
          <div className="flex flex-wrap gap-2">
            {CALL_OUTCOMES.map((o, i) => (
              <button key={o} type="button" disabled={busy} onClick={() => choose(o)} className={`${chip} ${i === 0 ? "border-brand-600 bg-brand-600 text-white hover:bg-brand-700" : "border-line bg-white text-stone-700 hover:border-brand-500/40 hover:text-brand-700"}`}>{label(o)}</button>
            ))}
          </div>
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder={L("Short note (optional)", "Nota breve (opcional)")} className="w-full rounded-lg border border-line bg-white px-3 py-2 text-sm" />
          <button type="button" disabled={busy} onClick={onClose} className="text-xs font-medium text-stone-500 underline hover:text-brand-700">{activityId ? L("Skip", "Omitir") : L("Didn't call (nothing logged)", "No llamé (nada registrado)")}</button>
        </>
      ) : (
        <>
          <p className="text-sm font-medium">
            {label(outcome)} ✓ {L("Call logged.", "Llamada registrada.")} · {L("Next step?", "¿Próximo paso?")} <span className="font-normal text-muted">{L("(optional)", "(opcional)")}</span>
          </p>
          {!outcomeClearsFollowUp(outcome) && <p className="text-xs text-muted">{L("Any follow-up that was due stays on My day until you reach them.", "Cualquier seguimiento pendiente se queda en Mi día hasta que lo logres.")}</p>}
          <div className="flex flex-wrap gap-2">
            {NEXT_STEP_CHIPS.map((c) => (
              <button key={c.days} type="button" disabled={busy} onClick={() => next(addDays(today, c.days))} className={`${chip} ${suggested?.days === c.days ? "border-brand-600 bg-brand-600 text-white hover:bg-brand-700" : "border-line bg-white text-stone-700 hover:text-brand-700"}`}>{c[lang]}</button>
            ))}
            <button type="button" disabled={busy} onClick={() => setPickDate((x) => !x)} className={`${chip} border-line bg-white text-stone-700 hover:text-brand-700`}>{L("Pick a date", "Elegir fecha")}</button>
          </div>
          {pickDate && <DateInput future disabled={busy} value="" onChange={(v) => v && next(v)} lang={lang} label={L("Next step date", "Fecha del próximo paso")} className="max-w-xs" />}
          <button type="button" onClick={() => finish(L("Saved.", "Guardado."))} className="text-xs font-medium text-stone-500 underline hover:text-brand-700">{L("No next step", "Sin paso")}</button>
        </>
      )}
      {msg && <p className={`text-xs ${msg.ok ? "text-emerald-700" : "text-red-700"}`} role="status">{msg.text}</p>}
    </div>
  );
}
