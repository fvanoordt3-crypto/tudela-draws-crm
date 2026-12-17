import "server-only";
import { addDays, localDate, localDayStart } from "./dates";
import type { createClient } from "./supabase/server";

type Supa = Awaited<ReturnType<typeof createClient>>;

export interface LogActivity {
  id: string;
  type: string;
  outcome: string | null;
  body: string | null;
  occurred_at: string;
  owner_id: string;
  contact_id: string | null;
  company_id: string | null;
  /** "cal:<uid>@<start>" when it was logged from a calendar meeting */
  subject: string | null;
  contact: string | null;
  company: string | null;
  state: string | null;
}

export interface LogPlan {
  key: string;
  /** the task behind it, so it can be ticked off; null for a contact's "next step" date */
  task_id: string | null;
  kind: string | null;
  company_id: string | null;
  done: boolean;
  date: string; // YYYY-MM-DD
  /** exact due time of a task (null for a contact's next-step date) */
  due_at: string | null;
  title: string;
  owner_id: string;
  contact_id: string | null;
  contact: string | null;
  company: string | null;
}

/**
 * The weekly Sales Log the reps used to send Stefano every Friday:
 * what happened in the week starting `monday`, and what is planned for the next one.
 * `repId` null = the whole team (managers).
 */
export async function loadWeeklyLog(supabase: Supa, monday: string, repId: string | null, days = 7) {
  // `days`: the calendar's month view asks for a whole month grid (35 or 42 days) from its first Monday.
  const from = localDayStart(monday);
  const to = localDayStart(addDays(monday, days));
  const nextFrom = addDays(monday, days);
  const nextTo = addDays(monday, days + 6);

  let acts = supabase
    .from("activities")
    .select("id, type, outcome, body, subject, occurred_at, owner_id, contact_id, company_id, contacts(full_name, company_name, province), companies(name, province)")
    .gte("occurred_at", from)
    .lt("occurred_at", to)
    .neq("type", "note")
    .order("occurred_at");
  const taskCols = "id, title, kind, status, due_at, completed_at, assignee_id, contact_id, company_id, contacts(full_name, company_name), companies(name)";
  // Everything due this week or next (open or done), plus anything finished this week whatever its due date.
  let tasks = supabase
    .from("tasks")
    .select(taskCols)
    .neq("status", "cancelled")
    .gte("due_at", from)
    .lt("due_at", localDayStart(addDays(monday, days + 7)))
    .order("due_at");
  let doneEarly = supabase
    .from("tasks")
    .select(taskCols)
    .eq("status", "done")
    .gte("completed_at", from)
    .lt("completed_at", to)
    .or(`due_at.is.null,due_at.lt.${from}`);
  let steps = supabase
    .from("contacts")
    .select("id, full_name, company_name, company_id, next_step, next_step_at, owner_id")
    .is("deleted_at", null)
    .gte("next_step_at", monday)
    .lte("next_step_at", nextTo)
    .order("next_step_at");
  if (repId) {
    acts = acts.eq("owner_id", repId);
    tasks = tasks.eq("assignee_id", repId);
    doneEarly = doneEarly.eq("assignee_id", repId);
    steps = steps.eq("owner_id", repId);
  }
  const [a, t, s, e] = await Promise.all([acts, tasks, steps, doneEarly]);

  type ActRow = { id: string; type: string; outcome: string | null; body: string | null; subject: string | null; occurred_at: string; owner_id: string; contact_id: string | null; company_id: string | null; contacts: { full_name: string; company_name: string | null; province: string | null } | null; companies: { name: string; province: string | null } | null };
  type TaskRow = { id: string; title: string; kind: string; status: string; due_at: string | null; completed_at: string | null; assignee_id: string; contact_id: string | null; company_id: string | null; contacts: { full_name: string; company_name: string | null } | null; companies: { name: string } | null };
  const activities: LogActivity[] = ((a.data ?? []) as unknown as ActRow[]).map((r) => ({
    id: r.id, type: r.type, outcome: r.outcome, body: r.body, occurred_at: r.occurred_at, owner_id: r.owner_id, contact_id: r.contact_id, company_id: r.company_id, subject: r.subject,
    contact: r.contacts?.full_name ?? null, company: r.contacts?.company_name ?? r.companies?.name ?? null, state: r.contacts?.province ?? r.companies?.province ?? null,
  }));
  const taskPlan = (r: TaskRow): LogPlan => ({
    key: "t" + r.id, task_id: r.id, kind: r.kind, company_id: r.company_id, done: r.status === "done",
    date: r.status === "done" && r.completed_at && (!r.due_at || r.due_at < from) ? localDate(new Date(r.completed_at)) : localDate(new Date(r.due_at!)),
    due_at: r.due_at, title: r.title, owner_id: r.assignee_id, contact_id: r.contact_id,
    contact: r.contacts?.full_name ?? null, company: r.contacts?.company_name ?? r.companies?.name ?? null,
  });
  const all: LogPlan[] = [
    ...((t.data ?? []) as unknown as TaskRow[]).map(taskPlan),
    ...((e.data ?? []) as unknown as TaskRow[]).map(taskPlan),
    ...(s.data ?? []).map((r) => ({
      key: "c" + r.id, task_id: null, kind: null, company_id: r.company_id as string | null, done: false,
      date: r.next_step_at as string, due_at: null, title: r.next_step || "Follow up", owner_id: r.owner_id, contact_id: r.id,
      contact: r.full_name, company: r.company_name,
    })),
  ].sort((x, y) => x.date.localeCompare(y.date));
  // This week: tasks and next steps due Monday–Sunday (open = pending, ticked off = done). Next week: what is still open.
  const week = all.filter((p) => p.date >= monday && p.date < nextFrom);
  const plans = all.filter((p) => p.date >= nextFrom && !p.done);
  return { activities, week, plans, nextFrom, nextTo };
}
