"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { mergeContacts } from "@/app/actions/merge";

/** "Combinar": joins this record and its twin into one, keeping every piece of data from both. */
export function MergeButton({ a, b }: { a: string; b: string }) {
  const [busy, start] = useTransition();
  const [err, setErr] = useState("");
  const router = useRouter();
  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        disabled={busy}
        onClick={() => start(async () => {
          const r = await mergeContacts(a, b);
          if (r.ok) router.refresh();
          else setErr(r.error);
        })}
        className="rounded-lg border border-brand-600 px-3 py-1.5 text-sm font-medium text-brand-700 hover:bg-brand-50 disabled:opacity-50"
      >
        {busy ? "Combinando…" : "Combinar"}
      </button>
      {err && <span className="text-xs text-red-700">{err}</span>}
    </span>
  );
}
