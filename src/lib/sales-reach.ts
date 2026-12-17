// Where our products sell: the states each customer delivers to.
//
// A distributor like GFI can cover 40 states; a small importer only its own. The CRM keeps that
// list on the customer's account (companies.custom.states_served = ["NY","NJ",...], with
// states_served_at = date of the upload and states_served_source = file name). The admin or a
// manager refreshes it by uploading a sheet on the Map page whenever the coverage file changes.
// A customer with no list counts only in its own state (its address).
//
// Accepted sheet shapes (any column order, header names are forgiving):
//   1. One row per customer:  Customer | States           ("NY, NJ, CT" or "Nationwide")
//   2. One row per state:     Customer | State            (the same customer on many rows)
//   3. A grid:                Customer | AL | AK | AZ ... (an x, yes, 1 or a number = sells there)
// "Customer" may be the customer code or the name.
import { PROVINCES } from "./provinces";
import { foldText } from "./fuzzy";

const CODES = PROVINCES.map((p) => p.code);
const BY_NAME = new Map(PROVINCES.map((p) => [foldText(p.name), p.code]));
BY_NAME.set("washington dc", "DC");
BY_NAME.set("d c", "DC");

/** "NY, New Jersey; ct" -> ["CT","NJ","NY"]. "Nationwide", "All", "USA" -> every state. */
export function parseStates(text: unknown): string[] {
  const raw = String(text ?? "").trim();
  if (!raw) return [];
  if (/^(all( states)?|nationwide|national|usa?|united states|tutti|tutti gli stati)$/i.test(raw)) return [...CODES];
  const out = new Set<string>();
  for (const part of raw.split(/[,;/|\n]+|\s+-\s+/)) {
    const p = part.trim();
    if (!p) continue;
    const up = p.toUpperCase().replace(/\./g, "");
    if (CODES.includes(up)) { out.add(up); continue; }
    const byName = BY_NAME.get(foldText(p));
    if (byName) { out.add(byName); continue; }
    // "NY NJ CT" with spaces only
    const words = up.split(/\s+/);
    if (words.length > 1 && words.every((w) => CODES.includes(w))) words.forEach((w) => out.add(w));
  }
  return CODES.filter((c) => out.has(c));
}

const truthy = (v: unknown) => {
  const s = String(v ?? "").trim().toLowerCase();
  return !!s && !["0", "no", "n", "false", "-", "—"].includes(s);
};

export interface ReachCustomer { id: string; name: string; customer_code: string | null }
export interface ReachRow { companyId: string; name: string; states: string[] }
export interface ReachParse { rows: ReachRow[]; unmatched: string[]; error?: string }

/** Turn an uploaded sheet into customer -> states, matched to CRM accounts by code or name. */
export function parseReachSheet(headers: string[], rows: unknown[][], customers: ReachCustomer[]): ReachParse {
  const h = headers.map((x) => foldText(String(x ?? "")));
  const custCol = h.findIndex((x) => /^(customer|client|cliente|account|company|azienda|distributor|name|customer name|ragione sociale)$/.test(x) || /customer|cliente|account/.test(x));
  if (custCol < 0) return { rows: [], unmatched: [], error: "No customer column found. Name one column \"Customer\"." };
  const codeCol = h.findIndex((x, i) => i !== custCol && /\b(code|codice|cust ?no|customer number)\b/.test(x));
  const listCol = h.findIndex((x, i) => i !== custCol && /^(states?|stati?|states served|coverage|copertura|territory|where)/.test(x));
  const gridCols = headers.map((x, i) => ({ i, code: String(x ?? "").trim().toUpperCase() })).filter((c) => c.i !== custCol && CODES.includes(c.code));
  if (listCol < 0 && gridCols.length < 3) return { rows: [], unmatched: [], error: "No states found. Add a \"States\" column, or one column per state." };

  const byCode = new Map(customers.filter((c) => c.customer_code).map((c) => [String(c.customer_code).trim().toLowerCase(), c]));
  const byName = new Map(customers.map((c) => [foldText(c.name), c]));
  const find = (cell: unknown, code: unknown): ReachCustomer | undefined => {
    const k = String(code ?? "").trim().toLowerCase();
    if (k && byCode.has(k)) return byCode.get(k);
    const v = String(cell ?? "").trim();
    if (byCode.has(v.toLowerCase())) return byCode.get(v.toLowerCase());
    const f = foldText(v);
    if (byName.has(f)) return byName.get(f);
    // "GFI" vs "GFI Inc." / "Gourmet Foods International (GFI)": a name that starts with or contains the other.
    const hits = f.length >= 3 ? customers.filter((c) => { const n = foldText(c.name); return n.startsWith(`${f} `) || f.startsWith(`${n} `) || n.split(" ").includes(f); }) : [];
    return hits.length === 1 ? hits[0] : undefined;
  };

  const acc = new Map<string, ReachRow>();
  const unmatched = new Set<string>();
  for (const r of rows) {
    const label = String(r[custCol] ?? "").trim();
    if (!label) continue;
    const c = find(r[custCol], codeCol >= 0 ? r[codeCol] : null);
    if (!c) { unmatched.add(label); continue; }
    const states = listCol >= 0 ? parseStates(r[listCol]) : gridCols.filter((g) => truthy(r[g.i])).map((g) => g.code);
    const row = acc.get(c.id) ?? { companyId: c.id, name: c.name, states: [] };
    row.states = CODES.filter((s) => row.states.includes(s) || states.includes(s));
    acc.set(c.id, row);
  }
  return { rows: [...acc.values()].sort((a, b) => b.states.length - a.states.length || a.name.localeCompare(b.name)), unmatched: [...unmatched] };
}

export interface ReachAccount { id: string; name: string; province: string | null; account_type: string | null; states: unknown; customer_code?: string | null }

/** state -> customers selling there. Uses the uploaded list, else the customer's own state. */
export function reachByState(accounts: ReachAccount[]): { byState: Map<string, { id: string; name: string }[]>; listed: number; customers: number } {
  const byState = new Map<string, { id: string; name: string }[]>();
  let listed = 0, customers = 0;
  for (const a of accounts) {
    if (a.account_type !== "customer") continue;
    customers++;
    const list = Array.isArray(a.states) ? (a.states as unknown[]).map((s) => String(s).toUpperCase()).filter((s) => CODES.includes(s)) : [];
    if (list.length) listed++;
    const states = list.length ? list : a.province && CODES.includes(a.province.toUpperCase()) ? [a.province.toUpperCase()] : [];
    for (const s of states) byState.set(s, [...(byState.get(s) ?? []), { id: a.id, name: a.name }]);
  }
  return { byState, listed, customers };
}
