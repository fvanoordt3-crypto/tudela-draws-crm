"use client";

import { DateInput } from "@/components/date-input";
import { useRef, useState, useTransition } from "react";
import { useFitInView } from "@/components/use-fit";
import { Phone } from "lucide-react";
import { logActivity } from "@/app/actions/contacts";
import { Button, Input, Select } from "@/components/ui";
import { FOLLOW_UPS, dateIn } from "@/components/quick-add";
import clsx from "clsx";
import { useT } from "@/components/i18n-provider";
import { ACTIVITY_OUTCOMES, ACTIVITY_TYPES } from "@/lib/picklists";

/** One-tap "log a call" with outcome and next step, used on lists and My day. */
export function LogCall({ contactId, companyId, compact = false, label }: { contactId?: string; companyId?: string; compact?: boolean; label?: string }) {
  const { t, lang } = useT();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [due, setDue] = useState("");
  const [err, setErr] = useState("");
  // When it happened: now by default; yesterday or any past day for calls and visits logged after the fact.
  const [on, setOn] = useState("");
  const alertOnce = (m: string) => setErr(m);
  const panel = useRef<HTMLFormElement>(null);
  useFitInView(panel, open);
  return (
    <div className="relative">
      <Button type="button" size="sm" variant="secondary" onClick={() => setOpen((o) => !o)} title={t.logCall}>
        <Phone size={13} /> {!compact && (label ?? t.logCall)}
      </Button>
      {open && (
        <form
          ref={panel}
          action={(f) => start(async () => {
            try {
              const r = await logActivity(f);
              if (r?.error) return alertOnce(r.error);
              setOpen(false);
              setDue("");
              setOn("");
            } catch {
              alertOnce(lang === "it" ? "Se perdió la conexión. Recarga la página e intenta de nuevo." : "Lost connection. Reload the page and try again.");
            }
          })}
          className="absolute right-0 z-40 mt-1 w-80 max-w-[calc(100vw-2rem)] space-y-2 rounded-xl border border-line bg-white p-3 shadow-lg"
        >
          {contactId && <input type="hidden" name="contact_id" value={contactId} />}
          {companyId && <input type="hidden" name="company_id" value={companyId} />}
          <div className="grid grid-cols-2 gap-2">
            <Select name="type" defaultValue="call">{ACTIVITY_TYPES.filter((a) => a.value !== "note").map((a) => <option key={a.value} value={a.value}>{a[lang]}</option>)}</Select>
            <Select name="outcome" defaultValue="reached">{ACTIVITY_OUTCOMES.map((a) => <option key={a.value} value={a.value}>{a[lang]}</option>)}</Select>
          </div>
          <div className="flex flex-wrap items-center gap-1">
            {[{ v: "", en: "Now", it: "Ahora" }, { v: dateIn(-1), en: "Yesterday", it: "Ayer" }, { v: dateIn(-2), en: "2 days ago", it: "Hace 2 días" }].map((w) => (
              <button type="button" key={w.en} onClick={() => setOn(w.v)} className={clsx("rounded-full border px-2 py-1 text-[11px]", on === w.v ? "border-stone-700 bg-stone-700 text-white" : "border-line text-stone-700")}>{w[lang]}</button>
            ))}
            <DateInput notAfterToday size="sm" value={on} onChange={setOn} lang={lang} label={lang === "it" ? "Fecha" : "Date"} placeholder={lang === "it" ? "Otro día" : "Other day"} className="ml-auto" />
          </div>
          {on && <input type="hidden" name="occurred_at" value={new Date(`${on}T12:00`).toISOString()} />}
          <Input name="body" placeholder={t.notes} />
          <div className="flex flex-wrap gap-1">
            {FOLLOW_UPS.map((f) => (
              <button type="button" key={f.days} onClick={() => setDue(dateIn(f.days))} className={clsx("rounded-full border px-2 py-1 text-[11px]", due === dateIn(f.days) ? "border-brand-600 bg-brand-600 text-white" : "border-line text-stone-700")}>{f[lang]}</button>
            ))}
          </div>
          <div className="grid grid-cols-5 gap-2">
            <Input name="next_step" placeholder={t.nextStep} className="col-span-3" />
            <DateInput future name="next_step_at" value={due} onChange={setDue} lang={lang} className="col-span-2" placeholder={lang === "it" ? "Cuándo" : "When"} />
          </div>
          {err && <p className="text-xs text-red-700">{err}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>{t.cancel}</Button>
            <Button size="sm" disabled={pending}>{t.save}</Button>
          </div>
        </form>
      )}
    </div>
  );
}
