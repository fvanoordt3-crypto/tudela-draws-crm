"use client";

import { useRef, useState, useTransition } from "react";
import { Check, Copy, Mail, MessageCircle, MessageSquare, UserPlus } from "lucide-react";
import { inviteMember, resendInvite, type InviteResult } from "@/app/actions/team";
import { Button, Input, Label, Select } from "@/components/ui";
import type { Lang } from "@/lib/i18n";

type Done = Extract<InviteResult, { ok: true }>;

/** Add someone in one step: name, email, role. Then share their personal link however you like. */
export function InviteCard({ lang, isAdmin, instant }: { lang: Lang; isAdmin: boolean; instant: boolean }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [done, setDone] = useState<Done | null>(null);
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();
  const formRef = useRef<HTMLFormElement>(null);
  const submit = (form: FormData) => start(async () => {
    setErr("");
    const r = await inviteMember(form);
    if (r.ok) { setDone(r); formRef.current?.reset(); } else setErr(r.error);
  });
  return (
    <div className="space-y-4">
      <form ref={formRef} action={submit} className="grid gap-3 sm:grid-cols-[1fr_1.3fr_auto_auto] sm:items-end">
        <label><Label>{L("Name", "Nombre")}</Label><Input name="full_name" placeholder="Giulia Rossi" autoComplete="off" /></label>
        <label><Label>{L("Email", "Correo")}</Label><Input name="email" type="email" inputMode="email" autoCapitalize="none" placeholder="lucia@tudeladraws.com" required autoComplete="off" /></label>
        <label><Label>{L("Role", "Cargo")}</Label>
          <Select name="role" defaultValue="rep">
            <option value="rep">{L("Account Executive", "Vendedor")}</option>
            {isAdmin && <option value="manager">{L("Sales manager", "Encargado de ventas")}</option>}
            {isAdmin && <option value="viewer">{L("Read only", "Solo lectura")}</option>}
            {isAdmin && <option value="admin">{L("Admin", "Administrador")}</option>}
          </Select>
        </label>
        <Button disabled={pending} className="flex items-center justify-center gap-1.5"><UserPlus size={15} />{pending ? L("Adding…", "Agregando…") : L("Add to team", "Agregar")}</Button>
      </form>
      {err && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{err}</p>}
      {done && <ShareLink done={done} lang={lang} />}
      {!instant && (
        <p className="text-xs text-muted">{L(
          "Tip: with the server key set in hosting (SUPABASE_SERVICE_ROLE_KEY), the account is created straight away with the role you picked, and no confirmation email is needed.",
          "Consejo: con la clave de servidor configurada en el hosting (SUPABASE_SERVICE_ROLE_KEY) la cuenta se crea al instante con el rol elegido, sin correo de confirmación.")}</p>
      )}
    </div>
  );
}

function ShareLink({ done, lang }: { done: Done; lang: Lang }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [copied, setCopied] = useState(false);
  const first = done.name.split(" ")[0] || "";
  const msg = lang === "it"
    ? `¡Hola${first ? ` ${first}` : ""}! Te agregué a Tudela Draws CRM. Abre este enlace desde el celular, elige una contraseña y entras:\n${done.link}`
    : `Hi${first ? ` ${first}` : ""}! I've added you to Tudela Draws CRM. Open this link on your phone, choose a password and you're in:\n${done.link}`;
  const copy = async () => { try { await navigator.clipboard.writeText(done.link); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch {} };
  return (
    <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm">
      <p className="mb-2 font-medium text-emerald-900">
        {done.instant
          ? L(`${done.name || done.email} is on the team. Send them their personal link:`, `${done.name || done.email} ya está en el equipo. Envíale su enlace personal:`)
          : L(`${done.email} can now create an account. Send them this link:`, `${done.email} ya puede crear su cuenta. Envíale este enlace:`)}
      </p>
      <div className="flex gap-2">
        <Input value={done.link} readOnly onFocus={(e) => e.currentTarget.select()} className="bg-white text-xs" />
        <Button type="button" variant="secondary" size="sm" onClick={copy} className="flex shrink-0 items-center gap-1">{copied ? <Check size={14} /> : <Copy size={14} />}{copied ? L("Copied", "Copiado") : L("Copy", "Copiar")}</Button>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <a className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-3 py-1.5 text-xs font-medium hover:bg-stone-50" href={`mailto:${done.email}?subject=${encodeURIComponent(L("Your Tudela Draws CRM access", "Tu acceso a Tudela Draws CRM"))}&body=${encodeURIComponent(msg)}`}><Mail size={14} />{L("Email it", "Enviar por correo")}</a>
        <a className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-3 py-1.5 text-xs font-medium hover:bg-stone-50" href={`https://wa.me/?text=${encodeURIComponent(msg)}`} target="_blank" rel="noopener noreferrer"><MessageCircle size={14} />WhatsApp</a>
        <a className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-3 py-1.5 text-xs font-medium hover:bg-stone-50" href={`sms:?&body=${encodeURIComponent(msg)}`}><MessageSquare size={14} />{L("Text", "SMS")}</a>
      </div>
      {done.instant && <p className="mt-2 text-xs text-emerald-800">{L("The link works for 30 days, once. No confirmation email needed.", "El enlace vale 30 días, una sola vez. Sin correo de confirmación.")}</p>}
    </div>
  );
}

/** For someone who hasn't joined yet: a new link (the old one stops working). */
export function NewLinkButton({ userId, lang }: { userId: string; lang: Lang }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [done, setDone] = useState<Done | null>(null);
  const [pending, start] = useTransition();
  if (done) return <div className="mt-2 w-full"><ShareLink done={done} lang={lang} /></div>;
  return <Button type="button" size="sm" variant="secondary" disabled={pending} onClick={() => start(async () => { const r = await resendInvite(userId); if (r.ok) setDone(r); })}>{L("Invite link", "Enlace de invitación")}</Button>;
}
