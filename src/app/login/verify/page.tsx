"use client";

import { useEffect, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { rememberThisComputer } from "@/app/actions/trust";
import { Button, Input } from "@/components/ui";

/** Second step of sign-in: the 6-digit code from the authenticator app. */
export default function VerifyPage() {
  const [factorId, setFactorId] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [remember, setRemember] = useState(true);
  const it = typeof document !== "undefined" && document.cookie.includes("lang=it");
  const L = (en: string, i: string) => (it ? i : en);

  useEffect(() => {
    createClient().auth.mfa.listFactors().then(({ data }) => {
      const f = data?.totp?.find((x) => x.status === "verified");
      if (f) setFactorId(f.id);
      else window.location.replace("/");
    });
  }, []);

  const verify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!factorId) return;
    setBusy(true); setError("");
    const { error } = await createClient().auth.mfa.challengeAndVerify({ factorId, code: code.replace(/\s/g, "") });
    if (error) { setError(L("That code didn't work. Check the app and try the newest code.", "Código no válido. Revisa la app y usa el código más reciente.")); setBusy(false); return; }
    if (remember) { try { await rememberThisComputer(); } catch { /* asked again next time */ } }
    window.location.replace("/");
  };

  const signOut = async () => { await createClient().auth.signOut({ scope: "local" }); window.location.replace("/login"); };

  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-10">
      <form onSubmit={verify} className="w-full max-w-sm space-y-4 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-600 text-white"><ShieldCheck size={24} /></div>
        <h1 className="text-2xl font-semibold tracking-tight">{L("Two-step sign-in", "Acceso en dos pasos")}</h1>
        <p className="text-sm text-muted">{L("Open your authenticator app and enter the 6-digit code for Tudela Draws CRM.", "Abre la app de autenticación e ingresa el código de 6 dígitos de Tudela Draws CRM.")}</p>
        <Input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" maxLength={8} placeholder="123456" className="text-center !text-2xl tracking-[0.3em]" autoFocus required />
        <label className="flex items-start gap-2 text-left text-sm">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="mt-0.5 h-4 w-4" />
          <span>{L("Don't ask for a code on this device for 30 days. Only tick this on your own device.", "No pedir el código en este dispositivo por 30 días. Márcalo solo si el dispositivo es tuyo.")}</span>
        </label>
        {error && <p className="text-sm text-red-700">{error}</p>}
        <Button disabled={busy || !factorId || code.replace(/\s/g, "").length < 6} className="w-full">{L("Verify", "Verificar")}</Button>
        <button type="button" onClick={signOut} className="text-sm text-muted hover:text-ink">{L("Sign out", "Salir")}</button>
      </form>
    </main>
  );
}
