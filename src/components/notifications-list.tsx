"use client";

import { useEffect, useState } from "react";
import Link from "@/components/link";
import { BellRing } from "lucide-react";
import { markNotificationsRead, pushPublicKey, removePushSubscription, savePushSubscription, type NotificationRow } from "@/app/actions/notifications";
import { fmtDate } from "@/lib/dates";

/** My latest notifications; opening the page marks them read (the bell count drops). */
export function NotificationsList({ items, lang }: { items: NotificationRow[]; lang: "en" | "it" }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  useEffect(() => {
    if (!items.some((n) => !n.read_at)) return;
    const t = setTimeout(() => { markNotificationsRead().then(() => window.dispatchEvent(new Event("mc-notifications"))).catch(() => {}); }, 1500);
    return () => clearTimeout(t);
  }, [items]);
  if (!items.length) return <p className="text-sm text-muted">{L("No notifications yet.", "Aún ninguna notificación.")}</p>;
  return (
    <ul className="divide-y divide-line">
      {items.slice(0, 15).map((n) => (
        <li key={n.id}>
          <Link href={n.href ?? "/alerts"} className="flex items-start gap-2 py-2 text-sm hover:text-brand-700">
            <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.read_at ? "bg-stone-200" : "bg-brand-600"}`} />
            <span className="min-w-0 flex-1">
              <span className={`block truncate ${n.read_at ? "" : "font-semibold"}`}>{n.title}</span>
              {n.body && <span className="block text-xs text-muted">{n.body}</span>}
            </span>
            <span className="shrink-0 text-xs text-muted">{fmtDate(n.created_at.slice(0, 10), lang)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

const fromB64url = (s: string) => {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};

/** "Notify me on this phone/computer": free Web Push. Hidden where the browser can't do it or push isn't set up. */
export function PushToggle({ lang }: { lang: "en" | "it" }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [state, setState] = useState<"loading" | "off" | "on" | "blocked" | "unsupported" | "ios">("loading");
  const [key, setKey] = useState<string | null>(null);
  useEffect(() => {
    (async () => {
      const ok = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
      if (!ok) {
        const ios = /iPhone|iPad/.test(navigator.userAgent) && !(window.matchMedia("(display-mode: standalone)").matches);
        setState(ios ? "ios" : "unsupported"); return;
      }
      const k = await pushPublicKey().catch(() => null);
      if (!k) { setState("unsupported"); return; }
      setKey(k);
      if (Notification.permission === "denied") { setState("blocked"); return; }
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = await reg?.pushManager.getSubscription();
      setState(sub ? "on" : "off");
    })().catch(() => setState("unsupported"));
  }, []);
  const turnOn = async () => {
    if (!key) return;
    try {
      const reg = (await navigator.serviceWorker.getRegistration()) ?? (await navigator.serviceWorker.register("/sw.js"));
      await navigator.serviceWorker.ready;
      const perm = await Notification.requestPermission();
      if (perm !== "granted") { setState(perm === "denied" ? "blocked" : "off"); return; }
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64url(key) });
      const r = await savePushSubscription(sub.endpoint);
      setState(r.ok ? "on" : "off");
    } catch { setState("off"); }
  };
  const turnOff = async () => {
    const sub = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
    if (sub) { await removePushSubscription(sub.endpoint).catch(() => {}); await sub.unsubscribe().catch(() => {}); }
    setState("off");
  };
  if (state === "loading" || state === "unsupported") return null;
  const cls = "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium";
  if (state === "ios") return <p className="text-xs text-muted">{L("iPhone: add the app to your Home Screen (Share → Add to Home Screen) and open it from there to get notifications.", "iPhone: agrega la app a la pantalla de inicio (Compartir → Agregar a pantalla de inicio) y ábrela desde ahí para recibir notificaciones.")}</p>;
  if (state === "blocked") return <p className="text-xs text-muted">{L("Notifications are blocked for this site. Allow them in the browser's site settings.", "Las notificaciones están bloqueadas para este sitio. Permítelas en la configuración del navegador.")}</p>;
  return state === "on"
    ? <button type="button" onClick={turnOff} className={`${cls} border-emerald-600/40 bg-emerald-50 text-emerald-800`}><BellRing size={13} />{L("Notifications on for this device · turn off", "Notificaciones activas en este dispositivo · desactivar")}</button>
    : <button type="button" onClick={turnOn} className={`${cls} border-brand-600/40 bg-brand-50 text-brand-700`}><BellRing size={13} />{L("Notify me on this phone / computer", "Avísame en este celular / computadora")}</button>;
}
