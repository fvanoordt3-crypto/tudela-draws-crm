"use client";

import { useEffect, useRef } from "react";

// The phone's Back button (or the browser's) closes the open panel (an email writer, a sales
// order, any pop-up) instead of leaving the page and losing what was typed.
//
// Opening a panel adds a history step on the same page; Back removes it and we close the panel.
// Closing it with its own button marks that step "spent", and the next Back skips over it, so
// one Back press always does one visible thing. Next.js copies its own router state into these
// steps (history.pushState is patched by the app router), so going back never reloads the page.

type PanelState = { mcPanel?: string; mcDepth?: number; mcSpent?: boolean };
const cur = (): PanelState => (typeof window !== "undefined" && window.history.state) || {};

let seq = 0;
let skipper = false;
/** One listener for the whole app: landing on a spent step goes one more step back. */
function installSkipper() {
  if (skipper || typeof window === "undefined") return;
  skipper = true;
  window.addEventListener("popstate", () => { if (cur().mcSpent) window.history.back(); });
}

export function useBackClose(open: boolean, onClose: () => void) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open || typeof window === "undefined") return;
    installSkipper();
    const below = cur();
    const id = `p${Date.now().toString(36)}${++seq}`;
    const depth = (below.mcDepth ?? 0) + 1;
    window.history.pushState({ mcPanel: id, mcDepth: depth }, "");
    const href = window.location.href;
    let popped = false;
    const onPop = () => {
      const s = cur();
      // Back went below this panel's step (or to another panel at the same level): close it.
      if ((s.mcDepth ?? 0) < depth || ((s.mcDepth ?? 0) === depth && s.mcPanel !== id && !s.mcSpent)) {
        popped = true;
        closeRef.current();
      }
    };
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      // Closed with its own button: leave the step, marked spent, with the panel below it (if any).
      // (A server action can wipe our mark off the step; same page and no mark = still ours.)
      const s = cur();
      const ours = s.mcPanel === id || (s.mcPanel === undefined && s.mcDepth === undefined && window.location.href === href);
      if (!popped && ours) window.history.replaceState({ mcPanel: below.mcPanel, mcDepth: below.mcDepth ?? 0, mcSpent: true }, "");
    };
  }, [open]);
}
