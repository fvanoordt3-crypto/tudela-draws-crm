"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { runDueSteps, stopEnrollment, type RunResult } from "@/app/actions/sequences";
import { Button } from "@/components/ui";
import { useT } from "@/components/i18n-provider";

function summary(r: RunResult, lang: string): string {
  const it = lang === "it";
  const parts = [
    r.emails && (it ? `${r.emails} correos enviados` : `${r.emails} emails sent`),
    r.tasks && (it ? `${r.tasks} llamadas/tareas agregadas a hoy` : `${r.tasks} calls/tasks added to today`),
    r.stopped && (it ? `${r.stopped} detenidas (ya en contacto)` : `${r.stopped} stopped (already talking)`),
  ].filter(Boolean);
  return parts.join(" · ");
}

/** Runs due sequence steps once when My Day opens; shows a one-line note when something happened. */
export function SequenceAutoRun() {
  const { lang } = useT();
  const router = useRouter();
  const [res, setRes] = useState<RunResult | null>(null);
  useEffect(() => {
    let live = true;
    runDueSteps().then((r) => { if (!live) return; setRes(r); if (r.emails || r.tasks || r.stopped) router.refresh(); }).catch(() => {});
    return () => { live = false; };
  }, [router]);
  if (!res) return null;
  const s = summary(res, lang);
  if (!s && !(res.waiting && res.needsMailbox)) return null;
  return (
    <div className="rounded-2xl bg-brand-50 px-4 py-3 text-sm">
      <b>{lang === "it" ? "Secuencias" : "Sequences"}:</b> {s}
      {res.waiting > 0 && res.needsMailbox && <p className="text-amber-800">{lang === "it" ? `${res.waiting} correos en espera. ` : `${res.waiting} emails waiting. `}{res.needsMailbox}</p>}
    </div>
  );
}

export function RunNow() {
  const { lang } = useT();
  const router = useRouter();
  const [msg, setMsg] = useState("");
  const [pending, start] = useTransition();
  return (
    <span className="inline-flex items-center gap-2">
      {msg && <span className="text-xs text-muted">{msg}</span>}
      <Button variant="secondary" disabled={pending} onClick={() => start(async () => {
        const r = await runDueSteps();
        setMsg(summary(r, lang) || (r.needsMailbox ?? (lang === "it" ? "Nada por vencer." : "Nothing due right now.")));
        router.refresh();
      })}>{lang === "it" ? "Ejecutar ahora" : "Run due steps now"}</Button>
    </span>
  );
}

export function StopButtons({ id }: { id: string }) {
  const { lang } = useT();
  const [pending, start] = useTransition();
  return (
    <span className="flex shrink-0 gap-1">
      <Button size="sm" variant="secondary" disabled={pending} onClick={() => start(async () => { await stopEnrollment(id, true); })}>{lang === "it" ? "Respondió" : "Replied"}</Button>
      <Button size="sm" variant="ghost" disabled={pending} onClick={() => start(async () => { await stopEnrollment(id, false); })}>{lang === "it" ? "Detener" : "Stop"}</Button>
    </span>
  );
}
