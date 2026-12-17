"use client";

import { useLayoutEffect, type RefObject } from "react";
import { fitShift } from "@/lib/fit";

/**
 * Keeps a dropdown / pop-up inside the screen on phones and laptops:
 * slides it sideways when it would be cut off at the left or right edge,
 * caps its width to the screen, and scrolls it into view when it opens below the fold.
 */
export function useFitInView(ref: RefObject<HTMLElement | null>, open: boolean) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!open || !el) return;
    const place = () => {
      el.style.maxWidth = "calc(100vw - 16px)";
      el.style.translate = "";
      const r = el.getBoundingClientRect();
      const vw = document.documentElement.clientWidth || window.innerWidth;
      const dx = fitShift(r.left, r.right, vw);
      if (dx) el.style.translate = `${dx}px 0`;
    };
    place();
    const r = el.getBoundingClientRect();
    // Phones: the bottom tab bar covers ~5rem, so treat that as off screen too.
    const bottomBar = window.innerWidth < 640 ? 88 : 8;
    if (r.bottom > window.innerHeight - bottomBar && r.height < window.innerHeight) {
      el.style.scrollMarginBottom = `${bottomBar}px`;
      el.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [ref, open]);
}
