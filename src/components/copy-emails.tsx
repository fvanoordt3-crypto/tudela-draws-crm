"use client";

import { useState } from "react";
import { Copy } from "lucide-react";
import { useT } from "@/components/i18n-provider";

/** Copies the filtered contacts' emails, ready to paste in Bcc, so a flyer only reaches the right customers. */
export function CopyEmails({ emails }: { emails: string[] }) {
  const { lang } = useT();
  const [done, setDone] = useState(false);
  if (!emails.length) return null;
  return (
    <button
      type="button"
      onClick={async () => {
        await navigator.clipboard.writeText(emails.join("; "));
        setDone(true);
        setTimeout(() => setDone(false), 2500);
      }}
      className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-3 py-2 text-sm font-medium hover:bg-stone-50"
      title={lang === "it" ? "Copiar para el campo CCO" : "Copy for the Bcc field"}
    >
      <Copy size={15} />
      {done ? (lang === "it" ? `${emails.length} copiados` : `${emails.length} copied`) : lang === "it" ? `Copiar ${emails.length} correos` : `Copy ${emails.length} emails`}
    </button>
  );
}
