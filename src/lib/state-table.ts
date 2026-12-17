/**
 * The "By state" table under the map: filters, sorting and totals, kept apart from the page so they can be tested.
 * Totals always follow the filters (they add up only the rows you see).
 */
export interface StateRow {
  st: string;
  name: string;
  region: string;
  /** ids of the reps whose territory includes this state */
  reps: string[];
  contacts: number;
  companies: number;
  client: number;
  lead: number;
  prospect: number;
  /** inside the rep zone being looked at (always true for the whole team) */
  inside: boolean;
}

export type StateSortKey = "name" | "contacts" | "companies" | "client" | "lead" | "prospect" | "clientPct";
export interface StateFilters {
  /** part of the state name or its 2-letter code */
  q: string;
  /** "" = every region */
  region: string;
  /** "" = anyone, a rep id, "none" = no rep yet, "shared" = two or more reps */
  cover: string;
  /** "" = any, or only states that have at least one of these */
  has: "" | "client" | "lead" | "prospect" | "noClient";
  /** "hide" = only states with contacts or companies, "show" = every state in view, "only" = only the empty ones */
  empty: "hide" | "show" | "only";
  sort: StateSortKey;
  dir: "asc" | "desc";
}

export const clientPct = (r: Pick<StateRow, "client" | "contacts">): number | null => (r.contacts ? Math.round((r.client / r.contacts) * 100) : null);

export function defaultStateFilters(team: boolean): StateFilters {
  // The whole team: 51 states, so hide the empty ones. One rep's zone: show all of their states, even empty.
  return { q: "", region: "", cover: "", has: "", empty: team ? "hide" : "show", sort: "contacts", dir: "desc" };
}

export function isDefaultStateFilters(f: StateFilters, team: boolean): boolean {
  const d = defaultStateFilters(team);
  return (Object.keys(d) as (keyof StateFilters)[]).every((k) => f[k] === d[k]);
}

export function filterStateRows(rows: StateRow[], f: StateFilters): StateRow[] {
  const q = f.q.trim().toLowerCase();
  const out = rows.filter((r) => {
    const empty = r.contacts + r.companies === 0;
    if (f.empty === "hide" && empty) return false;
    if (f.empty === "only" && !empty) return false;
    if (q && !r.name.toLowerCase().includes(q) && r.st.toLowerCase() !== q) return false;
    if (f.region && r.region !== f.region) return false;
    if (f.cover === "none" && r.reps.length) return false;
    if (f.cover === "shared" && r.reps.length < 2) return false;
    if (f.cover && f.cover !== "none" && f.cover !== "shared" && !r.reps.includes(f.cover)) return false;
    if (f.has === "noClient" && (r.client > 0 || r.contacts === 0)) return false;
    if (f.has && f.has !== "noClient" && !(r[f.has] > 0)) return false;
    return true;
  });
  const val = (r: StateRow): number | string => (f.sort === "name" ? r.name : f.sort === "clientPct" ? clientPct(r) ?? -1 : r[f.sort]);
  const sign = f.dir === "asc" ? 1 : -1;
  return out.sort((a, b) => {
    const x = val(a), y = val(b);
    const c = typeof x === "string" ? x.localeCompare(y as string) : (x as number) - (y as number);
    return c * sign || b.contacts - a.contacts || a.name.localeCompare(b.name);
  });
}

export function stateTotals(rows: StateRow[]) {
  const t = { states: rows.length, contacts: 0, companies: 0, client: 0, lead: 0, prospect: 0 };
  for (const r of rows) { t.contacts += r.contacts; t.companies += r.companies; t.client += r.client; t.lead += r.lead; t.prospect += r.prospect; }
  return { ...t, clientPct: clientPct(t) };
}

/** Click a column header: same column flips the order, a new column starts with the biggest first (A to Z for names). */
export function nextSort(f: StateFilters, key: StateSortKey): Pick<StateFilters, "sort" | "dir"> {
  if (f.sort === key) return { sort: key, dir: f.dir === "asc" ? "desc" : "asc" };
  return { sort: key, dir: key === "name" ? "asc" : "desc" };
}
