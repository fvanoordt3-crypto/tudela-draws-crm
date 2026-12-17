"use client";

import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import clsx from "clsx";
import { X } from "lucide-react";
import { useBackClose } from "@/components/use-back-close";
import { useT } from "@/components/i18n-provider";

/** The round X that closes a panel: big enough to hit with a thumb, dark enough to see (joe, 14 Dec). */
export function CloseX({ onClick, className, small }: { onClick: () => void; className?: string; small?: boolean }) {
  const { lang } = useT();
  return (
    <button type="button" onClick={onClick} aria-label={lang === "it" ? "Cerrar" : "Close"} title={lang === "it" ? "Cerrar" : "Close"}
      className={clsx(small ? "h-8 w-8" : "h-10 w-10", "flex shrink-0 items-center justify-center rounded-full border border-stone-300 bg-white text-stone-800 shadow-sm transition hover:bg-stone-100 focus-visible:outline-2 focus-visible:outline-brand-500", className)}>
      <X size={small ? 16 : 20} strokeWidth={2.25} aria-hidden />
    </button>
  );
}

/**
 * A dialog rendered straight into <body>. Rendering it in place breaks when a
 * parent has a backdrop blur (like the top bar): the browser then pins the
 * "fixed" overlay to that parent, and half the form ends up off screen.
 * The phone's Back button closes it (onBack, else onClose) instead of leaving the page.
 * A round X stays pinned at the top right while the panel scrolls (hideX when the panel draws its own).
 */
export function Modal({ onClose, onBack, children, className, align = "sheet", hideX }: {
  onClose: () => void; children: ReactNode; className?: string; align?: "sheet" | "center";
  /** what Back does, when it should differ from Close (e.g. close but keep the draft) */
  onBack?: () => void;
  hideX?: boolean;
}) {
  const [mounted, setMounted] = useState(false);
  useBackClose(true, onBack ?? onClose);
  useEffect(() => {
    setMounted(true);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, []);
  if (!mounted) return null;
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      className={clsx("fixed inset-0 z-50 flex justify-center bg-black/30", align === "sheet" ? "items-end sm:items-center sm:p-4" : "items-center p-4")}
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className={clsx("max-h-[92dvh] w-full max-w-[100vw] overflow-auto overscroll-contain bg-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-xl sm:p-5", align === "sheet" ? "rounded-t-2xl sm:rounded-2xl" : "rounded-2xl", className)}>
        {!hideX && (
          <div className="sticky top-0 z-30 flex h-0 justify-end">
            <CloseX onClick={onClose} className="-mr-1 -mt-1 sm:-mr-2 sm:-mt-2" />
          </div>
        )}
        {/* The X floats over the panel's top right; modal-body keeps the first header row clear of it (badges were hidden under it). */}
        <div className={hideX ? undefined : "modal-body"}>{children}</div>
      </div>
    </div>,
    document.body,
  );
}
