"use client";

import { useEffect } from "react";
import { hasOpenDraft } from "@/lib/drafts";

/**
 * After a new version is published, a page that was already open still points at
 * the old version's server functions, and buttons fail with "Server Action not found".
 * Reload once to pick up the new version instead of showing an error.
 */
export function StalePageReload() {
  useEffect(() => {
    const isStale = (msg: unknown) => /Server Action .* was not found|UnrecognizedActionError|Failed to find Server Action/i.test(String(msg));
    const reload = () => {
      try {
        const last = Number(sessionStorage.getItem("stale-reload") ?? 0);
        if (Date.now() - last < 15000) return; // avoid loops
        sessionStorage.setItem("stale-reload", String(Date.now()));
      } catch {}
      window.location.reload();
    };
    const onRejection = (e: PromiseRejectionEvent) => {
      if (isStale(e.reason?.message ?? e.reason) || e.reason?.name === "UnrecognizedActionError") reload();
    };
    const onError = (e: ErrorEvent) => {
      if (isStale(e.message) || isStale(e.error?.name)) reload();
    };
    // Check for a newer version when the tab comes back into view and every five
    // minutes, and reload while nobody is in the middle of typing.
    const mine = process.env.NEXT_PUBLIC_BUILD_ID;
    // An open writer with unsent work (email, order, notes) also counts, even when no box has focus.
    const busy = () => hasOpenDraft() || !!document.querySelector("[role=dialog]") || !!document.activeElement?.closest("input,textarea,select,[contenteditable]");
    const check = async () => {
      if (!mine || mine === "dev" || document.visibilityState !== "visible") return;
      try {
        // A plain file, not a server route: the check must not use the app server (Error 1102).
        const r = await fetch("/version.json", { cache: "no-store" });
        const { build } = await r.json();
        if (build && build !== mine && !busy()) reload();
      } catch {}
    };
    const timer = window.setInterval(check, 300000);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    window.addEventListener("unhandledrejection", onRejection);
    window.addEventListener("error", onError);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
      window.removeEventListener("unhandledrejection", onRejection);
      window.removeEventListener("error", onError);
    };
  }, []);
  return null;
}
