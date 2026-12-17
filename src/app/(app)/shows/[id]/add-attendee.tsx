"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { addAttendeeToCrm } from "@/app/actions/show-attendees";

export function AddAttendee({ id, showId, lang }: { id: string; showId: string; lang: "en" | "it" }) {
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <button
      disabled={pending}
      title={err}
      onClick={() => start(async () => { const r = await addAttendeeToCrm(id, showId); if (r.error) setErr(r.error); else router.refresh(); })}
      className={`shrink-0 rounded-lg border px-2.5 py-1.5 text-xs font-medium disabled:opacity-50 ${err ? "border-red-300 text-red-700" : "border-line"}`}
    >{err ? err.slice(0, 40) : lang === "it" ? "Agregar al CRM" : "Add to my CRM"}</button>
  );
}
