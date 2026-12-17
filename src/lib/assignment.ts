// Who works a contact or account.
//
// Two different people:
//  - "Added by" (owner_id): whoever put the record in the CRM. Never changes on its own.
//  - "Assigned to": the rep whose territory (profiles.territory, a list of US states) covers the
//    record's state. That rep sees it on My day (follow-ups, overdue, gone quiet, check-ins).
//
// Rules, in order:
//  1. Consumers (e-commerce shoppers, audience = consumer) are never assigned.
//  1b. Picked by hand (custom.assigned_to, set from any list or record page) -> that rep, if still an active rep.
//      This wins over the territory, so a manager can hand one account to someone else.
//  2. A state covered by an active rep -> that rep (a shared state: the first rep is named, both work it).
//  3. No state, or a state nobody covers -> the rep who added it (if they are an active rep).
//  4. Otherwise nobody: "Unassigned". Admins and managers (Stefano, Athos, joe) never get records;
//     they oversee. Exception: a "selling manager" (Joseph Saracino, Dec 2026) is a manager who still
//     covers a territory: he works his states like an AE and supervises the team (see sellsTerritory).
import { statesOf } from "./territories";

const UUID = /^[0-9a-f-]{36}$/i;

export interface TeamMember { id: string; role: string; active?: boolean | null; territory: string | null; full_name?: string | null }

export interface Territory {
  /** state code -> rep id */
  stateRep: Map<string, string>;
  /** active reps */
  repIds: Set<string>;
  /** every covered state, sorted */
  covered: string[];
  /** rep id -> that rep's states */
  statesByRep: Map<string, string[]>;
  names: Map<string, string>;
}

/**
 * Does this person work a territory like an Account Executive? Every AE, plus a manager who still
 * covers states of their own (a manager with an empty territory only oversees).
 */
export function sellsTerritory(p: { role: string; territory?: string | null; active?: boolean | null }): boolean {
  if (p.active === false) return false;
  if (p.role === "rep") return true;
  return p.role === "manager" && statesOf(p.territory ?? null).length > 0;
}

export function buildTerritory(people: TeamMember[]): Territory {
  const stateRep = new Map<string, string>();
  const repIds = new Set<string>();
  const statesByRep = new Map<string, string[]>();
  const names = new Map<string, string>();
  for (const p of people) {
    if (p.full_name) names.set(p.id, p.full_name);
    if (!sellsTerritory(p)) continue;
    repIds.add(p.id);
    const mine: string[] = [];
    for (const s of statesOf(p.territory)) {
      // A shared state (two reps work it together): both see its records on My day and in their lists;
      // the first rep is the one named as "Assigned to".
      if (!stateRep.has(s)) stateRep.set(s, p.id);
      mine.push(s);
    }
    statesByRep.set(p.id, mine);
  }
  return { stateRep, repIds, covered: [...stateRep.keys()].sort(), statesByRep, names };
}

export interface AssignableRow {
  province?: string | null;
  owner_id?: string | null;
  audience?: string | null;
  /** the account's state, used when the person has none of their own */
  companyProvince?: string | null;
  /** extra details; custom.assigned_to is a rep picked by hand */
  custom?: { assigned_to?: string | null } | Record<string, unknown> | null;
}

/** The rep picked by hand for this record, if any. */
export function manualRep(row: { custom?: AssignableRow["custom"] }): string | null {
  const v = (row.custom as { assigned_to?: unknown } | null | undefined)?.assigned_to;
  return typeof v === "string" && UUID.test(v) ? v : null;
}

/** The rep a record is assigned to, or null for Unassigned. */
export function assignedTo(row: AssignableRow, t: Territory): string | null {
  if (row.audience === "consumer") return null;
  const manual = manualRep(row);
  if (manual && t.repIds.has(manual)) return manual;
  const state = (row.province || row.companyProvince || "").toUpperCase() || null;
  if (state && t.stateRep.has(state)) return t.stateRep.get(state)!;
  return row.owner_id && t.repIds.has(row.owner_id) ? row.owner_id : null;
}

const list = (xs: string[]) => `(${xs.join(",")})`;

/**
 * PostgREST `or` filter for "assigned to this rep" on a table with province + owner_id.
 * Only the record's own state is used here (lists can't look at the account's state).
 */
export function assignedOr(repId: string, t: Territory): string {
  if (!UUID.test(repId) || !t.repIds.has(repId)) return "id.is.null"; // matches nothing: admins/managers get nothing assigned
  const mine = t.statesByRep.get(repId) ?? [];
  const own = t.covered.length ? `and(owner_id.eq.${repId},or(province.is.null,province.not.in.${list(t.covered)}))` : `owner_id.eq.${repId}`;
  const byTerritory = mine.length ? `or(province.in.${list(mine)},${own})` : own.startsWith("and(") ? own : `and(${own})`;
  // Picked by hand for this rep, or not picked for any active rep and the territory says so.
  return `custom->>assigned_to.eq.${repId},and(${noManual(t)},${byTerritory})`;
}

/** No active rep picked by hand. */
function noManual(t: Territory): string {
  return t.repIds.size ? `or(custom->>assigned_to.is.null,custom->>assigned_to.not.in.${list([...t.repIds])})` : "custom->>assigned_to.is.null";
}

/** Filters for "Unassigned": no rep picked by hand, no covering state and not added by an active rep. */
export function applyUnassigned<Q extends { or: (f: string) => Q; not: (c: string, op: string, v: string) => Q }>(q: Q, t: Territory): Q {
  let out = q;
  const parts = [noManual(t)];
  if (t.covered.length) parts.push(`or(province.is.null,province.not.in.${list(t.covered)})`);
  out = out.or(`and(${parts.join(",")})`);
  if (t.repIds.size) out = out.not("owner_id", "in", list([...t.repIds]));
  return out;
}

/** The team's territories, read from everyone's profile. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function loadTerritory(supabase: { from: (t: string) => any }): Promise<Territory> {
  const { data } = await supabase.from("profiles").select("id, full_name, role, active, territory");
  return buildTerritory((data ?? []) as TeamMember[]);
}

/**
 * May this person change the record's details (and hand it to another rep)?
 * joe, 11 Dec 2026: every rep may edit ANY contact or company, whoever added it or works it.
 * Leadership (viewer): never. Archiving and "Added by" stay with who added it or a manager.
 * The database rule `rep_can_edit` (crm-import/16-reps-edit-any-contact.sql) says the same.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function canEditRecord(me: { id: string; role: string }, _row?: AssignableRow, _t?: Territory): boolean {
  return me.role === "admin" || me.role === "manager" || me.role === "rep";
}

/** Who handed this record over by name, and when (custom.assigned_by / assigned_at), for the "Assigned to" tooltip. */
export function passedBy(custom: unknown, t: Pick<Territory, "names">): { name: string; at: string } | null {
  const c = (custom ?? {}) as { assigned_to?: unknown; assigned_by?: unknown; assigned_at?: unknown };
  if (typeof c.assigned_to !== "string" || typeof c.assigned_by !== "string") return null;
  const name = t.names.get(c.assigned_by) ?? "";
  if (!name) return null;
  return { name, at: typeof c.assigned_at === "string" ? c.assigned_at : "" };
}
