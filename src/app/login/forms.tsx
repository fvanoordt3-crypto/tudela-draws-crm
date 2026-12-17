"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Eye, EyeOff, Fingerprint, Loader2, ScanFace } from "lucide-react";
import { startAuthentication } from "@simplewebauthn/browser";
import { passkeySignInOptions, passkeySignInVerify, unlockAfterPassword } from "@/app/actions/passkey";
import { skipCodeOnTrustedComputer } from "@/app/actions/trust";
import { sendPasswordReset, setLanguage, signInWithGoogle, signUp } from "@/app/actions/session";
import { createClient } from "@/lib/supabase/client";
import { Button, Input, Label } from "@/components/ui";
import type { Dict, Lang } from "@/lib/i18n";

/** Password field with a show/hide eye, so reps can check what they typed on a phone. */
function PasswordInput({ id, autoComplete, minLength, label: aria }: { id?: string; autoComplete: string; minLength?: number; label: string }) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <Input id={id} name="password" type={show ? "text" : "password"} autoComplete={autoComplete} minLength={minLength} required className="pr-10" />
      <button type="button" onClick={() => setShow((v) => !v)} aria-label={aria} title={aria} className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-stone-400 hover:text-ink">
        {show ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
    </div>
  );
}

/**
 * Ask Chrome / Edge to save the email and password in the browser's own password manager
 * (Tudela Draws CRM never stores it). Other browsers offer to save from the form itself.
 */
async function offerToSavePassword(id: string, password: string) {
  const PC = typeof window !== "undefined" ? (window as unknown as { PasswordCredential?: new (d: { id: string; password: string; name?: string }) => Credential }).PasswordCredential : undefined;
  if (!PC || !navigator.credentials?.store) return;
  try {
    await Promise.race([navigator.credentials.store(new PC({ id, password, name: id })), new Promise((r) => setTimeout(r, 2500))]);
  } catch { /* the browser said no: nothing to do */ }
}

/** "Sign in with Face ID": on a device where the rep turned quick sign-in on. */
function FaceIdSignIn({ lang }: { lang: Lang }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const apple = typeof navigator !== "undefined" && /iPhone|iPad|Macintosh/.test(navigator.userAgent);
  const windows = typeof navigator !== "undefined" && /Windows/.test(navigator.userAgent);
  const go = async () => {
    setBusy(true); setErr("");
    try {
      const options = await passkeySignInOptions();
      if (!options) throw new Error("unavailable");
      const r = await passkeySignInVerify(await startAuthentication({ optionsJSON: options }));
      if (r.ok) { try { localStorage.setItem("maestri.lastActive", String(Date.now())); } catch { /* private mode */ } window.location.assign("/"); return; }
      setErr(L("That didn't work. Use your password below.", "No funcionó. Usa la contraseña de abajo."));
    } catch (e) {
      if (!(e instanceof Error && e.name === "NotAllowedError")) setErr(L("That didn't work. Use your password below.", "No funcionó. Usa la contraseña de abajo."));
    }
    setBusy(false);
  };
  // Straight to Face ID when the sign-in page opens; the button stays for a retry.
  const tried = useRef(false);
  useEffect(() => { if (!tried.current) { tried.current = true; void go(); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="mb-5 space-y-2">
      <button type="button" onClick={go} disabled={busy} className="flex w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 py-4 text-base font-semibold text-white shadow-sm hover:bg-brand-700 disabled:opacity-70">
        {busy ? <Loader2 size={22} className="animate-spin" /> : apple ? <ScanFace size={22} /> : <Fingerprint size={22} />}
        {apple ? L("Sign in with Face ID", "Entrar con Face ID") : windows ? L("Sign in with Windows Hello", "Entrar con Windows Hello") : L("Sign in with fingerprint or face", "Entrar con huella o rostro")}
      </button>
      {err && <p className="text-sm text-red-700">{err}</p>}
      <p className="text-center text-xs text-muted">{L("or with your password", "o con la contraseña")}</p>
    </div>
  );
}

export function LoginForms({ t, lang, googleEnabled, signupEnabled, faceId = false, start = "in", prefillEmail = "", prefillName = "" }: { t: Dict; lang: Lang; googleEnabled: boolean; signupEnabled: boolean; faceId?: boolean; start?: "in" | "up"; prefillEmail?: string; prefillName?: string }) {
  // A link like /login?signup=1&email=... opens "Create account" with the email filled in (used for the demo rep).
  const [mode, setMode] = useState<"in" | "up" | "reset">(start);
  // Sign in from the browser: the Supabase session cookie is written directly on this
  // device, which is more reliable on the hosting platform than setting it from the server.
  const [inState, setInState] = useState<{ error?: string } | undefined>();
  const [inPending, setInPending] = useState(false);
  // A plain form submit (not a React form action, which empties the fields), so Chrome and Edge
  // see a real sign-in and offer to save the password; then we hand it to them directly too.
  const inSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const em = String(form.get("email") ?? "").trim();
    const pw = String(form.get("password") ?? "");
    setInPending(true);
    setInState(undefined);
    // "Failed to fetch" means the browser never reached the sign-in server (Wi-Fi blip, VPN,
    // an ad/privacy blocker). Try once more after a short pause, then say so in plain words.
    const isNetErr = (m?: string) => !!m && /failed to fetch|networkerror|load failed|network request failed/i.test(m);
    let { error } = await createClient().auth.signInWithPassword({ email: em, password: pw });
    if (error && isNetErr(error.message)) {
      await new Promise((r) => setTimeout(r, 1500));
      ({ error } = await createClient().auth.signInWithPassword({ email: em, password: pw }));
    }
    if (error) {
      const msg = isNetErr(error.message)
        ? lang === "it"
          ? "No se pudo llegar al servidor de acceso. Revisa la conexión, desactiva bloqueadores de anuncios/VPN o prueba una ventana privada, luego intenta de nuevo."
          : "Can't reach the sign-in server. Check your connection, turn off any ad blocker or VPN, or try an InPrivate window, then try again."
        : lang === "it" ? (error.message === "Invalid login credentials" ? "Correo o contraseña incorrectos." : error.message === "Email not confirmed" ? "Tu correo aún no está confirmado. Revisa tu bandeja o pide ayuda al administrador." : error.message) : error.message;
      setInState({ error: msg });
      setInPending(false);
      return;
    }
    await offerToSavePassword(em, pw);
    try { await unlockAfterPassword(); localStorage.setItem("maestri.lastActive", String(Date.now())); } catch { /* still signed in */ }
    try { await skipCodeOnTrustedComputer(); } catch { /* the code is asked as usual */ }
    window.location.assign("/");
  };
  const [upState, upAction, upPending] = useActionState(signUp, undefined);
  const [rsState, rsAction, rsPending] = useActionState(sendPasswordReset, undefined);
  const [email, setEmail] = useState(prefillEmail);
  const [created, setCreated] = useState<"" | "ok" | "confirm" | "pending">("");
  const showLabel = lang === "it" ? "Mostrar u ocultar la contraseña" : "Show or hide password";

  // After creating an account, go back to Sign in with the email already filled in.
  useEffect(() => {
    if (upState?.message) {
      setCreated(upState.message === "confirm" ? "confirm" : upState.message === "pending" ? "pending" : "ok");
      setMode("in");
    }
  }, [upState]);

  return (
    <div className="rounded-2xl border border-line bg-white p-6 shadow-sm">
      {mode === "in" && faceId && <FaceIdSignIn lang={lang} />}
      {mode === "in" && (
        <form method="post" onSubmit={inSubmit} className="space-y-4">
          {created && <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{created === "pending"
            ? lang === "it" ? "Cuenta creada. El dueño debe aprobarla: podrás entrar apenas esté aprobada." : "Account created. The owner needs to approve it; you can sign in as soon as it's approved."
            : created === "confirm"
            ? lang === "it" ? "Cuenta creada. Abre el correo de confirmación que te enviamos, luego entra aquí." : "Account created. Open the confirmation email we just sent you, then sign in here."
            : lang === "it" ? "Cuenta creada. Ahora entra con tu contraseña." : "Account created. Sign in with your password."}</p>}
          <label className="block"><Label>{t.email}</Label><Input id="login-email" name="email" type="email" autoComplete="username" autoCapitalize="none" spellCheck={false} required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
          <label className="block"><Label>{t.password}</Label><PasswordInput id="login-password" autoComplete="current-password" label={showLabel} /></label>
          {inState?.error && <p className="text-sm text-red-700">{inState.error}</p>}
          <Button className="w-full" disabled={inPending}>{t.signIn}</Button>
          <button type="button" onClick={() => setMode("reset")} className="block w-full text-center text-xs text-muted hover:text-ink">{t.forgot}</button>
        </form>
      )}
      {mode === "up" && (
        <form action={upAction} className="space-y-4">
          <label className="block"><Label>{t.fullName}</Label><Input name="full_name" required defaultValue={prefillName} /></label>
          <label className="block"><Label>{t.email}</Label><Input name="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
          <label className="block"><Label hint={lang === "it" ? "al menos 10 caracteres, con un número" : "at least 10 characters, with a number"}>{t.password}</Label><PasswordInput autoComplete="new-password" minLength={10} label={showLabel} /></label>
          {upState?.error && <p className="text-sm text-red-700">{upState.error}</p>}
          <Button className="w-full" disabled={upPending}>{t.signUp}</Button>
        </form>
      )}
      {mode === "reset" && (
        <form action={rsAction} className="space-y-4">
          <label className="block"><Label>{t.email}</Label><Input name="email" type="email" required /></label>
          {rsState?.message && <p className="text-sm text-emerald-700">{t.resetSent}</p>}
          <Button className="w-full" disabled={rsPending}>{t.sendReset}</Button>
          <button type="button" onClick={() => setMode("in")} className="block w-full text-center text-xs text-muted hover:text-ink">{t.back}</button>
        </form>
      )}
      {googleEnabled && mode !== "reset" && (
        <form action={signInWithGoogle} className="mt-4 border-t border-line pt-4">
          <Button variant="secondary" className="w-full">{t.withGoogle}</Button>
        </form>
      )}
      {signupEnabled && mode !== "reset" && (
        <p className="mt-4 text-center text-xs text-muted">
          {mode === "in" ? t.noAccount : t.haveAccount}{" "}
          <button type="button" className="font-medium text-brand-600" onClick={() => setMode(mode === "in" ? "up" : "in")}>{mode === "in" ? t.signUp : t.signIn}</button>
        </p>
      )}
      <div className="mt-5 flex justify-center gap-2 text-xs">
        {(["it", "en"] as const).map((l) => (
          <button key={l} type="button" onClick={() => setLanguage(l)} className={l === lang ? "font-semibold text-ink" : "text-muted"}>{l === "it" ? "ES" : "EN"}</button>
        ))}
      </div>
    </div>
  );
}
