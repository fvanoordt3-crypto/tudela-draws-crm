"use client";

import { useState, useTransition } from "react";
import { removeShow } from "@/app/actions/shows";
import { Button } from "@/components/ui";

export function RemoveShow({ id, lang }: { id: string; lang: "en" | "it" }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [pending, start] = useTransition();
  const [err, setErr] = useState("");
  return (
    <div className="mt-4 flex items-center gap-3 border-t border-line pt-4">
      <Button type="button" size="sm" variant="danger" disabled={pending}
        onClick={() => confirm(L("Remove this show from the plan? People met there stay in the CRM.", "¿Quitar esta feria del plan? Las personas que conociste quedan en el CRM.")) && start(async () => {
          const r = await removeShow(id);
          if (r?.error) setErr(r.error);
        })}>
        {L("Remove show", "Eliminar feria")}
      </Button>
      {err && <span className="text-xs text-red-700">{err}</span>}
    </div>
  );
}
