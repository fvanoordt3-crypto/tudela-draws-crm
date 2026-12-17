// One calendar for My day (11 Dec): each day of the week shows calendar meetings AND what was logged
// (calls, visits, emails, ticked tasks) AND what is still to do, with nothing shown twice.
// Pure logic (no database, no React), so it is tested in __tests__/week-calendar.test.ts.

export interface WcEvent {
  /** unique per occurrence */
  key: string;
  /** "cal:<uid>@<start>": the subject an activity gets when this meeting is logged */
  marker: string;
  day: string; // YYYY-MM-DD
  start: string; // ISO, or YYYY-MM-DD when all day
  allDay: boolean;
  over: boolean;
  /** logged according to the calendar loader (it only looks back ~11 days) */
  logged: boolean;
  contactIds: string[];
  companyIds: string[];
}

export interface WcActivity {
  id: string;
  subject: string | null;
  occurred_at: string;
  day: string; // the activity's day (office time)
  contact_id: string | null;
  company_id: string | null;
}

export interface WcPlan {
  key: string;
  done: boolean;
  date: string; // YYYY-MM-DD
  /** exact due time of a task (null for a contact's next-step date) */
  due_at: string | null;
  contact_id: string | null;
  company_id: string | null;
}

export interface WcDay<E, A, P> {
  date: string;
  /** meetings, each with the activities and tasks it stands for (shown once, as the meeting) */
  events: { ev: E; done: boolean; acts: A[]; plans: P[] }[];
  /** logged work with no meeting behind it */
  acts: A[];
  /** tasks ticked off that logged nothing else */
  doneTasks: P[];
  /** still to do (not a meeting already in the calendar) */
  open: P[];
  /** counts for the week strip */
  doneCount: number;
  openCount: number;
}

const near = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) <= 60_000;

/**
 * Put the week together. A logged meeting appears once: as the meeting, ticked, with its notes.
 * An activity belongs to a meeting when it was logged from it (same marker), or when the meeting is over and
 * the activity is the same day with one of the meeting's people or accounts. A task belongs to a meeting when it
 * is for one of its people and due at the meeting's start (that is how the CRM books one).
 */
export function buildWeekCalendar<E extends WcEvent, A extends WcActivity, P extends WcPlan>(
  dates: string[], events: E[], activities: A[], plans: P[],
): { days: WcDay<E, A, P>[]; done: number; pending: P[] } {
  const used = new Set<string>();
  const usedPlan = new Set<string>();
  const evDays = new Map<string, { ev: E; done: boolean; acts: A[]; plans: P[] }[]>();
  const inWeek = new Set(dates);
  const sorted = [...events].filter((e) => inWeek.has(e.day)).sort((a, b) => a.start.localeCompare(b.start));

  // 1. Activities logged straight from a meeting.
  const byMarker = new Map<string, A[]>();
  for (const a of activities) if (a.subject?.startsWith("cal:")) byMarker.set(a.subject, [...(byMarker.get(a.subject) ?? []), a]);
  const rows = sorted.map((ev) => {
    const acts = byMarker.get(ev.marker) ?? [];
    acts.forEach((a) => used.add(a.id));
    return { ev, done: ev.logged || acts.length > 0, acts: [...acts], plans: [] as P[] };
  });
  // 2. Over, not logged from the calendar, but logged by hand the same day with the same person or account.
  for (const r of rows) {
    if (!r.ev.over) continue;
    for (const a of activities) {
      if (used.has(a.id) || a.day !== r.ev.day) continue;
      if ((a.contact_id && r.ev.contactIds.includes(a.contact_id)) || (!a.contact_id && a.company_id && r.ev.companyIds.includes(a.company_id))) {
        used.add(a.id); r.acts.push(a); r.done = true;
      }
    }
  }
  // 3. Tasks the CRM made when the meeting was booked.
  for (const r of rows) {
    if (r.ev.allDay) continue;
    for (const p of plans) {
      if (usedPlan.has(p.key) || !p.due_at || !p.contact_id || !r.ev.contactIds.includes(p.contact_id) || !near(p.due_at, r.ev.start)) continue;
      usedPlan.add(p.key); r.plans.push(p);
      if (p.done && r.ev.over) r.done = true;
    }
  }
  for (const r of rows) evDays.set(r.ev.day, [...(evDays.get(r.ev.day) ?? []), r]);

  const freeActs = activities.filter((a) => !used.has(a.id));
  // A ticked task that also logged a call/visit with that person that day is counted once (as the activity).
  const loggedKey = new Set(activities.map((a) => `${a.day}|${a.contact_id ?? ""}`));
  const pending = plans.filter((p) => !p.done);
  let done = 0;
  const days = dates.map((date) => {
    const evs = evDays.get(date) ?? [];
    const acts = freeActs.filter((a) => a.day === date);
    const doneTasks = plans.filter((p) => p.done && p.date === date && !usedPlan.has(p.key) && !(p.contact_id && loggedKey.has(`${p.date}|${p.contact_id}`)));
    const open = plans.filter((p) => !p.done && p.date === date && !usedPlan.has(p.key));
    const doneCount = evs.filter((e) => e.done).length + acts.length + doneTasks.length;
    // A meeting still ahead (or over and not logged) that stands for a task counts as that task.
    const openCount = open.length + evs.filter((e) => !e.done && e.plans.some((p) => !p.done)).length;
    done += doneCount;
    return { date, events: evs, acts, doneTasks, open, doneCount, openCount };
  });
  return { days, done, pending };
}
