"use client";

import { useState, useTransition } from "react";
import { Check, MessageCircle } from "lucide-react";
import { logLoyaltyMessage } from "@/app/actions/services";
import { waLink } from "@/lib/services";

/** Opens WhatsApp with the message ready, and logs it on the contact's timeline. */
export function WhatsAppNudge({ contactId, phone, kind, text, done, lang }: { contactId: string; phone: string | null; kind: "reactivate" | "birthday" | "vip"; text: string; done: boolean; lang: "it" | "en" }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [sent, setSent] = useState(done);
  const [, start] = useTransition();
  const href = waLink(phone, text);
  if (!href) return <span className="text-xs text-stone-400">{L("No phone", "Sin celular")}</span>;
  if (sent) return <span className="inline-flex items-center gap-1 text-xs text-emerald-700"><Check size={14} />{L("Sent", "Enviado")}</span>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" title={text}
      onClick={() => { setSent(true); start(async () => { await logLoyaltyMessage(contactId, kind, text); }); }}
      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-700">
      <MessageCircle size={14} />WhatsApp
    </a>
  );
}
