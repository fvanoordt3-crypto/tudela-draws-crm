"use client";

import { useState, useTransition } from "react";
import { scanBounces, undoImport } from "@/app/actions/import";
import { Button, Textarea } from "@/components/ui";
import { useT } from "@/components/i18n-provider";
import { useDangerConfirm } from "@/components/confirm-danger";

export function UndoButton({ id }: { id: string }) {
  const { t, lang } = useT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [pending, start] = useTransition();
  const { ask, dialog } = useDangerConfirm();
  return (
    <>
      {dialog}
      <Button
        size="sm"
        variant="ghost"
        disabled={pending}
        onClick={async () => {
          // Undo archives every contact and company this import created, notes and all: ask twice.
          const ok = await ask({
            title: L("Undo this whole import?", "¿Deshacer toda la importación?"),
            body: L("Every contact and company it created is removed from the CRM, including any notes or changes made on them since.", "Cada contacto y empresa creados se quitan del CRM, incluidas notas o cambios hechos después."),
            confirmLabel: t.undo,
          });
          if (ok) start(async () => { await undoImport(id); });
        }}
      >
        {t.undo}
      </Button>
    </>
  );
}

export function BounceScanner() {
  const { t, lang } = useT();
  const [text, setText] = useState("");
  const [res, setRes] = useState<{ bounced: number; left: number; unknown: string[] } | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted">{t.bouncesIntro}</p>
      <Textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder="Delivery Status Notification (Failure)… / Risposta automatica…" />
      <div className="flex items-center justify-between gap-2">
        {res ? (
          <p className="text-xs text-muted">
            {lang === "it"
              ? `${res.bounced} rebotados, ${res.left} dejaron la empresa${res.unknown.length ? `, ${res.unknown.length} no están en el CRM` : ""}.`
              : `${res.bounced} bounced, ${res.left} left their company${res.unknown.length ? `, ${res.unknown.length} not in CRM` : ""}.`}
          </p>
        ) : <span />}
        <Button size="sm" disabled={pending || !text.trim()} onClick={() => start(async () => { setRes(await scanBounces(text)); setText(""); })}>{t.scan}</Button>
      </div>
    </div>
  );
}
