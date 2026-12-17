"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveGoals } from "@/app/actions/goals";
import { Button, Input } from "@/components/ui";
import { GOAL_KEYS, GOAL_LABELS, type GoalRow } from "@/lib/goals";

/** Manager sets weekly activity goals: a team line, plus optional per-rep lines. Empty = no goal. */
export function GoalsEditor({ people, rows, lang, ready }: { people: { id: string; full_name: string }[]; rows: GoalRow[]; lang: "it" | "en"; ready: boolean }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState("");
  const row = (id: string | null) => rows.find((r) => r.profile_id === id);
  const line = (who: string, name: string, r?: GoalRow, hint?: string) => (
    <tr key={who}>
      <td className="py-1.5 pr-3"><p className="font-medium">{name}</p>{hint && <p className="text-xs text-muted">{hint}</p>}</td>
      {GOAL_KEYS.map((k) => (
        <td key={k} className="py-1.5 pr-2"><Input name={`${who}:${k}`} type="number" min={0} inputMode="numeric" defaultValue={r?.[k] ?? ""} placeholder="—" className="w-20 px-2 text-right" /></td>
      ))}
    </tr>
  );
  return (
    <form action={(f) => start(async () => { const r = await saveGoals(f); setMsg(r.error ?? L("Saved.", "Guardado.")); router.refresh(); })} className="space-y-3">
      <p className="text-sm text-muted">{L(
        "Optional. Account Executives see their progress on My day only when a goal is set. Leave a box empty for no goal. Tip: set goals after a month of real data, and weigh meetings and orders more than calls. Big call quotas make people log calls they never made.",
        "Opcional. Los vendedores ven su avance en Mi día solo si hay una meta. Deja vacío para no tener meta. Consejo: fíjalas después de un mes de datos reales y da más peso a ventas y reuniones que a llamadas. Cuotas de llamadas muy altas empujan a registrar llamadas que nunca ocurrieron.")}</p>
      {!ready && <p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-800">{L("Run the database change (3-forecast-and-voicemail.sql) in Supabase to switch goals on.", "Ejecuta el cambio en la base de datos (forecast-and-voicemail) en Supabase para activar las metas.")}</p>}
      <div className="overflow-x-auto">
        <table className="text-sm">
          <thead className="text-left text-xs text-muted"><tr><th className="py-1 pr-3 font-medium">{L("Per week", "Por semana")}</th>{GOAL_KEYS.map((k) => <th key={k} className="py-1 pr-2 font-medium">{GOAL_LABELS[k][lang]}</th>)}</tr></thead>
          <tbody className="divide-y divide-line">
            {line("team", L("Whole team", "Todo el equipo"), row(null), L("Everyone, unless set below", "Todos, salvo lo indicado abajo"))}
            {people.map((p) => line(p.id, p.full_name, row(p.id)))}
          </tbody>
        </table>
      </div>
      <div className="flex items-center gap-3">
        <Button size="sm" disabled={pending || !ready}>{pending ? "…" : L("Save goals", "Guardar metas")}</Button>
        {msg && <span className="text-xs text-muted">{msg}</span>}
      </div>
    </form>
  );
}
