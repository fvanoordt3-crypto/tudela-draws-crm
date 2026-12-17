"use client";

import { useEffect, useRef, useState } from "react";
import { Download, FileSpreadsheet, FileText, Loader2 } from "lucide-react";
import clsx from "clsx";
import { useFitInView } from "@/components/use-fit";
import { buildPdf, buildXlsx, reportFileName, saveBlob, type Report } from "@/lib/report";

/**
 * The one Download button used on every dashboard block: Excel (to work with the numbers) or PDF
 * (to print or send). The file is built in the browser from what is on screen, with title, date and filters.
 * Pass `report` (ready-made) or `make` (built at click time, for client pages with live filters).
 */
export function DownloadReport({ lang, report, make, label, big }: { lang: string; report?: Report; make?: () => Report; label?: string; big?: boolean }) {
  const it = lang === "it";
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<"xlsx" | "pdf" | null>(null);
  const [failed, setFailed] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  useFitInView(menu, open);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", close); };
  }, [open]);

  const go = async (kind: "xlsx" | "pdf") => {
    const r = make ? make() : report;
    if (!r) return;
    setBusy(kind); setFailed(false);
    try {
      const l = it ? "it" : "en";
      const blob = kind === "xlsx" ? await buildXlsx(r, l) : await buildPdf(r, l);
      saveBlob(blob, reportFileName(r, kind));
      setOpen(false);
    } catch (e) {
      console.error(e);
      setFailed(true);
    } finally {
      setBusy(null);
    }
  };

  const item = "flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-stone-50 disabled:opacity-50";
  return (
    <div ref={box} className="relative inline-block shrink-0" data-download-report="">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="menu"
        title={it ? "Descargar como Excel o PDF" : "Download as Excel or PDF"}
        className={clsx("inline-flex items-center gap-1 rounded-full border border-stone-300 bg-white font-medium text-stone-700 hover:border-brand-600 hover:text-brand-700",
          big ? "px-3 py-1.5 text-sm" : "px-2.5 py-1 text-xs")}>
        {busy ? <Loader2 size={big ? 15 : 13} className="animate-spin" aria-hidden /> : <Download size={big ? 15 : 13} aria-hidden />}
        {label ?? (it ? "Descargar" : "Download")}
      </button>
      {open && (
        <div ref={menu} role="menu" className="absolute right-0 z-30 mt-1 w-44 overflow-hidden rounded-xl border border-line bg-white py-1 shadow-lg">
          <button type="button" role="menuitem" className={item} disabled={!!busy} onClick={() => go("xlsx")}>
            <FileSpreadsheet size={15} className="text-emerald-700" aria-hidden /> Excel (.xlsx)
          </button>
          <button type="button" role="menuitem" className={item} disabled={!!busy} onClick={() => go("pdf")}>
            <FileText size={15} className="text-red-700" aria-hidden /> PDF {it ? "(para imprimir)" : "(to print)"}
          </button>
          {failed && <p className="px-3 pb-1.5 text-xs text-red-700">{it ? "No funcionó. Intenta de nuevo." : "Didn't work. Try again."}</p>}
        </div>
      )}
    </div>
  );
}
