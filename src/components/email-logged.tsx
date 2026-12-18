"use client";

import { useRef, useState, type ReactNode } from "react";
import { logTapOpened, type TapKind } from "@/app/actions/direct-email";
import { deleteActivity } from "@/app/actions/contacts";
import { useT } from "@/components/i18n-provider";
import { CallOutcomeSheet } from "@/components/call-outcome";

/**
 * Email buttons that open the rep's own mail app (mailto:) can't tell whether the email was sent.
 * So the email is logged on the contact (and its company) the moment the rep taps, with an Undo,
 * instead of a "log it?" question that is easy to miss.
 */
export function useEmailTapLog(contactId: string, enabled = true) {
  const t = useTapLog(contactId, enabled);
  return { onTap: (subject?: string | null, note?: string | null) => t.onTap("email", subject, note), bar: t.bar };
}

/**
 * Buttons that open another app (mail, Messages, WhatsApp) log the touch on the contact (and its company)
 * when tapped, with Undo for when it didn't happen. Calls don't use this: see CallOutcomeSheet.
 */
export function useTapLog(contactId: string, enabled = true) {
  const { lang } = useT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [state, setState] = useState<{ id?: string; kind?: TapKind; text: string; ok: boolean } | null>(null);
  const last = useRef<Record<string, number>>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // [English, Italian, Italian ending]: "Email registrata", "SMS registrato".
  const NAME: Record<TapKind, [string, string, string]> = { email: ["Email", "Correo", "o"], call: ["Call", "Llamada", "a"], text: ["Text", "SMS", "o"], whatsapp: ["WhatsApp", "Mensaje de WhatsApp", "o"] };

  const hideLater = (ms: number) => { if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(() => setState(null), ms); };

  const onTap = (kind: TapKind, subject?: string | null, note?: string | null) => {
    if (!enabled) return;
    // A double tap (or tapping the address and then the button) logs one touch, not two.
    if (Date.now() - (last.current[kind] ?? 0) < 8000) return;
    last.current[kind] = Date.now();
    const [en, it, g] = NAME[kind];
    setState({ text: L(`Logging the ${en === "WhatsApp" ? en : en.toLowerCase()}…`, "Registrando…"), ok: true });
    void logTapOpened(contactId, kind, subject, note).then((r) => {
      if (r.error || !r.id) { last.current[kind] = 0; setState({ text: L(`${en} not logged: ${r.error ?? "try again"}`, `${it} no registrad${g}: ${r.error ?? "intenta de nuevo"}`), ok: false }); hideLater(8000); return; }
      setState({ id: r.id, kind, text: L(`${en} logged on this contact.`, `${it} registrad${g} en el contacto.`), ok: true });
      hideLater(kind === "call" ? 60000 : 12000);
    }).catch(() => { last.current[kind] = 0; setState({ text: L(`${en} not logged. Reload and try again.`, `${it} no registrad${g}. Recarga e intenta de nuevo.`), ok: false }); hideLater(8000); });
  };

  const undo = (id: string, kind?: TapKind) => {
    setState({ text: L("Removing…", "Quitando…"), ok: true });
    void deleteActivity(id).then((r) => {
      if (kind) last.current[kind] = 0;
      setState(r?.error ? { text: r.error, ok: false } : { text: L("Removed. Nothing logged.", "Quitado. Nada registrado."), ok: true });
      hideLater(4000);
    });
  };

  const bar: ReactNode = state && (
    <p className={`flex flex-wrap items-center gap-2 text-xs ${state.ok ? "text-emerald-700" : "text-red-700"}`} role="status">
      {state.text}
      {state.id && <button type="button" onClick={() => undo(state.id!, state.kind)} className="font-medium text-stone-600 underline hover:text-brand-700">{state.kind === "call" ? L("Undo (didn't call)", "Cancelar (no llamé)") : L("Undo (not sent)", "Cancelar (no enviado)")}</button>}
    </p>
  );
  const done = () => { if (timer.current) clearTimeout(timer.current); setState(null); };
  return { onTap, bar, last: state?.id ? { id: state.id, kind: state.kind! } : null, done };
}

/** A mailto: link that logs the email on the contact when tapped. */
export function MailtoLogged({ contactId, email, className, enabled = true, children }: { contactId: string; email: string; className?: string; enabled?: boolean; children: ReactNode }) {
  const { onTap, bar } = useEmailTapLog(contactId, enabled);
  return (
    <>
      <a href={`mailto:${email}`} onClick={() => onTap()} className={className}>{children}</a>
      {bar}
    </>
  );
}

/** A call / text / WhatsApp link that logs the touch on the contact when tapped. */
export function TapLogged({ contactId, kind, href, className, enabled = true, external = false, children }: { contactId: string; kind: TapKind; href: string; className?: string; enabled?: boolean; external?: boolean; children: ReactNode }) {
  const { onTap, bar } = useTapLog(contactId, enabled);
  // A call is not logged on the tap (the page can't see whether the phone dialed): the sheet waits for the rep
  // to come back and pick how it went, and only that logs the call.
  const [calling, setCalling] = useState(0);
  return (
    <>
      <a href={href} onClick={() => { if (!enabled) return; if (kind === "call") setCalling((n) => n + 1); else onTap(kind); }} className={className} {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}>{children}</a>
      {bar}
      {kind === "call" && calling > 0 && <CallOutcomeSheet key={calling} contactId={contactId} onClose={() => setCalling(0)} />}
    </>
  );
}
