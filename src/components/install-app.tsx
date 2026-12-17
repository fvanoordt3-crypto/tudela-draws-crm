"use client";

import { useEffect, useState } from "react";
import { Download, Share, SquarePlus, X } from "lucide-react";
import { useT } from "@/components/i18n-provider";

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let deferred: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();

/** Registers the service worker and remembers Android's install prompt. Mounted once in the root layout. */
export function AppShell() {
  useEffect(() => {
    if ("serviceWorker" in navigator && location.hostname !== "localhost") navigator.serviceWorker.register("/sw.js").catch(() => {});
    const onPrompt = (e: Event) => { e.preventDefault(); deferred = e as InstallPromptEvent; listeners.forEach((l) => l()); };
    const onInstalled = () => { deferred = null; listeners.forEach((l) => l()); };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => { window.removeEventListener("beforeinstallprompt", onPrompt); window.removeEventListener("appinstalled", onInstalled); };
  }, []);
  return null;
}

type Platform = "installed" | "ios" | "android" | "other";

function usePlatform(): [Platform, boolean] {
  const [platform, setPlatform] = useState<Platform>("other");
  const [canPrompt, setCanPrompt] = useState(false);
  useEffect(() => {
    const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
    const ua = navigator.userAgent;
    const ios = /iPhone|iPad|iPod/.test(ua) || (ua.includes("Macintosh") && navigator.maxTouchPoints > 1);
    setPlatform(standalone ? "installed" : ios ? "ios" : /Android/.test(ua) ? "android" : "other");
    const update = () => setCanPrompt(!!deferred);
    update();
    listeners.add(update);
    return () => { listeners.delete(update); };
  }, []);
  return [platform, canPrompt];
}

/** How to put the app on the phone: one tap on Android, two steps on iPhone. */
export function InstallApp({ variant = "card" }: { variant?: "card" | "banner" }) {
  const { lang } = useT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [platform, canPrompt] = usePlatform();
  const [hidden, setHidden] = useState(true);

  useEffect(() => {
    try { setHidden(variant === "banner" && localStorage.getItem("install-banner-dismissed") === "1"); } catch { setHidden(false); }
  }, [variant]);

  if (platform === "installed") {
    return variant === "card" ? <p className="text-sm text-emerald-700">{L("You're using the installed app.", "Estás usando la app instalada.")}</p> : null;
  }
  if (variant === "banner" && (hidden || platform === "other")) return null;

  const install = async () => {
    if (!deferred) return;
    await deferred.prompt();
    await deferred.userChoice;
    deferred = null;
  };
  const dismiss = () => { try { localStorage.setItem("install-banner-dismissed", "1"); } catch {} setHidden(true); };

  return (
    <div className={variant === "banner" ? "relative rounded-2xl border border-brand-100 bg-brand-50 p-4 md:hidden" : "space-y-3"}>
      {variant === "banner" && <button onClick={dismiss} className="absolute right-3 top-3 text-stone-400" aria-label="Close"><X size={16} /></button>}
      <div className="flex items-start gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/icon-192.png" alt="" className="h-11 w-11 shrink-0 rounded-xl" />
        <div className="min-w-0 pr-5">
          <p className="font-medium">{L("Put Tudela Draws CRM on your phone", "Pon Tudela Draws CRM en tu celular")}</p>
          <p className="text-sm text-muted">{L("An app icon on your home screen that opens full screen. No app store, nothing to pay.", "Un ícono en la pantalla de inicio que se abre en pantalla completa. Sin tiendas, gratis.")}</p>
        </div>
      </div>
      {platform === "ios" || (platform === "other" && variant === "card") ? (
        <ol className="space-y-1.5 text-sm">
          {platform === "other" && <li className="text-muted">{L("On iPhone (Safari):", "En iPhone (Safari):")}</li>}
          <li className="flex items-center gap-2">1. {L("Tap", "Toca")} <Share size={16} className="text-brand-700" /> <b>{L("Share", "Compartir")}</b> {L("at the bottom of Safari", "abajo en Safari")}</li>
          <li className="flex items-center gap-2">2. {L("Tap", "Toca")} <SquarePlus size={16} className="text-brand-700" /> <b>{L("Add to Home Screen", "Agregar a pantalla de inicio")}</b></li>
          {platform === "other" && <li className="pt-1 text-muted">{L("On Android (Chrome): open the ⋮ menu and tap Install app.", "En Android (Chrome): abre el menú ⋮ y toca Instalar app.")}</li>}
        </ol>
      ) : canPrompt ? (
        <button onClick={install} className="flex w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white">
          <Download size={16} /> {L("Install the app", "Instalar la app")}
        </button>
      ) : (
        <p className="text-sm">{L("In Chrome, open the ⋮ menu and tap ", "En Chrome, abre el menú ⋮ y toca ")}<b>{L("Install app", "Instalar app")}</b>{L(" (or Add to Home screen).", " (o Agregar a pantalla de inicio).")}</p>
      )}
    </div>
  );
}
