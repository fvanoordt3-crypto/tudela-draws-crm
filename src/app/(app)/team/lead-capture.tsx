"use client";

import { useState, useTransition } from "react";
import { Copy, RefreshCw } from "lucide-react";
import { rotateLeadKey } from "@/app/actions/lead-capture";

export function CopyField({ value, label }: { value: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="flex items-stretch gap-1.5">
      <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap rounded-lg border border-line bg-stone-50 px-2.5 py-2 text-xs">{value}</code>
      <button
        type="button"
        onClick={async () => { await navigator.clipboard.writeText(value); setDone(true); setTimeout(() => setDone(false), 2000); }}
        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-line bg-white px-2.5 text-xs font-medium hover:bg-stone-50"
        title={label}
      >
        <Copy size={13} /> {done ? "✓" : label}
      </button>
    </div>
  );
}

export function RotateKey({ lang }: { lang: "it" | "en" }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState("");
  return (
    <span className="inline-flex items-center gap-2">
      {msg && <span className="text-xs text-muted">{msg}</span>}
      <button
        type="button"
        disabled={pending}
        onClick={() => {
          if (!confirm(L("Make new links? The store and website stop sending until you paste the new ones.", "¿Crear nuevos enlaces? La tienda y la web dejan de enviar hasta que pegues los nuevos."))) return;
          start(async () => { const r = await rotateLeadKey(); setMsg(r.ok ? L("New links ready", "Nuevos enlaces listos") : r.error ?? ""); });
        }}
        className="inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-medium hover:bg-stone-50 disabled:opacity-50"
      >
        <RefreshCw size={13} /> {L("New secret links", "Nuevos enlaces secretos")}
      </button>
    </span>
  );
}
