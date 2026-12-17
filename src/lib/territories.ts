// Territories: the admin gives each US state (and Mexico, "MX") to one rep. The list is kept in the rep's profile (profiles.territory)
// as state codes, "CA,WA,OR". A rep's territory (zone) is exactly that list of states; two reps can share a state.
// An old value that is a region name ("West") still works and means all its states.
import { TERRITORY_AREAS as AREAS, REGIONS } from "./provinces";

const CODES = new Set(AREAS.map((p) => p.code));

/** The state codes behind a territory value (state list or region name). */
export function statesOf(territory: string | null | undefined): string[] {
  if (!territory) return [];
  const parts = territory.split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);
  if (parts.length && parts.every((p) => CODES.has(p))) return AREAS.map((p) => p.code).filter((c) => parts.includes(c));
  const region = REGIONS.find((r) => r.toLowerCase() === territory.trim().toLowerCase());
  return region ? AREAS.filter((p) => p.region === region).map((p) => p.code) : [];
}

export const encodeStates = (codes: string[]): string | null => {
  const list = AREAS.map((p) => p.code).filter((c) => codes.includes(c));
  return list.length ? list.join(",") : null;
};

/** state code -> rep id, from every rep's profile. If two profiles claim a state, the first one wins. */
export function stateOwners(people: { id: string; territory: string | null }[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const p of people) for (const s of statesOf(p.territory)) if (!m.has(s)) m.set(s, p.id);
  return m;
}

/**
 * New territory value for every rep after giving `state` to `repId` (or to nobody). Returns only the profiles that change.
 * With `share`, the state is added to `repId` and the reps who already cover it keep it (a shared state).
 */
export function moveState(people: { id: string; territory: string | null }[], state: string, repId: string | null, share = false): { id: string; territory: string | null }[] {
  const out: { id: string; territory: string | null }[] = [];
  for (const p of people) {
    const has = statesOf(p.territory);
    const want = p.id === repId ? Array.from(new Set([...has, state])) : share && repId ? has : has.filter((s) => s !== state);
    const next = encodeStates(want);
    if (next !== (p.territory ?? null) && (statesOf(p.territory).join() !== want.join() || p.id === repId)) out.push({ id: p.id, territory: next });
  }
  return out;
}

/** Short text for a rep's territory: "CA, WA, OR" or "12 states". */
export function territoryText(states: string[]): string {
  return states.length <= 6 ? states.join(", ") : `${states.length} states`;
}

/** Classic tile map layout of the US: [row, column] per state. */
export const TILES: Record<string, [number, number]> = {
  AK: [0, 0], ME: [0, 10], VT: [1, 9], NH: [1, 10],
  WA: [2, 0], ID: [2, 1], MT: [2, 2], ND: [2, 3], MN: [2, 4], IL: [2, 5], WI: [2, 6], MI: [2, 7], NY: [2, 8], RI: [2, 9], MA: [2, 10],
  OR: [3, 0], NV: [3, 1], WY: [3, 2], SD: [3, 3], IA: [3, 4], IN: [3, 5], OH: [3, 6], PA: [3, 7], NJ: [3, 8], CT: [3, 9],
  CA: [4, 0], UT: [4, 1], CO: [4, 2], NE: [4, 3], MO: [4, 4], KY: [4, 5], WV: [4, 6], VA: [4, 7], MD: [4, 8], DE: [4, 9],
  AZ: [5, 1], NM: [5, 2], KS: [5, 3], AR: [5, 4], TN: [5, 5], NC: [5, 6], SC: [5, 7], DC: [5, 8],
  OK: [6, 3], LA: [6, 4], MS: [6, 5], AL: [6, 6], GA: [6, 7],
  HI: [7, 0], TX: [7, 3], FL: [7, 8],
  MX: [8, 2],
};

/** Rep colors, in the order of the team list (reps sorted by name). Same on the Map and Territories pages. */
export const REP_COLORS = ["#2563eb", "#dc2626", "#16a34a", "#d97706", "#7c3aed", "#0891b2", "#be185d", "#4d7c0f", "#475569", "#b45309"];

export interface TeamRep { id: string; name: string; territory: string | null; pending?: boolean }

/**
 * The sales team as the territory pages show it: reps who joined, plus sales seats nobody has
 * claimed yet (id "seat:<key>"), sorted by name. Admins and managers hold no states.
 */
export function teamReps(
  profiles: { id: string; full_name: string | null; territory: string | null; role: string }[],
  seats: { key: string; display_name: string; territory: string | null; profile_id: string | null }[],
): TeamRep[] {
  return [
    ...profiles.filter((p) => p.role === "rep" || (p.role === "manager" && statesOf(p.territory).length > 0)).map((p) => ({ id: p.id, name: p.full_name ?? "", territory: p.territory ?? null, pending: false })),
    ...seats.filter((s) => !s.profile_id).map((s) => ({ id: `seat:${s.key}`, name: s.display_name, territory: s.territory ?? null, pending: true })),
  ].sort((a, b) => a.name.localeCompare(b.name));
}

export const repColor = (reps: { id: string }[], id: string) => REP_COLORS[Math.max(0, reps.findIndex((r) => r.id === id)) % REP_COLORS.length];

/** state code -> every rep who covers it. Two or more reps = a shared state (they work it together). */
export function repsByState(people: { id: string; territory: string | null }[]): Map<string, string[]> {
  const m = new Map<string, string[]>();
  for (const p of people) for (const s of statesOf(p.territory)) m.set(s, [...(m.get(s) ?? []), p.id]);
  return m;
}

/**
 * Proposed split of the states nobody covers yet (9-10 Dec 2026), by rep first name. Each rep's
 * zone is the states next to the ones they already work. Only applied when the admin presses the
 * button on the Territories page.
 */
export const SUGGESTED_SPLIT: Record<string, string[]> = {
  Maurizio: ["GA", "NC", "SC", "TN", "KY", "VA", "KS", "WV"],
  Joseph: ["IL", "MI", "OH", "MO", "SD", "IN", "NE", "ND"],
  David: ["MD", "DC", "DE"],
  Michele: ["AZ", "NV", "UT", "CO", "MT", "HI", "AK", "ID", "WY", "NM"],
};

/** The suggested split as [rep, states] for the reps on the team, only for states nobody covers. */
export function suggestedSplit(reps: TeamRep[]): { rep: TeamRep; states: string[] }[] {
  const taken = new Set(reps.flatMap((r) => statesOf(r.territory)));
  return Object.entries(SUGGESTED_SPLIT)
    .map(([first, states]) => ({ rep: reps.find((r) => r.name.split(" ")[0].toLowerCase() === first.toLowerCase()), states: states.filter((s) => !taken.has(s)) }))
    .filter((x): x is { rep: TeamRep; states: string[] } => !!x.rep && x.states.length > 0);
}
