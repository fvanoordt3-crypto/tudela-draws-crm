"use client";

import { useActionState, useState } from "react";
import { acceptInvite } from "@/app/actions/join";
import { Button, Input, Label } from "@/components/ui";

export function JoinForm({ u, t, email, name, lang }: { u: string; t: string; email: string; name: string; lang: "it" | "en" }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [state, action, pending] = useActionState(acceptInvite, undefined);
  const [show, setShow] = useState(false);
  return (
    <form action={action} className="space-y-4 rounded-xl border border-line bg-white p-5">
      <input type="hidden" name="u" value={u} />
      <input type="hidden" name="t" value={t} />
      <input type="hidden" name="lang" value={lang} />
      <label className="block"><Label>{L("Email", "Correo")}</Label><Input value={email} readOnly className="bg-stone-50" /></label>
      <label className="block"><Label>{L("Your name", "Tu nombre")}</Label><Input name="full_name" defaultValue={name} autoComplete="name" /></label>
      <label className="block">
        <Label hint={L("10+ characters, with a number", "10+ caracteres, con un número")}>{L("Choose a password", "Elige una contraseña")}</Label>
        <div className="flex gap-2">
          <Input name="password" type={show ? "text" : "password"} autoComplete="new-password" required minLength={10} autoFocus />
          <Button type="button" variant="secondary" size="sm" onClick={() => setShow((s) => !s)}>{show ? L("Hide", "Ocultar") : L("Show", "Mostrar")}</Button>
        </div>
      </label>
      {state?.error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p>}
      <Button className="w-full" disabled={pending}>{pending ? L("One moment…", "Un momento…") : L("Join Tudela Draws CRM", "Entra a Tudela Draws CRM")}</Button>
    </form>
  );
}
