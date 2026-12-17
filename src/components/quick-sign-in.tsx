"use client";

import { useEffect, useState } from "react";
import { Fingerprint, Loader2, ScanFace, ShieldCheck, Trash2 } from "lucide-react";
import { startRegistration } from "@simplewebauthn/browser";
import { lockDevice, passkeyRegisterOptions, passkeyRegisterVerify, passkeyRemove } from "@/app/actions/passkey";
import { Modal } from "@/components/modal";

const LAST_ACTIVE = "maestri.lastActive";
const SKIP = "maestri.quickSignIn.skip";
/** Ask for Face ID again after the app sat unused this long. */
const IDLE_MS = 10 * 60_000;

const store = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};
const isApple = () => typeof navigator !== "undefined" && /iPhone|iPad|Macintosh/.test(navigator.userAgent);
const isWindows = () => typeof navigator !== "undefined" && /Windows/.test(navigator.userAgent);
const bioName = (lang: "en" | "it") => (isApple() ? "Face ID" : isWindows() ? "Windows Hello" : lang === "it" ? "huella o rostro" : "fingerprint or face");
/** "Not now" holds for two weeks, then the offer comes back once. */
const SKIP_DAYS = 14;

/** Can this device check a face or fingerprint (Face ID, Touch ID, Android, Windows Hello)? */
async function canUseBiometrics(): Promise<boolean> {
  try {
    return typeof window !== "undefined" && !!window.PublicKeyCredential && (await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable());
  } catch { return false; }
}

async function enroll(): Promise<{ ok: boolean; cancelled?: boolean }> {
  try {
    const options = await passkeyRegisterOptions();
    const response = await startRegistration({ optionsJSON: options });
    const r = await passkeyRegisterVerify(response);
    if (r.ok) store.set(LAST_ACTIVE, String(Date.now()));
    return { ok: r.ok };
  } catch (e) {
    return { ok: false, cancelled: e instanceof Error && e.name === "NotAllowedError" };
  }
}

/** What the rep agrees to before turning it on. */
export function PolicyText({ lang }: { lang: "en" | "it" }) {
  return lang === "it" ? (
    <ul className="list-disc space-y-1 pl-5 text-sm text-stone-700">
      <li>Sigues conectado a Tudela Draws CRM en este dispositivo hasta que salgas. Para abrirlo basta{bioName(lang)}, sin código de 6 dígitos.</li>
      <li>Tu rostro, tu huella o el PIN se quedan en el dispositivo: Tudela Draws CRM no los ve ni los guarda.</li>
      <li>Tu contraseña no la guarda Tudela Draws CRM. Si quieres, el dispositivo o el navegador pueden recordarla de forma protegida.</li>
      <li>Cualquiera que pueda desbloquear este dispositivo con tu rostro o tu huella podrá abrir el CRM. Úsalo solo en tu dispositivo.</li>
      <li>Puedes desactivarlo cuando quieras desde la página Cuenta; el dueño puede desactivar tu acceso en cualquier momento.</li>
    </ul>
  ) : (
    <ul className="list-disc space-y-1 pl-5 text-sm text-stone-700">
      <li>You stay signed in to Tudela Draws CRM on this device until you sign out. To open it, you just use {bioName(lang)}, with no 6-digit code.</li>
      <li>Your face, fingerprint or PIN stays on your device: Tudela Draws CRM never sees or stores it.</li>
      <li>Tudela Draws CRM does not store your password. If you like, your device or browser can remember it in its own protected password store.</li>
      <li>Anyone who can unlock this device with your face or fingerprint can open the CRM. Only turn this on for your own device.</li>
      <li>You can turn it off any time on the Account page, and the owner can turn your access off at any time.</li>
    </ul>
  );
}

/**
 * Lives in the app shell. On a device with quick sign-in on, it locks the app after
 * 10 minutes unused, so the next open asks for Face ID. On a device without it, it
 * offers to turn it on once (with the policy to agree to).
 */
export function QuickSignIn({ enrolled, lang }: { enrolled: boolean; lang: "en" | "it" }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [offer, setOffer] = useState(false);
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    if (!enrolled) {
      const skipped = Number(store.get(SKIP) ?? 0);
      if (!skipped || Date.now() - skipped > SKIP_DAYS * 86400_000) void canUseBiometrics().then((ok) => setOffer(ok));
      return;
    }
    const lockIfIdle = () => {
      const last = Number(store.get(LAST_ACTIVE) ?? 0);
      if (last && Date.now() - last > IDLE_MS) {
        void lockDevice().then(() => window.location.replace(`/unlock?next=${encodeURIComponent(location.pathname + location.search)}`));
        return true;
      }
      store.set(LAST_ACTIVE, String(Date.now()));
      return false;
    };
    if (lockIfIdle()) return;
    const onShow = () => { if (document.visibilityState === "visible") lockIfIdle(); else store.set(LAST_ACTIVE, String(Date.now())); };
    const touch = () => store.set(LAST_ACTIVE, String(Date.now()));
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("pointerdown", touch, { passive: true });
    window.addEventListener("keydown", touch);
    const t = setInterval(() => { if (document.visibilityState === "visible") touch(); }, 60_000);
    return () => { document.removeEventListener("visibilitychange", onShow); window.removeEventListener("pointerdown", touch); window.removeEventListener("keydown", touch); clearInterval(t); };
  }, [enrolled]);

  if (!offer) return null;
  const later = () => { store.set(SKIP, String(Date.now())); setOffer(false); };
  const turnOn = async () => {
    setBusy(true); setMsg("");
    const r = await enroll();
    setBusy(false);
    if (r.ok) { setOffer(false); window.location.reload(); return; }
    if (!r.cancelled) setMsg(L("It didn't work on this device. You can try again from the Account page.", "No funcionó en este dispositivo. Puedes intentar de nuevo desde la página Cuenta."));
  };
  const Icon = isApple() ? ScanFace : Fingerprint;
  return (
    <Modal onClose={later} className="sm:max-w-md">
      <div className="space-y-4">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-brand-50 text-brand-700"><Icon size={24} /></span>
          <h2 className="text-lg font-semibold">{L(`Open Tudela Draws CRM with ${bioName(lang)}?`, `¿Abrir Tudela Draws CRM con ${bioName(lang)}?`)}</h2>
        </div>
        <p className="text-sm text-muted">{L("No more typing your password on this device.", "No más contraseñas en este dispositivo.")}</p>
        <PolicyText lang={lang} />
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-0.5 h-4 w-4" />
          <span>{L("I agree, and this is my own device.", "Acepto, y es mi dispositivo.")}</span>
        </label>
        {msg && <p className="text-sm text-red-700">{msg}</p>}
        <div className="flex flex-col gap-2 sm:flex-row-reverse">
          <button type="button" disabled={!agree || busy} onClick={turnOn} className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 py-3 font-semibold text-white disabled:opacity-50">
            {busy ? <Loader2 size={18} className="animate-spin" /> : <ShieldCheck size={18} />} {L("Turn it on", "Activar")}
          </button>
          <button type="button" onClick={later} className="flex-1 rounded-xl border border-line px-4 py-3 text-sm text-stone-600">{L("Not now", "Ahora no")}</button>
        </div>
      </div>
    </Modal>
  );
}

export interface DeviceRow { id: string; device_name: string | null; created_at: string; last_used_at: string | null; here: boolean }

/** Account page: turn quick sign-in on for this device, see and remove devices. */
export function QuickSignInSettings({ devices, enrolled, lang }: { devices: DeviceRow[]; enrolled: boolean; lang: "en" | "it" }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [supported, setSupported] = useState<boolean | null>(null);
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  useEffect(() => { void canUseBiometrics().then(setSupported); }, []);
  const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(lang === "it" ? "es-PE" : "en-US", { month: "short", day: "numeric" }) : "—");

  const turnOn = async () => {
    setBusy(true); setMsg("");
    const r = await enroll();
    setBusy(false);
    if (r.ok) window.location.reload();
    else if (!r.cancelled) setMsg(L("It didn't work on this device.", "No funcionó en este dispositivo."));
  };
  const remove = async (id?: string) => { setBusy(true); await passkeyRemove(id); window.location.reload(); };

  return (
    <div className="space-y-3 text-sm">
      {enrolled ? (
        <p className="flex items-center gap-2 text-emerald-700"><ShieldCheck size={16} /> {L(`On for this device: open the app with ${bioName(lang)}.`, `Activo en este dispositivo: abre la app con ${bioName(lang)}.`)}</p>
      ) : supported === false ? (
        <p className="text-muted">{L("This device can't check a face or fingerprint. On a phone, or a laptop with Touch ID or Windows Hello, you can turn it on here.", "Este dispositivo no puede verificar rostro ni huella. Desde un celular, o una laptop con Touch ID o Windows Hello, puedes activarlo aquí.")}</p>
      ) : (
        <>
          <PolicyText lang={lang} />
          <label className="flex items-start gap-2"><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-0.5 h-4 w-4" /><span>{L("I agree, and this is my own device.", "Acepto, y es mi dispositivo.")}</span></label>
          <button type="button" disabled={!agree || busy || !supported} onClick={turnOn} className="flex w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 py-3 font-semibold text-white disabled:opacity-50">
            {busy ? <Loader2 size={18} className="animate-spin" /> : <ShieldCheck size={18} />} {L(`Turn on ${bioName(lang)} for this device`, `Activar ${bioName(lang)} en este dispositivo`)}
          </button>
        </>
      )}
      {msg && <p className="text-red-700">{msg}</p>}
      {devices.length > 0 && (
        <ul className="divide-y divide-line rounded-xl border border-line">
          {devices.map((d) => (
            <li key={d.id} className="flex items-center gap-3 px-3 py-2">
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{d.device_name ?? L("Device", "Dispositivo")}{d.here ? L(" (this one)", " (este)") : ""}</span>
                <span className="block text-xs text-muted">{L("Added", "Agregado")} {day(d.created_at)} · {L("last used", "último uso")} {day(d.last_used_at)}</span>
              </span>
              <button type="button" disabled={busy} onClick={() => remove(d.id)} className="rounded-full p-2 text-stone-500 hover:bg-stone-100 hover:text-red-700" aria-label={L("Remove", "Quitar")}><Trash2 size={16} /></button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
