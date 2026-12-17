"use client";

import { useEffect, useRef, useState } from "react";
import { Fingerprint, Loader2, ScanFace } from "lucide-react";
import { startAuthentication } from "@simplewebauthn/browser";
import { passkeyUnlockOptions, passkeyUnlockVerify } from "@/app/actions/passkey";
import { signOut } from "@/app/actions/session";

const isApple = () => typeof navigator !== "undefined" && /iPhone|iPad|Macintosh/.test(navigator.userAgent);

export function UnlockView({ lang, next }: { lang: "en" | "it"; next: string }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const tried = useRef(false);

  const unlock = async () => {
    setBusy(true); setMsg("");
    try {
      const { options, hasKeys } = await passkeyUnlockOptions();
      if (!hasKeys) { window.location.assign(next); return; }
      const response = await startAuthentication({ optionsJSON: options });
      const r = await passkeyUnlockVerify(response, next);
      if (r.ok) { try { localStorage.setItem("maestri.lastActive", String(Date.now())); } catch { /* private mode */ } window.location.replace(r.next ?? "/"); return; }
      setMsg(L("That didn't work. Try again, or use your password.", "No funcionó. Intenta de nuevo, o usa la contraseña."));
    } catch (e) {
      const name = e instanceof Error ? e.name : "";
      setMsg(name === "NotAllowedError" ? "" : L("That didn't work. Try again, or use your password.", "No funcionó. Intenta de nuevo, o usa la contraseña."));
    }
    setBusy(false);
  };

  // Ask straight away; if the phone wants a tap first, the big button is there.
  useEffect(() => { if (!tried.current) { tried.current = true; void unlock(); } }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const Icon = isApple() ? ScanFace : Fingerprint;
  return (
    <div className="mt-8 space-y-4">
      <button type="button" onClick={unlock} disabled={busy} className="mx-auto flex w-full items-center justify-center gap-3 rounded-2xl bg-brand-600 px-4 py-5 text-lg font-semibold text-white shadow-md hover:bg-brand-700 disabled:opacity-70">
        {busy ? <Loader2 size={26} className="animate-spin" /> : <Icon size={28} />}
        {isApple() ? L("Open with Face ID", "Abrir con Face ID") : L("Open with fingerprint or face", "Abrir con huella o rostro")}
      </button>
      {msg && <p className="text-sm text-red-700">{msg}</p>}
      <form action={signOut}><button className="text-sm text-muted hover:text-ink">{L("Use my password instead", "Usar la contraseña")}</button></form>
    </div>
  );
}
