"use client";

import { useEffect, useState } from "react";
import { ShieldCheck, ShieldAlert } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Button, Input } from "@/components/ui";
import { forgetTrustedComputers } from "@/app/actions/trust";

interface Factor { id: string; status: string; friendly_name?: string | null; created_at: string }

/**
 * Two-step sign-in with any free authenticator app (Google Authenticator,
 * Microsoft Authenticator, 1Password, Apple Passwords). Once it's on, the
 * database itself refuses to show data until the code is entered.
 */
export function TwoStep({ lang }: { lang: "en" | "it" }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [factors, setFactors] = useState<Factor[] | null>(null);
  const [setup, setSetup] = useState<{ id: string; qr: string; secret: string } | null>(null);
  const [code, setCode] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  const load = () => createClient().auth.mfa.listFactors().then(({ data }) => setFactors((data?.totp ?? []) as Factor[]));
  useEffect(() => { load(); }, []);

  const start = async () => {
    setBusy(true); setMsg("");
    const sb = createClient();
    // Clear any half-finished setup first, so a fresh QR code is shown.
    const { data } = await sb.auth.mfa.listFactors();
    for (const f of data?.all ?? []) if (f.status !== "verified") await sb.auth.mfa.unenroll({ factorId: f.id });
    const { data: e, error } = await sb.auth.mfa.enroll({ factorType: "totp", friendlyName: `Tudela Draws CRM ${new Date().toISOString().slice(0, 10)}` });
    setBusy(false);
    if (error || !e) { setMsg(error?.message ?? L("Couldn't start. Try again.", "No se pudo iniciar. Intenta de nuevo.")); return; }
    setSetup({ id: e.id, qr: e.totp.qr_code, secret: e.totp.secret });
  };

  const confirm = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!setup) return;
    setBusy(true); setMsg("");
    const { error } = await createClient().auth.mfa.challengeAndVerify({ factorId: setup.id, code: code.replace(/\s/g, "") });
    setBusy(false);
    if (error) { setMsg(L("That code didn't work. Try the newest one.", "Código no válido. Usa el más reciente.")); return; }
    setSetup(null); setCode("");
    setMsg(L("Two-step sign-in is on.", "Acceso en dos pasos activo."));
    load();
  };

  const turnOff = async (id: string) => {
    if (!window.confirm(L("Turn off two-step sign-in? Your account will be protected by the password only.", "¿Desactivar el acceso en dos pasos? La cuenta quedará protegida solo por la contraseña."))) return;
    setBusy(true);
    const { error } = await createClient().auth.mfa.unenroll({ factorId: id });
    setBusy(false);
    setMsg(error ? error.message : L("Turned off.", "Desactivado."));
    load();
  };

  if (!factors) return <p className="text-sm text-muted">…</p>;
  const on = factors.filter((f) => f.status === "verified");

  return (
    <div className="space-y-3 text-sm">
      {on.length ? (
        <p className="flex items-center gap-2 font-medium text-emerald-700"><ShieldCheck size={18} /> {L("On: a code from your phone is needed when you sign in with your password.", "Activo: necesitas un código del celular cuando entras con la contraseña.")}</p>
      ) : (
        <p className="flex items-center gap-2 text-amber-800"><ShieldAlert size={18} /> {L("Off. Turn it on so a stolen password alone can't open your account.", "Desactivado. Actívalo: una contraseña robada sola no bastará.")}</p>
      )}

      {!on.length && !setup && <Button onClick={start} disabled={busy}>{L("Turn on two-step sign-in", "Activar el acceso en dos pasos")}</Button>}

      {setup && (
        <form onSubmit={confirm} className="space-y-3 rounded-xl border border-line p-3">
          <p>{L("1. Install a free authenticator app (Google Authenticator, Microsoft Authenticator or your password manager).", "1. Instala una app de autenticación gratuita (Google Authenticator, Microsoft Authenticator o tu gestor de contraseñas).")}</p>
          <p>{L("2. Scan this code with it:", "2. Escanea este código:")}</p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={setup.qr} alt={L("QR code for the authenticator app", "Código QR para la app de autenticación")} className="mx-auto h-44 w-44 rounded-lg bg-white p-2" />
          <p className="text-xs text-muted">{L("Can't scan? Type this key instead:", "¿No puedes escanear? Ingresa esta clave:")} <code className="break-all font-mono text-ink">{setup.secret}</code></p>
          <p>{L("3. Enter the 6-digit code it shows:", "3. Ingresa el código de 6 dígitos:")}</p>
          <Input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" maxLength={8} placeholder="123456" className="text-center text-xl tracking-[0.3em]" required />
          <div className="flex gap-2">
            <Button disabled={busy || code.replace(/\s/g, "").length < 6}>{L("Confirm", "Confirmar")}</Button>
            <Button type="button" variant="ghost" onClick={() => setSetup(null)}>{L("Cancel", "Cancelar")}</Button>
          </div>
        </form>
      )}

      {on.map((f) => (
        <div key={f.id} className="flex items-center justify-between gap-2 rounded-xl border border-line px-3 py-2">
          <span>{f.friendly_name || L("Authenticator app", "App de autenticación")}</span>
          <button type="button" onClick={() => turnOff(f.id)} disabled={busy} className="text-xs text-red-700 hover:underline">{L("Turn off", "Desactivar")}</button>
        </div>
      ))}
      {on.length > 0 && (
        <div className="space-y-1 text-xs text-muted">
          <p>{L("No code is needed when you sign in with Face ID, fingerprint or Windows Hello, or on a device where you ticked \"Don't ask for 30 days\".", "No necesitas el código si entras con Face ID, huella o Windows Hello, o en un dispositivo donde marcaste \"No preguntar por 30 días\".")}</p>
          <button type="button" disabled={busy} onClick={async () => { setBusy(true); await forgetTrustedComputers(); setBusy(false); setMsg(L("Done: every device will ask for the code again.", "Listo: cada dispositivo pedirá el código de nuevo.")); }} className="text-brand-600 hover:underline">{L("Ask for the code again on every device", "Pedir el código de nuevo en cada dispositivo")}</button>
        </div>
      )}
      {msg && <p className="text-emerald-700">{msg}</p>}
    </div>
  );
}
