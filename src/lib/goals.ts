// Weekly activity goals set by a manager (Team page) and shown to each rep on My day.
// A goal is optional for each measure; with no goal at all nothing is shown.

export type GoalKey = "calls" | "meetings" | "orders";
export const GOAL_KEYS: GoalKey[] = ["calls", "meetings", "orders"];
export type Goal = Partial<Record<GoalKey, number | null>>;
export interface GoalRow extends Goal { profile_id: string | null }

export const GOAL_LABELS: Record<GoalKey, { en: string; it: string }> = {
  calls: { en: "Calls", it: "Llamadas" },
  meetings: { en: "Meetings & visits", it: "Reuniones y visitas" },
  orders: { en: "Orders", it: "Pedidos" },
};

/** The goal for one rep: their own row's numbers win, the team row fills the gaps. */
export function goalFor(rows: GoalRow[], profileId: string): Goal {
  const team: Goal = rows.find((r) => r.profile_id == null) ?? {};
  const own: Goal = rows.find((r) => r.profile_id === profileId) ?? {};
  const out: Goal = {};
  for (const k of GOAL_KEYS) {
    const v = own[k] ?? team[k] ?? null;
    if (v != null && v > 0) out[k] = v;
  }
  return out;
}

/** Working days (Mon-Fri) gone this week, today included: 1 on Monday, 5 from Friday. */
export function workdaysGone(today: string): number {
  const dow = new Date(`${today}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  return dow === 0 || dow === 6 ? 5 : dow;
}

export interface GoalLine { key: GoalKey; done: number; goal: number; pct: number; onPace: boolean }

/** Progress for each measure that has a goal; onPace compares with an even Mon-Fri spread. */
export function goalProgress(goal: Goal, done: Record<GoalKey, number>, today: string): GoalLine[] {
  const gone = workdaysGone(today);
  return GOAL_KEYS.filter((k) => goal[k]).map((k) => {
    const g = goal[k]!;
    return { key: k, done: done[k], goal: g, pct: Math.min(100, Math.round((done[k] / g) * 100)), onPace: done[k] >= Math.floor((g * gone) / 5) };
  });
}
