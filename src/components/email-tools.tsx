"use client";

import { useState, useTransition, type RefObject } from "react";
import clsx from "clsx";
import { saveTemplate } from "@/app/actions/campaigns";
import { Button, Input } from "@/components/ui";
import { MERGE_FIELDS } from "@/lib/merge";
import { TEMPLATE_CATEGORIES, type TemplateChoice } from "@/lib/campaign-templates";
import type { LintItem } from "@/lib/campaign-lint";

// The writing tools shared by the Email tab (campaigns) and the email on a contact page,
// so both always offer the same options: templates, name fields, checks, "save as my template", files.

type L = "en" | "it";

/** Puts {key} where the cursor is in a box (or at the end) and keeps typing after it. */
export function insertField(key: string, el: HTMLInputElement | HTMLTextAreaElement | null, value: string, set: (v: string) => void) {
  const tag = `{${key}}`;
  const s = el?.selectionStart ?? value.length, e = el?.selectionEnd ?? value.length;
  set(value.slice(0, s) + tag + value.slice(e));
  requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(s + tag.length, s + tag.length); });
}

/** Ready-made and saved templates, grouped by category chips. */
export function TemplateChooser({ lang, templates, onPick, disabled }: { lang: L; templates: TemplateChoice[] | null; onPick: (t: TemplateChoice) => void; disabled?: boolean }) {
  const Lx = (en: string, it: string) => (lang === "it" ? it : en);
  const [cat, setCat] = useState("");
  if (templates === null) return <p className="text-xs text-muted">{Lx("Loading templates…", "Cargando plantillas…")}</p>;
  const shown = templates.filter((t) => !cat || t.category === cat);
  return (
    <div>
      <div className="mb-2 flex flex-wrap gap-1.5">
        <button type="button" onClick={() => setCat("")} className={clsx("rounded-full border px-3 py-1 text-xs", !cat ? "border-brand-600 bg-brand-600 text-white" : "border-line bg-white")}>{Lx("All", "Todos")}</button>
        {TEMPLATE_CATEGORIES.filter((c) => templates.some((t) => t.category === c.value)).map((c) => (
          <button key={c.value} type="button" onClick={() => setCat(c.value)} className={clsx("rounded-full border px-3 py-1 text-xs", cat === c.value ? "border-brand-600 bg-brand-600 text-white" : "border-line bg-white")}>{c[lang]}</button>
        ))}
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {shown.map((t) => (
          <button key={t.id} type="button" disabled={disabled} onClick={() => onPick(t)} className="rounded-xl border border-line bg-white px-3 py-2.5 text-left hover:border-brand-500/60">
            <span className="block text-sm font-medium">{t.name}</span>
            <span className="block truncate text-xs text-muted">{t.subject}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** "+ First name", "+ Company"… chips that drop a field into the message. */
export function MergeFieldChips({ lang, onInsert, hint }: { lang: L; onInsert: (key: string) => void; hint?: string }) {
  return (
    <div>
      <p className="mb-1 text-xs text-muted">{hint ?? (lang === "it" ? "Toca un campo para insertar los datos de cada persona:" : "Tap a field to put each person's own details into the email:")}</p>
      <div className="flex flex-wrap gap-1.5">
        {MERGE_FIELDS.map((f) => <button key={f.key} type="button" onClick={() => onInsert(f.key)} className="rounded-full border border-brand-600/40 bg-brand-50 px-2.5 py-1 text-xs text-brand-700 hover:bg-brand-100">+ {f[lang]}</button>)}
      </div>
    </div>
  );
}

/** Spam / broken-field checks before sending. */
export function LintNotes({ lang, items }: { lang: L; items: LintItem[] }) {
  if (!items.length) return null;
  return (
    <ul className="space-y-1">{items.map((l, i) => <li key={i} className={clsx("rounded-lg px-3 py-1.5 text-xs", l.level === "block" ? "bg-red-50 text-red-800" : "bg-amber-50 text-amber-900")}>{l.level === "block" ? "⛔ " : "⚠ "}{l[lang]}</li>)}</ul>
  );
}

/** Save the subject + message as one of the team's templates (shows under "My templates" everywhere). */
export function SaveAsTemplate({ lang, subject, body, onSaved }: { lang: L; subject: string; body: string; onSaved?: (msg: string) => void }) {
  const Lx = (en: string, it: string) => (lang === "it" ? it : en);
  const [name, setName] = useState("");
  const [msg, setMsg] = useState("");
  const [pending, start] = useTransition();
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={Lx("Save as my template…", "Guardar como mi plantilla…")} className="max-w-[14rem]" />
        <Button type="button" variant="secondary" size="sm" disabled={pending || !name.trim() || !body.trim()} onClick={() => start(async () => {
          const r = await saveTemplate(name, "general", subject, body);
          const text = "error" in r && r.error ? r.error : Lx("Template saved. You will find it under “My templates”.", "Plantilla guardada. La encuentras en “Mis plantillas”.");
          setMsg(text); onSaved?.(text); if (!("error" in r && r.error)) setName("");
        })}>{Lx("Save template", "Guardar plantilla")}</Button>
      </div>
      {msg && !onSaved && <p className="text-xs text-muted">{msg}</p>}
    </div>
  );
}

export type FieldRef = RefObject<HTMLInputElement | HTMLTextAreaElement | null>;
