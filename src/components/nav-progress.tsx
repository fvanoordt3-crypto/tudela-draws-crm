"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

/**
 * A thin line across the top the moment a link is clicked, until the new page is in.
 * Changing a filter or a period keeps the old page on screen while the new one loads;
 * this line is the sign that the click was heard. Costs nothing on the server.
 */
export function NavProgress() {
  const path = usePathname();
  const search = useSearchParams().toString();
  const [on, setOn] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  // The address changed: the new page is showing.
  useEffect(() => {
    window.clearTimeout(timer.current);
    setOn(false);
  }, [path, search]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      let url: URL;
      try { url = new URL(a.href, location.href); } catch { return; }
      if (url.origin !== location.origin) return;
      if (url.pathname === location.pathname && url.search === location.search) return; // same page (or just a #anchor)
      if (url.pathname.startsWith("/api/")) return; // file downloads never change the address
      setOn(true);
      // Never leave the line running if the page did not change after all.
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setOn(false), 8000);
    };
    document.addEventListener("click", onClick);
    return () => { document.removeEventListener("click", onClick); window.clearTimeout(timer.current); };
  }, []);

  if (!on) return null;
  return (
    <div aria-hidden className="pointer-events-none fixed inset-x-0 top-0 z-[60] h-0.5 overflow-hidden">
      <div className="nav-progress h-full w-1/3 rounded-full bg-brand-600" />
    </div>
  );
}
