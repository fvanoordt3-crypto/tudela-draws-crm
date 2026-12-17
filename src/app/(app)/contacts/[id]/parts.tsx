"use client";

import { AddressSearch, fillFormFields } from "@/components/address-search";
import { DateInput, DateTimeInput } from "@/components/date-input";
import { COUNTRY_CODES, countryName } from "@/lib/countries";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { UserRoundSearch } from "lucide-react";
import { addTask, archiveContact, setContactQuick, confirmJobChange, dismissJobAlert, logActivity, setEmailStatus, updateContact } from "@/app/actions/contacts";
import { Button, Input, Label, Select, Textarea } from "@/components/ui";
import { Dictate } from "@/components/dictate";
import { NoteFollowUpChips } from "@/components/note-follow-ups";
import type { NoteFollowUp } from "@/lib/note-follow-ups";
import { CompanyPicker } from "@/components/company-picker";
import { Modal } from "@/components/modal";
import { FOLLOW_UPS, dateIn } from "@/components/quick-add";
import { useT } from "@/components/i18n-provider";
import { pageSave, usePageSave } from "@/lib/page-save";
import { SaveMessage, useSaveAll } from "@/components/save-all";
import { ACTIVITY_OUTCOMES, ACTIVITY_TYPES, BUYING_ROLES, CHANNELS, CONTACT_STATUSES, RELATIONSHIPS, type PickOption } from "@/lib/picklists";
import { PROVINCES } from "@/lib/provinces";

function Options({ list, empty = true }: { list: PickOption[]; empty?: boolean }) {
  const { lang } = useT();
  return (
    <>
      {empty && <option value="">—</option>}
      {list.filter((o) => !o.archived).map((o) => <option key={o.value} value={o.value}>{o[lang]}</option>)}
    </>
  );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function ContactEditForm({ contact: c, readOnly, canArchive }: { contact: any; readOnly: boolean; canArchive: boolean }) {
  const { t, lang } = useT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const router = useRouter();
  const [, startArchive] = useTransition();
  const formRef = useRef<HTMLFormElement>(null);
  const dirtyRef = useRef(false);
  const { busy, message } = usePageSave();
  const saveAll = useSaveAll();
  const setDirty = (d: boolean) => { dirtyRef.current = d; pageSave.changed(); };
  // The details join the page-wide Save: any Save button on the page saves them, then the Log box.
  useEffect(() => {
    if (readOnly) return;
    return pageSave.register({
      id: "details",
      order: 0,
      dirty: () => dirtyRef.current,
      save: async () => {
        if (!formRef.current) return { ok: true };
        const r = await updateContact(c.id, new FormData(formRef.current));
        if (r.error) return { ok: false, error: r.error === "duplicate_email" ? t.duplicateWarning : r.error };
        dirtyRef.current = false;
        return { ok: true, done: L("Details saved", "Datos guardados") };
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.id, readOnly, lang]);
  // A one-tap change at the top of the page (buying role, relationship) shows here at once, so a later
  // Save does not write the old value back. That was the "decision maker doesn't stick" bug.
  useEffect(() => {
    const on = (e: Event) => {
      const { field, value } = (e as CustomEvent<{ field: string; value: string | null }>).detail;
      const el = formRef.current?.elements.namedItem(field) as HTMLSelectElement | null;
      if (el) el.value = value ?? "";
      const orig = formRef.current?.elements.namedItem(`orig_${field}`) as HTMLInputElement | null;
      if (orig) orig.value = value ?? "";
    };
    window.addEventListener("contact:quick", on);
    return () => window.removeEventListener("contact:quick", on);
  }, []);
  return (
    <form
      ref={formRef}
      onSubmit={(e) => { e.preventDefault(); void saveAll(["details"]); }}
      onChange={() => setDirty(true)}
      className="space-y-3"
    >
      {readOnly && <p className="rounded-lg bg-stone-50 px-3 py-2 text-xs text-muted">{L("Read only: your account can view contacts but not change them.", "Solo lectura: tu cuenta puede ver los contactos pero no editarlos.")}</p>}
      {/* What the form showed when it opened: the server only writes these picklists when they were changed here. */}
      <input type="hidden" name="orig_status" defaultValue={c.status ?? ""} />
      <input type="hidden" name="orig_relationship" defaultValue={c.relationship ?? ""} />
      <input type="hidden" name="orig_buying_role" defaultValue={c.buying_role ?? ""} />
      <fieldset disabled={readOnly} className="space-y-3 disabled:opacity-70">
        <div className="grid grid-cols-2 gap-2">
          <label><Label>{t.firstName}</Label><Input name="first_name" defaultValue={c.first_name} /></label>
          <label><Label>{t.lastName}</Label><Input name="last_name" defaultValue={c.last_name} /></label>
        </div>
        <div className="block"><Label>{t.company}</Label>
          {/* Same picker as + New: existing companies drop down while typing, so the person lands on the right account. */}
          <CompanyPicker placeholder="Olas Surf Shop" initial={c.company_id && c.company_name ? { id: c.company_id, name: c.company_name, city: null, province: null, channel: null, contacts: 0 } : null} initialText={c.company_name} onPick={() => setDirty(true)} />
          {!c.company_name && <p className="mt-1 text-xs text-muted">{L("Tip: put every person under their company, so the company page shows all its people and activity.", "Consejo: si es un cliente empresa, ponlo bajo su empresa, así la página de la empresa muestra todas las personas y actividades.")}</p>}
        </div>
        <label className="block"><Label>{t.jobTitle}</Label><Input name="job_title" defaultValue={c.job_title ?? ""} /></label>
        <label className="block"><Label>{t.email}</Label><Input name="email" type="email" defaultValue={c.email ?? ""} /></label>
        <label className="block"><Label hint={t.optional}>{lang === "it" ? "Correo personal" : "Personal email"}</Label><Input name="email_personal" type="email" defaultValue={c.email_personal ?? ""} /></label>
        <div className="grid grid-cols-2 gap-2">
          <label><Label>{t.mobile}</Label><Input name="mobile" defaultValue={c.mobile ?? ""} /></label>
          <label><Label>{t.phone}</Label><Input name="phone" defaultValue={c.phone ?? ""} /></label>
        </div>
        <label className="block"><Label>{t.linkedin}</Label><Input name="linkedin_url" defaultValue={c.linkedin_url ?? ""} placeholder="https://www.linkedin.com/in/…" /></label>
        <label className="block"><Label hint={t.optional}>Instagram</Label><Input name="instagram" defaultValue={c.custom?.instagram ?? ""} placeholder="@handle" /></label>
        <label className="block"><Label hint={t.optional}>Facebook</Label><Input name="facebook" defaultValue={c.custom?.facebook ?? ""} placeholder="facebook.com/usuario" /></label>
        <label className="block"><Label hint={L("for the birthday WhatsApp", "para el saludo de cumpleaños por WhatsApp")}>{L("Birthday", "Cumpleaños")}</Label><Input name="birthday" type="date" defaultValue={c.birthday ?? ""} /></label>
        <div className="grid grid-cols-2 gap-2">
          <label><Label>{t.channel}</Label><Select name="channel" defaultValue={c.channel ?? ""}><Options list={CHANNELS} /></Select></label>
          <label><Label>{t.status}</Label><Select name="status" defaultValue={c.status}><Options list={CONTACT_STATUSES} empty={false} /></Select></label>
          <label><Label>{t.relationship}</Label><Select name="relationship" defaultValue={c.relationship ?? ""}><Options list={RELATIONSHIPS} /></Select></label>
          <label><Label>{lang === "it" ? "Rol de compra" : "Buying role"}</Label><Select name="buying_role" defaultValue={c.buying_role ?? ""}><Options list={BUYING_ROLES} /></Select></label>
          <label><Label>{lang === "it" ? "Ciudad" : "City"}</Label><AddressSearch mode="city" name="city" defaultValue={c.city ?? ""} lang={lang === "it" ? "it" : "en"} onPick={(h, el) => fillFormFields(el, { province: h.country === "PE" ? h.state : "", country: h.country || undefined })} /></label>
          <label><Label>{t.province}</Label>
            <Select name="province" defaultValue={c.province ?? ""}>
              <option value="">—</option>
              {PROVINCES.map((p) => <option key={p.code} value={p.code}>{p.code} · {p.name}</option>)}
            </Select>
          </label>
          <label><Label>{lang === "it" ? "País" : "Country"}</Label>
            <Select name="country" defaultValue={c.custom?.country ?? "PE"}>
              {COUNTRY_CODES.map((code) => <option key={code} value={code}>{countryName(code, lang === "it" ? "it" : "en")}</option>)}
            </Select>
          </label>
        </div>
        <label className="block"><Label hint="a, b, c">{t.tags}</Label><Input name="tags" defaultValue={(c.tags ?? []).join(", ")} /></label>
        <div className="grid grid-cols-5 gap-2">
          <label className="col-span-3"><Label>{t.nextStep}</Label><Input name="next_step" defaultValue={c.next_step ?? ""} /></label>
          <label className="col-span-2"><Label>{t.due}</Label><DateInput future name="next_step_at" defaultValue={c.next_step_at ?? ""} lang={lang} /></label>
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="do_not_contact" defaultChecked={c.do_not_contact} /> {lang === "it" ? "No contactar (pidió no recibir mensajes)" : "Do not contact (GDPR objection)"}</label>
      </fieldset>
      {!readOnly && (
        <>
          <SaveMessage message={message} />
          <Button disabled={busy} className="w-full py-3 text-base">{busy ? L("Saving…", "Guardando…") : L("Save changes", "Guardar cambios")}</Button>
          {canArchive && (
            <div className="text-right">
              <Button type="button" variant="ghost" size="sm" onClick={() => confirm(L(`Archive ${c.full_name}? The contact disappears from lists; a manager can bring it back.`, `¿Archivar a ${c.full_name}? El contacto desaparece de las listas; un encargado puede recuperarlo.`)) && startArchive(async () => { await archiveContact(c.id); router.push("/contacts"); })}>{t.archive}</Button>
            </div>
          )}
        </>
      )}
    </form>
  );
}

export function ActivityForm({ contactId, companyId }: { contactId: string; companyId: string | null }) {
  const { t, lang } = useT();
  const [type, setType] = useState("call");
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const [key, setKey] = useState(0);
  const [due, setDue] = useState("");
  const [noteText, setNoteText] = useState("");
  // "Call him next Tuesday" in the notes: the chip fills the next step and its date (saved with Log).
  const pickFollowUp = (f: NoteFollowUp) => {
    setDue(f.date);
    const next = formRef.current?.elements.namedItem("next_step") as HTMLInputElement | null;
    if (next && !next.value.trim()) next.value = f.sentence.slice(0, 120);
    pageSave.changed();
  };
  const { busy } = usePageSave();
  const saveAll = useSaveAll();
  const [err, setErr] = useState("");
  // Something typed or picked in the box (notes, outcome, next step, date). The type chip alone is not
  // a log entry, so an untouched box never creates an empty activity when the page is saved.
  const hasEntry = () => {
    const f = formRef.current;
    if (!f) return false;
    return ["body", "outcome", "next_step", "next_step_at"].some((n) => String((f.elements.namedItem(n) as HTMLInputElement | null)?.value ?? "").trim() !== "");
  };
  useEffect(() => pageSave.changed(), [due]);
  useEffect(() => pageSave.register({
    id: "log",
    order: 1,
    dirty: hasEntry,
    save: async () => {
      if (!formRef.current) return { ok: true };
      setErr("");
      const r = await logActivity(new FormData(formRef.current));
      if (r?.error) { setErr(r.error); return { ok: false, error: r.error }; }
      setDue("");
      setNoteText("");
      setKey((k) => k + 1);
      const what = ACTIVITY_TYPES.find((a) => a.value === type)?.[lang] ?? "";
      return { ok: true, done: lang === "it" ? `${what} registrada` : `${what} logged` };
    },
  }), [type, lang]);
  // The Log button logs even an empty box (a quick "called"), and also saves anything unsaved above.
  const submit = () => void saveAll(["log"]);
  return (
    <form key={key} ref={formRef} onSubmit={(e) => { e.preventDefault(); submit(); }} onInput={() => pageSave.changed()} onChange={() => pageSave.changed()} className="space-y-2">
      <input type="hidden" name="contact_id" value={contactId} />
      {companyId && <input type="hidden" name="company_id" value={companyId} />}
      <div className="flex flex-wrap gap-1.5">
        {ACTIVITY_TYPES.map((a) => (
          <button type="button" key={a.value} onClick={() => setType(a.value)} className={`rounded-full border px-2.5 py-1 text-xs ${type === a.value ? "border-brand-600 bg-brand-600 text-white" : "border-line bg-white"}`}>{a[lang]}</button>
        ))}
        <input type="hidden" name="type" value={type} />
      </div>
      <div className="relative">
        <Textarea ref={bodyRef} name="body" rows={2} placeholder={t.notes} className="pr-20" onInput={(e) => setNoteText(e.currentTarget.value)} />
        <span className="absolute right-1.5 top-1"><Dictate target={bodyRef} /></span>
      </div>
      <NoteFollowUpChips text={noteText} picked={due ? [due] : []} onPick={pickFollowUp} />
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
        {type !== "note" && <Select name="outcome" defaultValue=""><option value="">{t.outcome}</option>{ACTIVITY_OUTCOMES.map((o) => <option key={o.value} value={o.value}>{o[lang]}</option>)}</Select>}
        <Input name="next_step" placeholder={t.nextStep} className="sm:col-span-2" />
        <DateInput future name="next_step_at" value={due} onChange={setDue} lang={lang} />
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-xs text-muted">{lang === "it" ? "Volver a contactar:" : "Follow up:"}</span>
        {FOLLOW_UPS.map((f) => (
          <button type="button" key={f.days} onClick={() => setDue(due === dateIn(f.days) ? "" : dateIn(f.days))} className={`rounded-full border px-2.5 py-1 text-xs ${due === dateIn(f.days) ? "border-brand-600 bg-brand-600 text-white" : "border-line bg-white text-stone-700"}`}>{f[lang]}</button>
        ))}
      </div>
      {err && <p className="text-sm text-red-700">{err}</p>}
      <div className="flex items-center justify-between">
        <label className="flex items-center gap-2 text-xs text-muted"><input type="checkbox" name="private" defaultChecked={type === "note"} /> {t.privateNote}</label>
        <Button disabled={busy}>{busy ? "…" : t.logActivity}</Button>
      </div>
    </form>
  );
}

export function TaskForm({ contactId }: { contactId: string }) {
  const { t } = useT();
  const [key, setKey] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <form key={key} action={(f) => start(async () => {
      // datetime-local has no time zone: turn the rep's local time into an exact moment before saving.
      const local = String(f.get("due_at") ?? "");
      if (local) f.set("due_at", new Date(local).toISOString());
      const r = await addTask(f);
      if (r && "error" in r && r.error) { setErr(r.error); return; }
      setErr(null);
      setKey((k) => k + 1);
    })} className="space-y-2">
      <input type="hidden" name="contact_id" value={contactId} />
      <Input name="title" placeholder={t.addTask} required />
      <div className="flex gap-2">
        <DateTimeInput name="due_at" future className="min-w-0 flex-1" />
        <Button variant="secondary" disabled={pending}>+</Button>
      </div>
      {err && <p className="text-sm text-red-700">{err}</p>}
    </form>
  );
}

export function EmailActions({ contactId, status }: { contactId: string; status: string }) {
  const { t, lang } = useT();
  const [pending, start] = useTransition();
  return (
    <div className="mt-3 flex gap-2">
      {status !== "bounced" ? (
        <Button size="sm" variant="secondary" disabled={pending} onClick={() => start(() => setEmailStatus(contactId, "bounced"))}>{t.markBounced}</Button>
      ) : (
        <Button size="sm" variant="secondary" disabled={pending} onClick={() => start(() => setEmailStatus(contactId, "valid"))}>{lang === "it" ? "Funciona de nuevo" : "Works again"}</Button>
      )}
    </div>
  );
}

/** Job change: shown as an alert (from a bounce or auto-reply) or as a "changed job?" link. */
export function JobChangeBox({ alertId, contactId, detail, canEdit }: { alertId: string | null; contactId: string; detail: string | null; canEdit: boolean }) {
  const { t, lang } = useT();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const form = (
    <form action={(f) => start(async () => { await confirmJobChange(alertId ?? "", contactId, f); setOpen(false); })} className="mt-3 grid gap-2 sm:grid-cols-3">
      <Input name="new_company" placeholder={lang === "it" ? "Nueva empresa (si se sabe)" : "New company (if known)"} />
      <Input name="new_title" placeholder={t.jobTitle} />
      <Input name="new_email" type="email" placeholder={lang === "it" ? "Nuevo correo" : "New email"} />
      <p className="text-xs text-muted sm:col-span-2">{lang === "it" ? "Cerramos el trabajo actual en el historial y creamos dos tareas: reconectar y encontrar al reemplazo." : "We close the current job in the history and create two tasks: reconnect and find the replacement."}</p>
      <Button disabled={pending}>{t.confirmJobChange}</Button>
    </form>
  );
  if (!alertId) {
    return open ? (
      <Modal align="center" onClose={() => setOpen(false)} className="max-w-xl"><h3 className="font-semibold">{t.confirmJobChange}</h3>{form}</Modal>
    ) : (
      <button onClick={() => setOpen(true)} className="text-xs text-brand-700 hover:underline">{lang === "it" ? "¿Cambió de trabajo?" : "Changed job?"}</button>
    );
  }
  return (
    <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4">
      <p className="flex items-center gap-2 text-sm font-medium text-amber-900"><UserRoundSearch size={16} /> {lang === "it" ? "Posible cambio de trabajo" : "Possible job change"}</p>
      {detail && <p className="mt-1 text-sm text-amber-900">{detail}</p>}
      {canEdit && (
        <>
          <div className="mt-2 flex gap-2">
            <Button size="sm" onClick={() => setOpen((o) => !o)}>{t.confirmJobChange}</Button>
            <Button size="sm" variant="ghost" disabled={pending} onClick={() => start(() => dismissJobAlert(alertId))}>{t.dismiss}</Button>
          </div>
          {open && form}
        </>
      )}
    </div>
  );
}

/** Role and relationship as one-tap chips at the top of the contact page (no need to scroll to Details). */
export function QuickFacts({ contactId, role, relationship, canEdit }: { contactId: string; role: string | null; relationship: string | null; canEdit: boolean }) {
  const { lang } = useT();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [err, setErr] = useState("");
  const [saved, setSaved] = useState(false);
  const [r, setR] = useState(role);
  const [rel, setRel] = useState(relationship);
  // Each tap saves straight away: no Save button needed here.
  const set = (field: "buying_role" | "relationship", v: string | null) => start(async () => {
    setErr("");
    setSaved(false);
    if (field === "buying_role") setR(v); else setRel(v);
    const res = await setContactQuick(contactId, field, v);
    if ("error" in res && res.error) { setErr(res.error); if (field === "buying_role") setR(role); else setRel(relationship); }
    else { setSaved(true); window.dispatchEvent(new CustomEvent("contact:quick", { detail: { field, value: v } })); }
    router.refresh();
  });
  const chip = (on: boolean) => `rounded-full border px-2.5 py-1 text-xs ${on ? "border-brand-600 bg-brand-600 text-white" : "border-line bg-white text-stone-700 hover:border-brand-500/60"} disabled:opacity-60`;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="w-24 shrink-0 text-xs text-muted">{lang === "it" ? "Rol de compra" : "Buying role"}</span>
        {BUYING_ROLES.map((o) => <button key={o.value} type="button" disabled={!canEdit || pending} onClick={() => set("buying_role", r === o.value ? null : o.value)} className={chip(r === o.value)}>{o[lang]}</button>)}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="w-24 shrink-0 text-xs text-muted">{lang === "it" ? "Relación" : "Relationship"}</span>
        {RELATIONSHIPS.map((o) => <button key={o.value} type="button" disabled={!canEdit || pending} onClick={() => set("relationship", rel === o.value ? null : o.value)} className={chip(rel === o.value)}>{o[lang]}</button>)}
      </div>
      {err && <p className="text-xs text-red-700">{err}</p>}
      {saved && !err && <p className="text-xs font-medium text-emerald-700">{lang === "it" ? "✓ Guardado" : "✓ Saved"}</p>}
    </div>
  );
}
