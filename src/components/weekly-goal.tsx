import { Target } from "lucide-react";
import { getTz } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { Card } from "@/components/ui";
import { localDate, localDayStart, weekStart } from "@/lib/dates";
import { GOAL_LABELS, goalFor, goalProgress, type GoalKey, type GoalRow } from "@/lib/goals";

const MEETING_TYPES = ["visit", "meeting", "ride_along"];

/** "This week's goal" on My day. Shows nothing until a manager sets a goal on the Team page. */
export async function WeeklyGoalCard({ userId, lang }: { userId: string; lang: "it" | "en" }) {
  const tz = await getTz();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const supabase = await createClient();
  const { data: rows, error } = await supabase.from("activity_goals").select("profile_id, calls, meetings, orders");
  if (error || !rows?.length) return null;
  const goal = goalFor(rows as GoalRow[], userId);
  if (!Object.keys(goal).length) return null;

  const today = localDate(new Date(), tz);
  const from = localDayStart(weekStart(today), tz);
  const base = () => supabase.from("activities").select("id", { count: "exact", head: true }).eq("owner_id", userId).gte("occurred_at", from);
  const [calls, meetings, orders] = await Promise.all([base().eq("type", "call"), base().in("type", MEETING_TYPES), base().eq("outcome", "order")]);
  const done: Record<GoalKey, number> = { calls: calls.count ?? 0, meetings: meetings.count ?? 0, orders: orders.count ?? 0 };
  const lines = goalProgress(goal, done, today);
  const allMet = lines.every((l) => l.done >= l.goal);

  return (
    <Card title={<span className="flex items-center gap-2"><Target size={15} className="text-brand-600" /> {L("This week's goal", "Meta de la semana")}</span>}>
      <ul className="space-y-3">
        {lines.map((l) => (
          <li key={l.key}>
            <div className="flex items-baseline justify-between text-sm">
              <span>{GOAL_LABELS[l.key][lang]}</span>
              <span className="tabular font-medium">{l.done} / {l.goal}</span>
            </div>
            <div className="mt-1 h-2 overflow-hidden rounded-full bg-stone-100">
              <div className={`h-full rounded-full ${l.done >= l.goal ? "bg-emerald-500" : l.onPace ? "bg-brand-500" : "bg-amber-400"}`} style={{ width: `${l.pct}%` }} />
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-muted">
        {allMet ? L("Goal reached this week. Well done!", "Meta cumplida esta semana. ¡Bien hecho!") : L("Counts the calls, meetings and orders you log from Monday.", "Cuenta llamadas, reuniones y pedidos registrados desde el lunes.")}
      </p>
    </Card>
  );
}
