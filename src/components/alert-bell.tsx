"use client";

import Link from "@/components/link";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { Bell } from "lucide-react";
import { alertCount } from "@/app/actions/alerts";
import { useT } from "@/components/i18n-provider";

/** Bell with the number of things that need action; loads after the page so it never slows it down. */
export function AlertBell() {
  const { lang } = useT();
  const path = usePathname();
  const [n, setN] = useState<number | null>(null);
  useEffect(() => {
    // Counted at most every 5 minutes, shared across pages: it used to recount on every page change,
    // which doubled the server work of each click (Cloudflare free plan CPU limit, Error 1102).
    let live = true;
    const KEY = "alert-count";
    const load = (force = false) => {
      try {
        const hit = JSON.parse(sessionStorage.getItem(KEY) || "null") as { n: number; at: number } | null;
        if (!force && hit && Date.now() - hit.at < 5 * 60_000) { setN(hit.n); return; }
      } catch {}
      alertCount().then((x) => {
        if (!live) return;
        setN(x);
        try { sessionStorage.setItem(KEY, JSON.stringify({ n: x, at: Date.now() })); } catch {}
      }).catch(() => {});
    };
    load(path === "/alerts");
    const id = setInterval(() => document.visibilityState === "visible" && load(true), 5 * 60_000);
    // A notification just arrived on this device (service worker): recount now.
    const onMsg = (e: MessageEvent) => { if (e.data?.type === "notification") load(true); };
    const sw = typeof navigator !== "undefined" && "serviceWorker" in navigator ? navigator.serviceWorker : null;
    sw?.addEventListener("message", onMsg);
    const onRead = () => load(true);
    window.addEventListener("mc-notifications", onRead);
    return () => { live = false; clearInterval(id); sw?.removeEventListener("message", onMsg); window.removeEventListener("mc-notifications", onRead); };
  }, [path]);
  const label = lang === "it" ? "Avisos" : "Alerts";
  return (
    <Link href="/alerts" className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-line bg-white text-stone-600 hover:text-brand-700" aria-label={n ? `${label}: ${n}` : label} title={label}>
      <Bell size={17} />
      {!!n && <span className="tabular absolute -right-1 -top-1 min-w-[1.15rem] rounded-full bg-brand-600 px-1 text-center text-[10px] font-semibold leading-[1.15rem] text-white">{n > 99 ? "99+" : n}</span>}
    </Link>
  );
}
