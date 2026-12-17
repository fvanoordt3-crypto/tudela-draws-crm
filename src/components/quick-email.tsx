"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Check, FileText, Mail, Send, Trash2, X } from "lucide-react";
import { logQuickEmailOpened, quickEmailFrom, sendQuickEmail, attachmentLinksText, type QuickResult } from "@/app/actions/direct-email";
import { findRecipients, listEmailTemplates } from "@/app/actions/campaigns";
import { deleteActivity } from "@/app/actions/contacts";
import { Button, Input, Textarea } from "@/components/ui";
import { Modal, CloseX } from "@/components/modal";
import { AttachFiles } from "@/components/attach-files";
import { TemplateChooser } from "@/components/email-tools";
import { AddGuest } from "@/components/add-guest";
import { useT } from "@/components/i18n-provider";
import { MAX_ATTACHMENTS, type Attachment } from "@/lib/email-attachments";
import type { TemplateChoice } from "@/lib/campaign-templates";
import { clearDraft, readDraft, writeDraft } from "@/lib/drafts";
import { hasSignature, useMySignature } from "@/components/use-signature";

/** Fire this (optionally with { to: [{ email, contactId?, name? }] }) to open the quick email from anywhere. */
export const QUICK_EMAIL_EVENT = "maestri:quick-email";
const DRAFT_KEY = "email:quick";
const MAX = 20; // same as QUICK_MAX in actions/direct-email.ts
const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

export type Rcpt = { email: string; contactId?: string | null; name?: string | null };
type Hit = Awaited<ReturnType<typeof findRecipients>>[number];
type Draft = { to: Rcpt[]; subject: string; body: string; files: Attachment[] };

/** Opens the quick email (top bar "New ▾ → Email", or anywhere else in the app). */
export function openQuickEmail(to?: Rcpt[], files?: Attachment[]) {
  window.dispatchEvent(new CustomEvent(QUICK_EMAIL_EVENT, { detail: { to, files } }));
}

/**
 * New email, as in Gmail/Outlook, from any page: type a name (CRM contacts are suggested) or any address,
 * a subject and a message. It goes from the rep's own mailbox, one copy per person, and is logged on
 * every CRM contact it went to. Without a connected mailbox it opens in the rep's own mail app.
 * Mounted once in the app layout; the unsent draft is kept (Close, Back, reload) until sent or discarded.
 */
export function QuickEmail() {
  const { lang: rawLang } = useT();
  const lang = rawLang === "it" ? "it" : "en";
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState<string | null | undefined>(undefined);
  const [to, setTo] = useState<Rcpt[]>([]);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [files, setFiles] = useState<Attachment[]>([]);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [done, setDone] = useState<{ sent: NonNullable<QuickResult["sent"]>; failed: NonNullable<QuickResult["failed"]>; from: string; inApp?: { ids: string[] } } | null>(null);
  const [showTemplates, setShowTemplates] = useState(false);
  const [templates, setTemplates] = useState<TemplateChoice[] | null>(null);
  const [pending, start] = useTransition();
  const findRef = useRef<HTMLInputElement>(null);
  const loaded = useRef(false);
  const [useSig, setUseSig] = useState(true);

  const empty = !to.length && !subject.trim() && !body.trim() && !files.length;
  // Keep the unsent email (lib/drafts.ts) so Back, Close or a reload never lose it.
  useEffect(() => { if (loaded.current && !done) writeDraft<Draft>(DRAFT_KEY, empty ? null : { to, subject, body, files }, open); }, [to, subject, body, files, empty, open, done]);

  const show = (preset?: Rcpt[], presetFiles?: Attachment[]) => {
    if (!loaded.current) {
      const d = readDraft<Draft>(DRAFT_KEY)?.data;
      if (d && typeof d === "object") {
        setTo(Array.isArray(d.to) ? d.to.filter((r) => r && typeof r.email === "string") : []);
        setSubject(typeof d.subject === "string" ? d.subject : "");
        setBody(typeof d.body === "string" ? d.body : "");
        setFiles(Array.isArray(d.files) ? d.files.filter((f) => f && typeof f.path === "string") : []);
      }
      loaded.current = true;
    }
    if (preset?.length) setTo((cur) => [...cur, ...preset.filter((p) => !cur.some((c) => c.email === p.email.toLowerCase())).map((p) => ({ ...p, email: p.email.toLowerCase() }))]);
    // Files handed over (e.g. a product's spec sheet from the Catalog) join what is already attached.
    if (presetFiles?.length) setFiles((cur) => [...cur, ...presetFiles.filter((f) => !cur.some((c) => c.path === f.path))].slice(0, MAX_ATTACHMENTS));
    setDone(null); setMsg(null); setOpen(true);
    if (from === undefined) void quickEmailFrom().then((r) => setFrom(r.from)).catch(() => setFrom(null));
    setTimeout(() => findRef.current?.focus(), 50);
  };

  useEffect(() => {
    const onOpen = (e: Event) => { const d = (e as CustomEvent<{ to?: Rcpt[]; files?: Attachment[] }>).detail; show(d?.to, d?.files); };
    window.addEventListener(QUICK_EMAIL_EVENT, onOpen);
    // Keyboard: E opens a new email (N is New contact).
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "e" && !e.metaKey && !e.ctrlKey && !e.altKey && !(e.target as HTMLElement).closest("input,textarea,select,[contenteditable]") && !document.querySelector("[role=dialog]")) { e.preventDefault(); show(); }
    };
    document.addEventListener("keydown", onKey);
    // Reopen if a draft was left open before a reload.
    if (readDraft<Draft>(DRAFT_KEY)?.open) show();
    return () => { window.removeEventListener(QUICK_EMAIL_EVENT, onOpen); document.removeEventListener("keydown", onKey); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const t = q.trim();
    if (t.length < 2 || EMAIL.test(t)) { setHits([]); return; }
    const timer = setTimeout(async () => setHits(await findRecipients(t).catch(() => [])), 220);
    return () => clearTimeout(timer);
  }, [q]);

  const add = (r: Rcpt) => {
    const email = r.email.trim().toLowerCase();
    if (!EMAIL.test(email)) return;
    setTo((cur) => (cur.some((c) => c.email === email) ? cur : [...cur, { ...r, email }]));
    setQ(""); setHits([]);
    findRef.current?.focus();
  };
  // Typed addresses go in on Enter, comma, semicolon or space; a pasted list is split.
  const addTyped = (text: string) => {
    const parts = text.split(/[\s,;]+/).map((s) => s.replace(/^<|>$/g, "")).filter(Boolean);
    const good = parts.filter((p) => EMAIL.test(p));
    good.forEach((p) => add({ email: p }));
    const rest = parts.filter((p) => !EMAIL.test(p)).join(" ");
    setQ(rest);
    return good.length > 0;
  };
  const close = () => { setOpen(false); setShowTemplates(false); if (done) { setDone(null); } };
  const reset = () => { clearDraft(DRAFT_KEY); setTo([]); setSubject(""); setBody(""); setFiles([]); setQ(""); setMsg(null); };
  const discard = () => { reset(); setOpen(false); };

  const ready = to.length > 0 && subject.trim() && body.trim();
  const tooMany = to.length > MAX;

  const send = () => start(async () => {
    setMsg(null);
    const r = await sendQuickEmail(to, subject, body, files, { signature: useSig });
    if (r.error && !r.sent?.length) { setMsg({ ok: false, text: r.error }); return; }
    setDone({ sent: r.sent ?? [], failed: r.failed ?? [], from: r.from ?? from ?? "" });
    if (r.logErrors) setMsg({ ok: false, text: L(`Sent, but ${r.logErrors} could not be logged in the CRM.`, `Enviado, pero ${r.logErrors} no registrados en el CRM.`) });
    reset();
  });

  const openInApp = () => start(async () => {
    setMsg(null);
    let text = body.trim();
    if (files.length) {
      const r = await attachmentLinksText(files);
      if (r.error) { setMsg({ ok: false, text: r.error }); return; }
      text = `${text}\n\n${r.text ?? ""}`.trim();
    }
    window.location.href = `mailto:${to.map((r) => r.email).join(",")}?subject=${encodeURIComponent(subject.trim())}&body=${encodeURIComponent(text)}`;
    const logged = await logQuickEmailOpened(to, subject.trim(), body.trim());
    setDone({ sent: to.map((r) => ({ email: r.email, contactId: (logged.unknown ?? []).includes(r.email) ? null : r.contactId ?? "known", name: r.name ?? null })), failed: [], from: "", inApp: { ids: logged.ids ?? [] } });
    reset();
  });

  const openTemplates = () => {
    setShowTemplates((x) => !x);
    if (!templates) void listEmailTemplates(lang).then(setTemplates).catch(() => setTemplates([]));
  };

  const inApp = from === null;
  const notInCrm = done?.sent.filter((s) => !s.contactId) ?? [];
  const logged = done ? done.sent.length - notInCrm.length : 0;

  return open ? (
    <Modal onClose={close} hideX className="max-w-xl">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-base font-semibold"><Mail size={17} /> {L("New email", "Nuevo correo")}</h2>
        <CloseX onClick={close} />
      </div>

      {done ? (
        <div className="space-y-3 text-sm">
          <p className="flex items-start gap-2 rounded-xl bg-emerald-50 px-3 py-2 text-emerald-900">
            <Check size={16} className="mt-0.5 shrink-0" />
            <span>
              {done.inApp
                ? L("Opened in your email app. Press Send there.", "Abierto en tu app de correo. Presiona Enviar ahí.")
                : L(`Sent to ${done.sent.length} from ${done.from}.`, `Enviado a ${done.sent.length} desde ${done.from}.`)}
              {logged > 0 && L(` Logged on ${logged} CRM contact(s).`, ` Registrado en ${logged} contactos del CRM.`)}
            </span>
          </p>
          {done.inApp && done.inApp.ids.length > 0 && (
            <button type="button" className="text-xs font-medium text-stone-600 underline" onClick={() => { const ids = done.inApp!.ids; setDone({ ...done, inApp: { ids: [] } }); void Promise.all(ids.map((id) => deleteActivity(id))); }}>{L("Undo the log (not sent)", "Deshacer el registro (no enviado)")}</button>
          )}
          {done.failed.length > 0 && <p className="text-xs text-red-700">{L("Not sent:", "No enviado:")} {done.failed.map((f) => `${f.email} (${f.error})`).join(", ")}</p>}
          {notInCrm.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2">
              <p className="mb-1.5 text-xs text-amber-900">{L("Not in the CRM yet, so not logged. Add them in one tap:", "Aún no están en el CRM, así que no se registraron. Agrégalos con un toque:")}</p>
              <ul className="space-y-1">{notInCrm.map((s) => <li key={s.email} className="flex flex-wrap items-center gap-2 text-xs"><span className="truncate">{s.email}</span> <AddGuest email={s.email} lang={lang} /></li>)}</ul>
            </div>
          )}
          {msg && <p className={msg.ok ? "text-xs text-emerald-700" : "text-xs text-red-700"}>{msg.text}</p>}
          <div className="flex gap-2">
            <Button size="sm" onClick={() => { setDone(null); setMsg(null); setTimeout(() => findRef.current?.focus(), 50); }}><Mail size={14} /> {L("Write another", "Escribir otro")}</Button>
            <Button size="sm" variant="secondary" onClick={close}>{L("Done", "Hecho")}</Button>
          </div>
        </div>
      ) : (
        <div className="space-y-2 text-sm">
          {inApp && <a href="/connect" className="block rounded-lg bg-brand-50 px-2.5 py-1.5 text-xs font-medium text-brand-700">{L("Connect your email once (one tap) to send straight from the CRM →", "Conecta tu correo una vez (un toque) para enviar desde el CRM →")}</a>}
          <p className="text-xs text-muted">
            {from === undefined ? L("Checking your mailbox…", "Revisando tu bandeja…")
              : inApp ? L("Opens in your own email app (Outlook, Gmail, phone) and is logged on the CRM contacts.", "Se abre en tu app de correo (Outlook, Gmail, celular) y se registra en los contactos del CRM.")
              : L(`From your mailbox ${from} · each person gets their own copy · logged on CRM contacts`, `Desde tu bandeja ${from} · cada uno recibe su copia · registrado en los contactos del CRM`)}
          </p>

          {/* To: chips + one box that suggests CRM contacts and takes any address */}
          <div className="relative">
            <div className="flex min-h-[42px] flex-wrap items-center gap-1.5 rounded-lg border border-line bg-white px-2 py-1.5 focus-within:border-brand-500" onClick={() => findRef.current?.focus()}>
              <span className="text-xs text-muted">{L("To", "A")}</span>
              {to.map((r, i) => (
                <span key={r.email} className={`inline-flex max-w-full items-center gap-1 rounded-full px-2 py-0.5 text-xs ${r.contactId ? "bg-brand-50 text-brand-800" : "bg-stone-100 text-stone-800"}`} title={r.email}>
                  <span className="truncate">{r.name || r.email}</span>
                  <button type="button" aria-label={L("Remove", "Quitar")} onClick={(e) => { e.stopPropagation(); setTo((cur) => cur.filter((_, j) => j !== i)); }}><X size={12} /></button>
                </span>
              ))}
              <input
                ref={findRef} value={q} type="text" inputMode="email" autoComplete="off" data-no-dictate
                onChange={(e) => { const v = e.target.value; if (/[,;\s]$/.test(v) && addTyped(v)) return; setQ(v); }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") { e.preventDefault(); if (hits[0] && !EMAIL.test(q.trim())) { const h = hits[0]; if (h.email) add({ email: h.email, contactId: h.id, name: h.name }); } else addTyped(q); }
                  if (e.key === "Backspace" && !q && to.length) setTo((cur) => cur.slice(0, -1));
                }}
                onBlur={() => { if (EMAIL.test(q.trim())) addTyped(q); }}
                onPaste={(e) => { const t = e.clipboardData.getData("text"); if (/[,;\s]/.test(t.trim()) || EMAIL.test(t.trim())) { e.preventDefault(); addTyped(t); } }}
                placeholder={to.length ? "" : L("Name, company or any email address", "Nombre, empresa o cualquier correo")}
                className="min-w-[10rem] flex-1 bg-transparent py-0.5 text-sm outline-none"
              />
            </div>
            {hits.length > 0 && (
              <ul className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-lg border border-line bg-white shadow-lg">
                {hits.map((h) => (
                  <li key={h.id}>
                    <button type="button" disabled={!h.email} onMouseDown={(e) => e.preventDefault()} onClick={() => h.email && add({ email: h.email, contactId: h.id, name: h.name })} className="flex w-full flex-col items-start px-3 py-2 text-left hover:bg-stone-50 disabled:opacity-50">
                      <span className="text-sm">{h.name}{h.company && <span className="text-muted"> · {h.company}</span>}</span>
                      <span className="text-xs text-muted">{h.email || L("no email on file", "sin correo")}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {tooMany && <p className="text-xs text-red-700">{L(`Up to ${MAX} people at a time. For more, use the Email tab (campaign).`, `Máximo ${MAX} personas a la vez. Para más usa la pestaña Correo (campaña).`)}</p>}

          <Input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder={L("Subject", "Asunto")} />
          <Textarea rows={8} value={body} onChange={(e) => setBody(e.target.value)} placeholder={L("Message (tap the mic to dictate). {first} becomes each person's first name.", "Mensaje (toca el micrófono para dictar). {first} se vuelve el nombre de cada uno.")} />

          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={openTemplates} className="inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-medium hover:bg-stone-50"><FileText size={13} /> {showTemplates ? L("Hide templates", "Ocultar plantillas") : L("Template", "Plantilla")}</button>
            <details className="group" open={files.length > 0}>
              <summary className="cursor-pointer list-none rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-medium hover:bg-stone-50">📎 {L("Attach", "Adjuntar")}{files.length ? ` (${files.length})` : ""}</summary>
              <div className="mt-2 w-full rounded-xl border border-dashed border-line bg-white/60 p-2.5"><AttachFiles lang={lang} value={files} onChange={setFiles} /></div>
            </details>
          </div>
          {showTemplates && <div className="rounded-xl border border-line bg-white/60 p-2"><TemplateChooser lang={lang} templates={templates} onPick={(t) => { setSubject(t.subject); setBody(t.body); setShowTemplates(false); }} /></div>}

          {!inApp && from !== undefined && <SignatureTick lang={lang} on={useSig} setOn={setUseSig} />}
          {msg && <p className={msg.ok ? "text-xs text-emerald-700" : "text-xs text-red-700"}>{msg.text}</p>}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {inApp
              ? <Button size="sm" disabled={pending || !ready || tooMany} onClick={openInApp}><Send size={14} /> {pending ? L("Preparing…", "Preparando…") : L("Open in my email app", "Abrir en mi app de correo")}</Button>
              : <Button size="sm" disabled={pending || !ready || tooMany || from === undefined} onClick={send}><Send size={14} /> {pending ? L("Sending…", "Enviando…") : L("Send", "Enviar")}</Button>}
            <Button size="sm" variant="secondary" onClick={close} title={empty ? undefined : L("Your draft is kept until you send or discard it", "El borrador se queda hasta que lo envíes o lo descartes")}>{L("Close", "Cerrar")}</Button>
            {!empty && <button type="button" onClick={discard} className="ml-auto inline-flex items-center gap-1 text-xs text-muted hover:text-red-700"><Trash2 size={13} /> {L("Discard", "Descartar")}</button>}
          </div>
        </div>
      )}
    </Modal>
  ) : null;
}

/** "Add my signature" tick, or a link to set one up. Only mounted while the writer is open (it asks the server once). */
function SignatureTick({ lang, on, setOn }: { lang: "en" | "it"; on: boolean; setOn: (v: boolean) => void }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const mySig = useMySignature();
  if (!mySig.loaded) return null;
  return hasSignature(mySig.signature)
    ? <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} /> {L("Add my signature", "Agregar mi firma")} <a href="/account#signature" className="text-muted underline">{L("edit", "editar")}</a></label>
    : <a href="/account#signature" className="block text-xs text-brand-700">{L("+ Add your email signature once (Settings)", "+ Agrega una vez tu firma de correo (Configuración)")}</a>;
}
