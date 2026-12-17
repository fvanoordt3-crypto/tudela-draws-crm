"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { FileText, Send } from "lucide-react";
import { attachmentLinksText, sendDirectEmail } from "@/app/actions/direct-email";
import { listEmailTemplates } from "@/app/actions/campaigns";
import { Button, Input, Textarea } from "@/components/ui";
import { insertField, LintNotes, MergeFieldChips, SaveAsTemplate, TemplateChooser } from "@/components/email-tools";
import { renderMerge, type MergeVars } from "@/lib/merge";
import { lintCampaign } from "@/lib/campaign-lint";
import type { TemplateChoice } from "@/lib/campaign-templates";
import { AttachFiles } from "@/components/attach-files";
import { fileKind, type Attachment } from "@/lib/email-attachments";
import { personalEmail } from "@/lib/personal-email";
import { Eye, Trash2, X } from "lucide-react";
import { clearDraft, readDraft, writeDraft } from "@/lib/drafts";
import { hasSignature, useMySignature } from "@/components/use-signature";
import { withSignature } from "@/lib/signature";

type EmailDraft = { subject: string; body: string; files: Attachment[] };
/** Where this contact's unsent email is kept (lib/drafts.ts). */
export const emailDraftKey = (contactId: string) => `email:${contactId}`;

/**
 * Write and send an email right here; it goes from the rep's own mailbox and is logged on the contact.
 * Same tools as the Email tab (components/email-tools.tsx): templates, name fields, checks, save as
 * template, files from the sales folder, uploads and a price list from the catalog, plus a preview.
 */
export function SendEmail({ contactId, to, from, lang, vars, onClose, onOpenedInApp, initialFiles, initialSubject }: {
  contactId: string; to: string; from: string; lang: "en" | "it";
  /** e.g. a price list made in the Catalog for this contact */
  initialFiles?: Attachment[]; initialSubject?: string;
  /** no mailbox connected: the email opens in the rep's own mail app instead, and is logged on tap (with Undo) */
  onOpenedInApp?: (subject: string, body: string) => void;
  /** This contact's details, used to fill {first}, {company}… */
  vars: { first?: string | null; last?: string | null; full?: string | null; company?: string | null; city?: string | null; state?: string | null; me?: string | null }; onClose: () => void;
}) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  // A saved signature goes underneath when sending; without one the box starts with the rep's name as a sign-off.
  const mySig = useMySignature();
  const sigOn = hasSignature(mySig.signature);
  const sign = vars.me && mySig.loaded && !sigOn ? `\n\n${vars.me}` : "";
  const [useSig, setUseSig] = useState(true);
  // An unsent email for this contact (Back, a reload or Close kept it): carry on where the rep left off.
  const draftKey = emailDraftKey(contactId);
  // Checked piece by piece: a draft saved by an older version never breaks the writer.
  const [kept] = useState((): EmailDraft | null => {
    const d = readDraft<unknown>(draftKey)?.data as Record<string, unknown> | null | undefined;
    if (!d || typeof d !== "object") return null;
    return {
      subject: typeof d.subject === "string" ? d.subject : "",
      body: typeof d.body === "string" ? d.body : "",
      files: Array.isArray(d.files) ? (d.files as Attachment[]).filter((f) => f && typeof f === "object" && typeof f.path === "string") : [],
    };
  });
  const [subject, setSubject] = useState(kept?.subject || initialSubject || "");
  const [body, setBody] = useState(kept?.body || sign);
  const [files, setFiles] = useState<Attachment[]>(() => {
    const out = [...(kept?.files ?? [])];
    for (const f of initialFiles ?? []) if (!out.some((x) => x.path === f.path)) out.push(f);
    return out;
  });
  const empty = !subject.trim() && (!body.trim() || body.trim() === sign.trim()) && !files.length;
  useEffect(() => { writeDraft<EmailDraft>(draftKey, empty ? null : { subject, body, files }); }, [draftKey, subject, body, files, empty]);
  const discard = () => { clearDraft(draftKey); setSubject(""); setBody(sign); setFiles([]); onClose(); };
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const [preview, setPreview] = useState(false);
  const [showTemplates, setShowTemplates] = useState(false);
  const [templates, setTemplates] = useState<TemplateChoice[] | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const subjRef = useRef<HTMLInputElement>(null);
  const mv: MergeVars = { ...vars };
  // What the customer actually gets: fields filled with this contact's details.
  const outSubject = renderMerge(subject, mv).trim();
  const outBody = renderMerge(body, mv).trim();
  // The Email tab's checks; "no name" is skipped when the rep already wrote the person's name.
  const lint = useMemo(() => {
    if (!body.trim()) return [];
    const named = !!vars.first && body.toLowerCase().includes(vars.first.toLowerCase());
    return lintCampaign(subject, body).filter((l) => !(named && l.en.startsWith("No name")) && !l.en.startsWith("The subject is empty"));
  }, [subject, body, vars.first]);
  const blocked = lint.some((l) => l.level === "block");
  const openTemplates = () => {
    setShowTemplates((x) => !x);
    if (!templates) start(async () => setTemplates(await listEmailTemplates(lang)));
  };
  const pickTemplate = (t: TemplateChoice) => { setSubject(t.subject); setBody(t.body); setShowTemplates(false); };
  const send = () => start(async () => {
    const r = await sendDirectEmail(contactId, outSubject, outBody, files, { signature: useSig });
    if (r.error) { setMsg({ ok: false, text: r.error }); return; }
    if (r.logError) { setMsg({ ok: false, text: L(`Sent from ${r.from}, but the CRM couldn't log it (${r.logError}). Log it in the box below.`, `Enviado desde ${r.from}, pero el CRM no lo registró (${r.logError}). Regístralo en el recuadro de abajo.`) }); return; }
    setMsg({ ok: true, text: L(`Sent from ${r.from} and logged on this contact.`, `Enviado desde ${r.from} y registrado en el contacto.`) });
    setSubject(""); setBody(""); setFiles([]); clearDraft(draftKey);
    setTimeout(onClose, 2500);
  });
  const inApp = !from;
  const openInApp = () => start(async () => {
    let text = outBody;
    if (files.length) {
      const r = await attachmentLinksText(files);
      if (r.error) { setMsg({ ok: false, text: r.error }); return; }
      text = `${text}\n\n${r.text ?? ""}`.trim();
    }
    window.location.href = `mailto:${to}?subject=${encodeURIComponent(outSubject)}&body=${encodeURIComponent(text)}`;
    setMsg({ ok: true, text: L("Opened in your email app. Press Send there.", "Abierto en tu app de correo. Presiona Enviar ahí.") });
    onOpenedInApp?.(outSubject, outBody);
  });
  return (
    <div className="space-y-2 rounded-xl border border-brand-100 bg-brand-50 p-3 text-sm">
      {inApp && <a href="/connect" className="block rounded-lg bg-white px-2.5 py-1.5 text-xs font-medium text-brand-700 shadow-sm">{L("Connect your email once (one tap) to send straight from the CRM →", "Conecta tu correo una vez (un toque) para enviar desde el CRM →")}</a>}
      <p className="text-xs text-muted">{inApp ? L(`To ${to} · opens in your own email app (Outlook, Gmail, phone)`, `Para ${to} · se abre en tu app de correo (Outlook, Gmail, celular)`) : L(`To ${to} · from your mailbox ${from}`, `Para ${to} · desde tu bandeja ${from}`)}</p>
      <button type="button" onClick={openTemplates} className="inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-medium hover:bg-stone-50"><FileText size={13} /> {showTemplates ? L("Hide templates", "Ocultar plantillas") : L("Start from a template", "Empezar con una plantilla")}</button>
      {showTemplates && <div className="rounded-xl border border-line bg-white/60 p-2"><TemplateChooser lang={lang} templates={templates} onPick={pickTemplate} /></div>}
      {kept && <p className="text-xs text-emerald-700">{L("Your unsent draft is back, just as you left it.", "Tu borrador sin enviar volvió, como lo dejaste.")}</p>}
      {/* Phones: the name/company fields fold away so the message box has room. */}
      <details className="group sm:hidden">
        <summary className="cursor-pointer list-none text-xs font-medium text-brand-700">+ {L("Insert name, company…", "Insertar nombre, empresa…")}</summary>
        <div className="mt-1.5"><MergeFieldChips lang={lang} onInsert={(k) => insertField(k, bodyRef.current, body, setBody)} hint={L("Tap a field to drop in this contact's details:", "Toca un campo para insertar los datos del contacto:")} /></div>
      </details>
      <div className="hidden sm:block"><MergeFieldChips lang={lang} onInsert={(k) => insertField(k, bodyRef.current, body, setBody)} hint={L("Tap a field to drop in this contact's details:", "Toca un campo para insertar los datos del contacto:")} /></div>
      <div className="flex gap-2">
        <Input ref={subjRef} value={subject} onChange={(e) => setSubject(e.target.value)} placeholder={L("Subject", "Asunto")} className="flex-1" />
        <button type="button" className="rounded-lg border border-line bg-white px-2 text-xs" onClick={() => insertField("first", subjRef.current, subject, setSubject)}>+ {L("Name", "Nombre")}</button>
      </div>
      <Textarea ref={bodyRef} rows={7} value={body} onChange={(e) => setBody(e.target.value)} placeholder={L("Message", "Mensaje")} />
      <div className="rounded-xl border border-dashed border-line bg-white/60 p-2.5">
        <p className="mb-1.5 text-xs font-medium">{L("Attachments: catalog, sell sheet, flyer, price list", "Adjuntos: catálogo, ficha de producto, volante, lista de precios")}</p>
        <AttachFiles lang={lang} value={files} onChange={setFiles} customer={vars.company} />
      </div>
      {!inApp && mySig.loaded && (sigOn
        ? <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={useSig} onChange={(e) => setUseSig(e.target.checked)} /> {L("Add my signature", "Agregar mi firma")} <a href="/account#signature" className="text-muted underline">{L("edit", "editar")}</a></label>
        : <a href="/account#signature" className="block text-xs text-brand-700">{L("+ Add your email signature once (Settings)", "+ Agrega una vez tu firma de correo (Configuración)")}</a>)}
      <LintNotes lang={lang} items={lint} />
      <div className="flex flex-wrap items-center gap-2">
        {inApp
          ? <Button size="sm" disabled={pending || !subject.trim() || !body.trim() || blocked} onClick={openInApp}><Send size={14} /> {pending ? L("Preparing…", "Preparando…") : L("Open in my email app", "Abrir en mi app de correo")}</Button>
          : <Button size="sm" disabled={pending || !subject.trim() || !body.trim() || blocked} onClick={send}><Send size={14} /> {pending ? L("Sending…", "Enviando…") : L("Send", "Enviar")}</Button>}
        <Button size="sm" variant="secondary" disabled={!body.trim()} onClick={() => setPreview((p) => !p)}><Eye size={14} /> {preview ? L("Hide preview", "Ocultar vista previa") : L("Preview", "Vista previa")}</Button>
        <Button size="sm" variant="secondary" className="border-stone-300 text-stone-800" onClick={onClose} title={empty ? undefined : L("Your draft is kept until you send or discard it", "El borrador se queda hasta que lo envíes o lo descartes")}><X size={14} strokeWidth={2.25} /> {L("Close", "Cerrar")}</Button>
        {!empty && <button type="button" onClick={discard} className="ml-auto inline-flex items-center gap-1 text-xs text-muted hover:text-red-700"><Trash2 size={13} /> {L("Discard draft", "Descartar borrador")}</button>}
      </div>
      {body.trim() && <SaveAsTemplate lang={lang} subject={subject} body={body} />}
      {preview && body.trim() && (
        // Exactly what the customer receives: same layout the server sends, attachments as download links.
        <div className="overflow-hidden rounded-lg border border-line bg-white">
          <div className="border-b border-line px-3 py-2 text-xs text-stone-600">
            <p><b className="font-medium">{L("To", "A")}:</b> {to}{from && <> · <b className="font-medium">{L("From", "De")}:</b> {from}</>}</p>
            <p><b className="font-medium">{L("Subject", "Asunto")}:</b> {outSubject || <span className="text-red-700">{L("(no subject yet)", "(falta el asunto)")}</span>}</p>
          </div>
          <iframe title={L("Email preview", "Vista previa del correo")} sandbox="" className="h-56 w-full"
            srcDoc={withSignature(personalEmail(outBody, files.map((f) => ({ name: f.name, url: "#", size: f.size, kind: fileKind(f) }))), !inApp && useSig ? mySig.signature : null).html} />
        </div>
      )}
      {msg && <p className={msg.ok ? "text-xs text-emerald-700" : "text-xs text-red-700"}>{msg.text}</p>}
    </div>
  );
}
