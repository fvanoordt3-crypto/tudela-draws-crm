"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { CalendarPlus, FileText, Mail, MessageCircle, MessageSquare, Phone, Send } from "lucide-react";
import { SendEmail, emailDraftKey } from "@/components/send-email";
import { Modal } from "@/components/modal";
import { useBackClose } from "@/components/use-back-close";
import { closeDraft, readDraft } from "@/lib/drafts";
import { EMAIL_TEMPLATES, TEXT_TEMPLATES, fillTemplate, mailtoFor, smsFor, textBody, whatsappFor } from "@/lib/email-templates";
import { useTapLog } from "@/components/email-logged";
import { logActivity } from "@/app/actions/contacts";
import { CallOutcomeSheet } from "@/components/call-outcome";
import { Button, Input } from "@/components/ui";
import { useT } from "@/components/i18n-provider";
import { SampleRequestButton } from "@/components/sample-request";
import { PENDING_PRICE_LIST_KEY, readPendingPriceList } from "@/lib/price-list-client";
import type { Attachment } from "@/lib/email-attachments";
import { COMPOSE_EVENT } from "@/components/compose-email-link";

type Kind = "call" | "text" | "whatsapp" | "email";

/** Google Calendar "add event" link and an .ics file for Apple / Outlook calendars. */
export function calendarLinks(title: string, day: string, details: string) {
  const d = day.replace(/-/g, "");
  const next = new Date(Date.parse(`${day}T00:00:00Z`) + 86400000).toISOString().slice(0, 10).replace(/-/g, "");
  const google = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(title)}&dates=${d}/${next}&details=${encodeURIComponent(details)}`;
  const ics = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Tudela Draws CRM//EN", "BEGIN:VEVENT",
    `UID:${d}-${Math.random().toString(36).slice(2)}@tudela-crm`, `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, "").slice(0, 15)}Z`,
    `DTSTART;VALUE=DATE:${d}`, `DTEND;VALUE=DATE:${next}`,
    `SUMMARY:${title.replace(/[,;]/g, " ")}`, `DESCRIPTION:${details.replace(/\n/g, "\\n").replace(/[,;]/g, " ")}`,
    "BEGIN:VALARM", "TRIGGER:PT9H", "ACTION:DISPLAY", "DESCRIPTION:Follow up", "END:VALARM",
    "END:VEVENT", "END:VCALENDAR",
  ].join("\r\n");
  return { google, ics: `data:text/calendar;charset=utf-8,${encodeURIComponent(ics)}` };
}

/**
 * One tap to call, text (iMessage/SMS), WhatsApp or email from the phone. The touch is logged on the
 * contact (and its company) on that tap, with Undo; for a call, one more tap adds how it went.
 */
export function ContactActions({ contactId, companyId, name, firstName, lastName, city, state, companyName, myName, phone, email, nextStep, nextStepAt, canLog, mailFrom }: {
  /** no longer used: samples have their own form with the account address */
  shipTo?: string; lastName?: string | null; city?: string | null; state?: string | null;
  /** The rep's connected mailbox ("" = not connected, undefined = do not offer sending here). */
  mailFrom?: string;
  contactId: string; companyId: string | null; name: string; firstName?: string | null; companyName?: string | null; myName?: string | null;
  phone: string | null; email: string | null; nextStep: string | null; nextStepAt: string | null; canLog: boolean;
}) {
  const { lang } = useT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [pendingKind, setPendingKind] = useState<Kind | null>(null);
  const [note, setNote] = useState("");
  const [done, setDone] = useState("");
  const [busy, start] = useTransition();
  const [showTemplates, setShowTemplates] = useState(false);
  const [showTexts, setShowTexts] = useState(false);
  const [template, setTemplate] = useState("");
  const [composing, setComposing] = useState(false);
  // A price list made in the Catalog for this contact ("Email to …"): open the email with it attached.
  const [startFiles, setStartFiles] = useState<Attachment[] | undefined>();
  const composeRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let raw: string | null = null;
    try { raw = sessionStorage.getItem(PENDING_PRICE_LIST_KEY); } catch { return; }
    const p = readPendingPriceList(raw, contactId);
    if (!p || !email || !canLog || mailFrom === undefined) return;
    sessionStorage.removeItem(PENDING_PRICE_LIST_KEY);
    if (window.location.search.includes("compose=")) window.history.replaceState(null, "", window.location.pathname);
    setStartFiles([p.attachment]);
    setComposing(true);
    setTimeout(() => composeRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }), 100);
  }, [contactId, email, canLog, mailFrom]);
  // The email address on the contact page opens this same writer (components/compose-email-link.tsx).
  const canCompose = !!email && canLog && mailFrom !== undefined;
  // Phones get the writer as a full sheet over the page (room to type); computers keep it in place.
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 639px)");
    const on = () => setNarrow(mq.matches);
    on(); mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  // Close keeps an unsent draft (it comes back next time); Back does the same instead of leaving the page.
  const closeComposer = () => { setComposing(false); setStartFiles(undefined); closeDraft(emailDraftKey(contactId)); };
  useBackClose(composing && !narrow, closeComposer);
  // The writer was open with unsent work when the page went away (Back, reload, new version): reopen it.
  useEffect(() => {
    if (canCompose && readDraft(emailDraftKey(contactId))?.open) {
      setComposing(true);
      setTimeout(() => composeRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }), 150);
    }
  }, [canCompose, contactId]);
  const [hasDraft, setHasDraft] = useState(false);
  useEffect(() => { setHasDraft(canCompose && !composing && !!readDraft(emailDraftKey(contactId))); }, [canCompose, composing, contactId]);
  const openComposer = () => {
    setComposing(true); setShowTemplates(false); setShowTexts(false);
    setTimeout(() => composeRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }), 50);
  };
  useEffect(() => {
    if (!canCompose) return;
    const on = () => openComposer();
    window.addEventListener(COMPOSE_EVENT, on);
    return () => window.removeEventListener(COMPOSE_EVENT, on);
  }, [canCompose]);
  // Buttons that open the rep's mail app, dialer, Messages or WhatsApp log on tap (with Undo), never behind a question.
  const tapLog = useTapLog(contactId, canLog);
  const emailLog = { onTap: (subject?: string | null, note?: string | null) => tapLog.onTap("email", subject, note), bar: tapLog.bar };

  const log = (kind: Kind, outcome: string | null) => start(async () => {
    const f = new FormData();
    f.set("contact_id", contactId);
    if (companyId) f.set("company_id", companyId);
    f.set("type", kind === "call" ? "call" : kind === "email" ? "email" : "message");
    if (outcome) f.set("outcome", outcome);
    const via = [kind === "whatsapp" ? "WhatsApp" : kind === "text" ? L("Text / iMessage", "SMS / iMessage") : "", template].filter(Boolean).join(" · ");
    f.set("body", [via, note.trim()].filter(Boolean).join(": "));
    try {
      const r = await logActivity(f);
      setDone(r && "error" in r && r.error ? L(`Not logged: ${r.error}`, `No registrado: ${r.error}`) : L("Logged.", "Registrado."));
    } catch {
      setDone(L("Couldn't log it. Reload and try again.", "No registrado. Recarga e intenta de nuevo."));
    }
    setPendingKind(null); setNote(""); setTemplate("");
    setTimeout(() => setDone(""), 2500);
  });

  // A Call tap logs nothing: the outcome sheet waits for the rep to come back, and picking how it went logs the call.
  const [calling, setCalling] = useState(0);
  const tap = (kind: Kind, label?: string) => {
    if (!canLog) return;
    setDone("");
    if (kind === "call") { setCalling((n) => n + 1); return; }
    if (kind === "text" || kind === "whatsapp") tapLog.onTap(kind, null, label ?? null);
  };
  const btn = "flex flex-1 flex-col items-center gap-1 rounded-xl border border-line bg-white px-2 py-2.5 text-xs font-medium text-stone-700 hover:border-brand-500/40 hover:text-brand-700 sm:flex-row sm:justify-center sm:gap-1.5 sm:text-sm";
  const cal = nextStepAt ? calendarLinks(`${nextStep || L("Follow up", "Volver a contactar")}: ${name}`, nextStepAt, [phone, email].filter(Boolean).join("\n")) : null;

  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        {phone && <a href={`tel:${phone}`} onClick={() => tap("call")} className={btn}><Phone size={17} /> {L("Call", "Llamar")}</a>}
        {phone && <a href={`sms:${phone}`} onClick={() => tap("text")} className={btn}><MessageSquare size={17} /> {L("Text", "SMS")}</a>}
        {phone && <a href={whatsappFor(phone)} target="_blank" rel="noopener noreferrer" onClick={() => tap("whatsapp")} className={btn}><MessageCircle size={17} /> WhatsApp</a>}
        {/* Email opens the full writer (templates, files, price list, preview), same as the Email tab. */}
        {email && (canCompose
          ? <button type="button" onClick={() => (composing ? closeComposer() : openComposer())} className={btn}><Mail size={17} /> Email</button>
          : <a href={`mailto:${email}`} onClick={() => emailLog.onTap()} className={btn}><Mail size={17} /> Email</a>)}
      </div>
      <div className="flex flex-wrap gap-2 text-xs">
        {canCompose && <button type="button" onClick={() => (composing ? closeComposer() : openComposer())} className="inline-flex items-center gap-1 rounded-full border border-brand-600/40 bg-brand-50 px-2.5 py-1 font-medium text-brand-700 hover:bg-brand-100"><Send size={13} /> <span className="sm:hidden">{L("Templates & files", "Plantillas y adjuntos")}</span><span className="hidden sm:inline">{L("Email with files, price list, templates", "Correo con adjuntos, lista de precios, plantillas")}</span></button>}
        {email && !canCompose && <button type="button" onClick={() => { setShowTemplates((x) => !x); setShowTexts(false); }} className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-2.5 py-1 text-stone-600 hover:text-brand-700"><FileText size={13} /> {L("Email templates", "Plantillas de correo")}</button>}
        {phone && <button type="button" onClick={() => { setShowTexts((x) => !x); setShowTemplates(false); }} className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-2.5 py-1 text-stone-600 hover:text-brand-700"><MessageSquare size={13} /> {L("Text templates", "Plantillas de SMS")}</button>}
        {/* Samples: ask customer service to ship them (the Sample Request Form), or log ones handed over. */}
        {canLog && <SampleRequestButton companyId={companyId} contactId={contactId} lang={lang === "it" ? "it" : "en"} />}
      </div>
      {composing && email && mailFrom !== undefined && (() => {
        const writer = <SendEmail key={startFiles ? "pricelist" : "plain"} contactId={contactId} to={email} from={mailFrom} lang={lang === "it" ? "it" : "en"} vars={{ first: firstName, last: lastName, full: name, company: companyName, city, state, me: myName }} initialFiles={startFiles} initialSubject={startFiles ? L("Price list", "Lista de precios") : undefined} onClose={closeComposer} onOpenedInApp={(subject, body) => emailLog.onTap(subject, body)} />;
        return narrow
          ? <Modal onClose={closeComposer} className="!px-2 !pt-3"><p className="mb-1.5 pl-1 pr-12 text-sm font-semibold">Email · {name}</p>{writer}</Modal>
          : <div ref={composeRef}>{writer}</div>;
      })()}
      {hasDraft && <button type="button" onClick={openComposer} className="text-xs font-medium text-brand-700 underline">{L("You have an unsent email draft here: open it", "Tienes un borrador de correo sin enviar: ábrelo")}</button>}
      {emailLog.bar}
      {showTemplates && email && (
        <div className="flex flex-wrap gap-1.5 rounded-xl border border-line bg-stone-50 p-2">
          {EMAIL_TEMPLATES.map((tp) => (
            <a
              key={tp.id}
              href={mailtoFor(email, tp, lang, { first: firstName, company: companyName, me: myName })}
              onClick={() => { setShowTemplates(false); emailLog.onTap(fillTemplate(tp[lang].subject, { first: firstName, company: companyName, me: myName }), tp[lang].label); }}
              className="rounded-full bg-white px-2.5 py-1 text-xs font-medium text-stone-700 shadow-sm hover:text-brand-700"
            >
              {tp[lang].label}
            </a>
          ))}
        </div>
      )}
      {showTexts && phone && (
        <ul className="divide-y divide-line rounded-xl border border-line bg-stone-50 text-sm">
          {TEXT_TEMPLATES.map((tp) => {
            const body = textBody(tp, lang, { first: firstName, company: companyName, me: myName });
            const pick = (kind: Kind) => { setShowTexts(false); tap(kind, tp[lang].label); };
            return (
              <li key={tp.id} className="flex items-center gap-2 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-stone-800">{tp[lang].label}</p>
                  <p className="truncate text-xs text-muted">{body}</p>
                </div>
                <a href={smsFor(phone, body)} onClick={() => pick("text")} className="rounded-full bg-white px-2.5 py-1 text-xs font-medium text-stone-700 shadow-sm hover:text-brand-700">{L("Text", "SMS")}</a>
                <a href={whatsappFor(phone, body)} target="_blank" rel="noopener noreferrer" onClick={() => pick("whatsapp")} className="rounded-full bg-white px-2.5 py-1 text-xs font-medium text-stone-700 shadow-sm hover:text-brand-700">WhatsApp</a>
              </li>
            );
          })}
        </ul>
      )}
      {calling > 0 && <CallOutcomeSheet key={calling} contactId={contactId} onClose={() => setCalling(0)} />}
      {pendingKind && (
        <div className="space-y-2 rounded-xl border border-brand-100 bg-brand-50 p-3">
          <p className="text-sm font-medium">{L("Log this message in the CRM?", "¿Registrar el mensaje en el CRM?")}</p>
          <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder={L("Short note (optional)", "Nota breve (opcional)")} />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={busy} onClick={() => log(pendingKind, null)}>{L("Log it", "Registrar")}</Button>
            <Button size="sm" variant="ghost" onClick={() => setPendingKind(null)}>{L("Not now", "Ahora no")}</Button>
          </div>
        </div>
      )}
      {done && <p className="text-xs text-emerald-700">{done}</p>}
      {cal && (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
          <CalendarPlus size={14} className="text-stone-400" /> {L("Add the follow-up to your calendar:", "Agrega el seguimiento al calendario:")}
          <a href={cal.google} target="_blank" rel="noopener noreferrer" className="font-medium text-brand-700">Google</a>
          <a href={cal.ics} download="tudela-follow-up.ics" className="font-medium text-brand-700">{L("iPhone / Outlook", "iPhone / Outlook")}</a>
        </p>
      )}
    </div>
  );
}
