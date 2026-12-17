// Read a rep's weekly Excel "Sales Log" (the Friday file reps send Stefano)
// into activities. Reps who never log calls in the CRM can keep their habit:
// fill the sheet, upload it on Friday, and the team views stay complete.
// Pure functions here; the server action does the matching and saving.
import { clean, normalizeDate, companyKey } from "./normalize";
import { ACTIVITY_OUTCOMES, ACTIVITY_TYPES, fold, matchPicklist } from "./picklists";

export interface LogColumns { date: number; type: number; contact: number; company: number; outcome: number; notes: number; rep: number; state: number }

export interface SalesLogRow {
  line: number; // spreadsheet row number, for messages
  date: string; // YYYY-MM-DD
  type: string; // ACTIVITY_TYPES value
  outcome: string | null;
  contact: string | null;
  company: string | null;
  notes: string | null;
  rep: string | null;
}

export interface SkippedRow { line: number; reason: "no_date" | "no_who" }

// Header words reps use, English and Italian. First match wins, so the most specific come first.
const HEADERS: Record<keyof LogColumns, string[]> = {
  date: ["date", "data", "day", "giorno", "when", "quando"],
  type: ["type", "tipo", "activity", "attivita", "action", "azione", "kind"],
  contact: ["contact", "contatto", "person", "persona", "buyer", "name", "nome", "with", "referente"],
  company: ["company", "azienda", "customer", "cliente", "account", "store", "negozio", "distributor", "distributore", "client"],
  outcome: ["outcome", "esito", "result", "risultato", "status", "stato esito"],
  notes: ["notes", "note", "comments", "commenti", "details", "dettagli", "description", "descrizione", "summary", "remarks"],
  rep: ["rep", "ae", "account executive", "commerciale", "salesman", "sales rep", "venditore", "agent", "agente", "owner"],
  state: ["state", "stato usa", "stato", "provincia"],
};

/** Which column holds what. -1 = not in this file. */
export function detectLogColumns(headers: string[]): LogColumns {
  const folded = headers.map((h) => fold(h ?? ""));
  const used = new Set<number>();
  const out = {} as LogColumns;
  // Contact before company, so "Contact name" is not taken as a company "name".
  for (const key of ["date", "type", "outcome", "notes", "rep", "company", "contact", "state"] as (keyof LogColumns)[]) {
    let idx = -1;
    for (const word of HEADERS[key]) {
      idx = folded.findIndex((h, i) => !used.has(i) && (h === word || h.split(" ").includes(word) || (word.includes(" ") && h.includes(word))));
      if (idx >= 0) break;
    }
    if (idx >= 0) used.add(idx);
    out[key] = idx;
  }
  return out;
}

const cell = (row: unknown[], i: number): string | null => (i < 0 ? null : clean(row[i]) || null);

/** The activity type from the Type cell, or guessed from the notes; a call when nothing says otherwise. */
export function guessType(typeCell: string | null, notes: string | null): string {
  const t = matchPicklist(ACTIVITY_TYPES, typeCell);
  if (t && t !== "note") return t;
  const n = ` ${fold(notes ?? "")} `;
  if (/ ride ?along| ride with | with (the )?distributor /.test(n)) return "ride_along";
  if (/ visit(ed)? | store | in person | stopped by | visita /.test(n)) return "visit";
  if (/ (zoom|teams|meeting|riunione) /.test(n)) return "meeting";
  if (/ (email(ed)?|mail(ed)?) /.test(n)) return "email";
  if (/ (text(ed)?|whatsapp|sms) /.test(n)) return "message";
  if (/ samples? /.test(n)) return "sample";
  if (/ (show|fair|fiera|expo) /.test(n)) return "trade_show";
  return "call";
}

export function guessOutcome(outcomeCell: string | null, notes: string | null): string | null {
  const o = matchPicklist(ACTIVITY_OUTCOMES, outcomeCell);
  if (o) return o;
  const n = ` ${fold(`${outcomeCell ?? ""} ${notes ?? ""}`)} `;
  if (/ (po|order|ordine|ordered|purchase order) /.test(n)) return "order";
  if (/ (voicemail|voice mail|left (a )?message|left vm|vm|segreteria) /.test(n)) return "voicemail";
  if (/ (no answer|nessuna risposta|non risponde) /.test(n)) return "no_answer";
  if (/ (call back|callback|richiamare) /.test(n)) return "callback";
  if (/ (not interested|non interessato) /.test(n)) return "not_interested";
  return null;
}

/** Turn sheet rows into log rows. Blank lines are ignored; lines without a date or a who are reported. */
export function parseSalesLog(headers: string[], rows: unknown[][], firstLine = 2): { rows: SalesLogRow[]; skipped: SkippedRow[]; columns: LogColumns } {
  const columns = detectLogColumns(headers);
  const out: SalesLogRow[] = [];
  const skipped: SkippedRow[] = [];
  rows.forEach((r, i) => {
    const line = firstLine + i;
    if (!r.some((c) => clean(c))) return;
    const notes = cell(r, columns.notes);
    const contact = cell(r, columns.contact);
    const company = cell(r, columns.company);
    const date = columns.date >= 0 ? normalizeDate(r[columns.date]) : null;
    if (!date) return skipped.push({ line, reason: "no_date" });
    if (!contact && !company) return skipped.push({ line, reason: "no_who" });
    out.push({ line, date, type: guessType(cell(r, columns.type), notes), outcome: guessOutcome(cell(r, columns.outcome), notes), contact, company, notes, rep: cell(r, columns.rep) });
  });
  return { rows: out, skipped, columns };
}

/** Same rep, day, type and who = the same activity (so uploading a file twice adds nothing). */
export function logKey(ownerId: string, date: string, type: string, who: string | null): string {
  return [ownerId, date, type, companyKey((who ?? "").replace(/['’]/g, ""))].join("|");
}

/** Match a name typed in the Rep column ("Michele", "M. Bigiotti", "michele.bigiotti@…") to a team member. */
export function matchRep(raw: string | null, people: { id: string; full_name: string; email?: string | null }[]): string | null {
  const v = fold(raw ?? "");
  if (!v) return null;
  const exact = people.find((p) => fold(p.full_name) === v || fold(p.email ?? "") === v || (p.email && fold(p.email.split("@")[0].replace(/\./g, " ")) === v));
  if (exact) return exact.id;
  const words = v.split(" ").filter((w) => w.length > 1);
  const hits = people.filter((p) => { const n = fold(p.full_name).split(" "); return words.every((w) => n.includes(w)); });
  return hits.length === 1 ? hits[0].id : null;
}
