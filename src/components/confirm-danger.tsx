"use client";

import { useCallback, useRef, useState, type ReactNode } from "react";
import { AlertTriangle } from "lucide-react";
import { Modal } from "@/components/modal";
import { Button } from "@/components/ui";
import { useT } from "@/components/i18n-provider";

export interface DangerAsk {
  /** What will happen, in one short line: "Move all of David's contacts to Joseph?" */
  title: string;
  /** Details: how many records, who is affected. */
  body?: ReactNode;
  /** Text of the red button, e.g. "Move 212 contacts". */
  confirmLabel: string;
  /** Can it be undone? Default false: "This can't be undone". */
  undoable?: boolean;
}

/**
 * Double confirmation for dangerous actions (bulk reassignment, sending to hundreds, deleting lists):
 * the first click opens this warning, and the action runs only after ticking "I understand" and a
 * second click on the red button. Use: const { ask, dialog } = useDangerConfirm(); if (await ask({...})) …
 */
export function useDangerConfirm() {
  const { lang } = useT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [open, setOpen] = useState<DangerAsk | null>(null);
  const [sure, setSure] = useState(false);
  const resolver = useRef<((ok: boolean) => void) | null>(null);

  const ask = useCallback((a: DangerAsk) => new Promise<boolean>((resolve) => {
    resolver.current = resolve;
    setSure(false);
    setOpen(a);
  }), []);
  const close = (ok: boolean) => {
    resolver.current?.(ok);
    resolver.current = null;
    setOpen(null);
  };

  const dialog = open ? (
    <Modal onClose={() => close(false)} align="center" className="max-w-md">
      <div className="flex gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-red-50 text-red-600"><AlertTriangle size={20} /></span>
        <div className="min-w-0 flex-1 space-y-2">
          <p className="font-semibold">{open.title}</p>
          {open.body && <div className="text-sm text-stone-700">{open.body}</div>}
          <p className="text-sm font-medium text-red-700">{open.undoable ? L("Undoing this later takes work: check before you go on.", "Deshacerlo después requiere trabajo: revisa antes de continuar.") : L("Are you sure? This can't be undone.", "¿Seguro? No se puede deshacer.")}</p>
          <label className="flex items-center gap-2 rounded-lg bg-stone-50 px-3 py-2 text-sm">
            <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} />
            {L("I understand, go ahead", "Entendido, continuar")}
          </label>
        </div>
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={() => close(false)}>{L("Cancel", "Cancelar")}</Button>
        <Button type="button" disabled={!sure} onClick={() => close(true)} className="bg-red-600 hover:bg-red-700">{open.confirmLabel}</Button>
      </div>
    </Modal>
  ) : null;

  return { ask, dialog };
}
