"use client";

import { useState, useTransition } from "react";
import { setItHelpEmail } from "@/app/actions/it-help";
import { Button, Card, Input } from "@/components/ui";

/** Team page (admin): where "?" → "Contact IT" questions go. Empty = the person types IT's address in their email app. */
export function ItSettings({ lang, email }: { lang: "en" | "it"; email: string }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [to, setTo] = useState(email);
  const [msg, setMsg] = useState("");
  const [pending, start] = useTransition();
  const save = () => start(async () => { const r = await setItHelpEmail(to); setMsg(r.error ?? L("Saved. “Contact IT” questions go to these addresses.", "Guardado. Las preguntas “Contactar a soporte” van a estas direcciones.")); });
  return (
    <Card title={L("IT help", "Soporte técnico")}>
      <div className="space-y-1.5 text-sm">
        <p className="font-medium">{L("IT department email", "Correo de soporte")}</p>
        <p className="text-xs text-muted">{L("Anyone can tap “?” → “Contact IT” to send a question here from their own mailbox, with the page, their name and their device added. Without a connected mailbox, their email app opens with it all filled in. Several addresses: separate with commas.", "Cualquiera puede tocar “?” → “Contactar a soporte” y enviar aquí una pregunta desde su bandeja, con página, nombre y dispositivo agregados. Sin bandeja conectada, se abre su app de correo con todo ya escrito. Varias direcciones: sepáralas con una coma.")}</p>
        <div className="flex flex-wrap gap-2"><Input type="email" multiple value={to} onChange={(e) => setTo(e.target.value)} placeholder="it@tudeladraws.com" className="min-w-0 max-w-md flex-1" /><Button size="sm" disabled={pending} onClick={save}>{L("Save", "Guardar")}</Button></div>
        {msg && <p className="text-xs text-muted">{msg}</p>}
      </div>
    </Card>
  );
}
