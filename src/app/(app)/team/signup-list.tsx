"use client";

import { useState, useTransition } from "react";
import { X } from "lucide-react";
import { addSignup, removeSignup } from "@/app/actions/team";
import { Button, Input } from "@/components/ui";
import type { Lang } from "@/lib/i18n";

export function SignupList({ entries, lang }: { entries: string[]; lang: Lang }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [value, setValue] = useState("");
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();
  const add = () => start(async () => {
    setErr("");
    const r = await addSignup(value);
    if (r.error) setErr(r.error); else setValue("");
  });
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">
        {L(
          "Add an Account Executive's email (or your company domain to allow everyone at it). They then open the app, tap Create account, and start as an Account Executive.",
          "Agrega el correo del vendedor (o el dominio de la empresa para todos). Luego abre la app, toca Crear cuenta y empieza como vendedor.",
        )}
      </p>
      <form onSubmit={(e) => { e.preventDefault(); add(); }} className="flex gap-2">
        <Input value={value} onChange={(e) => setValue(e.target.value)} placeholder="name@company.com" inputMode="email" autoCapitalize="none" />
        <Button disabled={pending || !value.trim()}>{L("Add", "Agregar")}</Button>
      </form>
      {err && <p className="text-sm text-red-700">{err}</p>}
      <ul className="flex flex-wrap gap-1.5">
        {entries.map((e) => (
          <li key={e} className="flex items-center gap-1 rounded-full border border-line bg-white py-1 pl-3 pr-1.5 text-xs">
            {e}
            <button onClick={() => start(async () => { await removeSignup(e); })} className="text-stone-400 hover:text-red-700" aria-label={`Remove ${e}`}><X size={13} /></button>
          </li>
        ))}
      </ul>
    </div>
  );
}
