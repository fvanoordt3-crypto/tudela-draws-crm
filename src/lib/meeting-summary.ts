// The short version of a recorded meeting: a few key sentences picked from the transcript, the next
// steps beside them, and the full transcript kept underneath behind a fold (joe, 15 Dec 2026: "logging
// the whole transcription is too much, I need the summary with next steps"). Free and on the device: no AI
// writes anything. It picks the sentences that carry the most of what the meeting was about (the words said
// most often, numbers, prices, orders, samples, dates) and keeps them in the order they were said.
import { addDays } from "./dates";
import { sentences } from "./meeting-steps";

/** Between the notes (summary, next steps, anything typed) and the full transcript in meeting_notes. */
export const TRANSCRIPT_MARK = "\n\n— Full transcript —\n";

const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[’`]/g, "'");

// Words that say nothing about the meeting (EN / IT / ES), plus spoken fillers.
const STOP = new Set(`a an the and or but if so of to in on at by for with from as is are was were be been being am do does did have has had
i you he she it we they me him her us them my your his its our their this that these those there here what which who whom when where why how
not no yes yeah ok okay um uh oh well just really very also too then than now still even like know think mean going go get got gonna wanna
can could would should will shall may might must let lets let's i'm you're we're they're it's that's don't didn't doesn't isn't aren't won't
i'll we'll you'll i've we've i'd we'd right sure thing things something anything yes good great thanks thank please sorry kind sort lot bit
il lo la i gli le un uno una di del della dei delle da dal dalla in nel nella con su per tra fra e o ma se che chi cui non si no sì si ci vi
mi ti lo ne è sono era siamo siete hanno ho hai ha abbiamo avete questo questa quello quella come quando dove perché anche poi già più molto
allora quindi cioè ecco bene va vabbè okay tipo proprio niente cosa cose fare fatto essere stato
el los las un una unos unas de del al en con por para y o pero si que quien no sí es son era fue muy más también pues bueno este esta eso`
  .split(/\s+/).filter(Boolean));

// What a sales meeting is about: these words lift a sentence.
const SALES = /\b(price|prices|pricing|cost|margin|discount|promo|promotion|order|orders|reorder|volume|case|cases|pallet|pallets|units|sku|skus|sample|samples|tasting|deliver|delivery|ship|shipping|freight|fob|distributor|distribution|broker|retail|store|stores|shelf|listing|launch|menu|budget|decision|approve|approved|contract|deal|proposal|quote|forecast|season|holiday|competitor|brand|private label|prezzo|prezzi|costo|margine|sconto|ordine|ordini|volume|cartoni|bancali|campioni|campione|degustazione|consegna|spedizione|distributore|negozi|scaffale|lancio|budget|decisione|contratto|proposta|preventivo|concorrente|marchio|precio|pedido|muestras|entrega|distribuidor)\b/;

const words = (s: string) => fold(s).replace(/[^a-z0-9$%' ]+/g, " ").split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w));

/** How many sentences make the summary: about one in ten, at least 3, at most 7. */
export function summarySize(n: number): number {
  return Math.max(Math.min(3, n), Math.min(7, Math.round(n / 10)));
}

/**
 * The key sentences of a transcript, in the order they were said. Plain counting, no AI:
 * a sentence scores by how often its words come up in the whole meeting, plus a lift for numbers
 * and sales words; near-repeats are skipped.
 */
export function summarize(transcript: string, max?: number): string[] {
  const all = sentences(transcript).filter((s) => s.split(/\s+/).length >= 5);
  if (!all.length) return [];
  const freq = new Map<string, number>();
  const bags = all.map((s) => { const w = words(s); w.forEach((x) => freq.set(x, (freq.get(x) ?? 0) + 1)); return w; });
  const top = Math.max(1, ...freq.values());
  const scored = all.map((s, i) => {
    const w = bags[i];
    const uniq = Array.from(new Set(w));
    let score = uniq.reduce((t, x) => t + (freq.get(x)! > 1 ? freq.get(x)! / top : 0), 0) / Math.sqrt(Math.max(4, uniq.length));
    const f = fold(s);
    if (SALES.test(f)) score += 0.35;
    if (/\d|\$|%/.test(s)) score += 0.2;
    if (w.length < 4) score -= 0.3;
    return { i, s, score, set: new Set(uniq) };
  });
  const n = max ?? summarySize(all.length);
  const picked: typeof scored = [];
  for (const c of [...scored].sort((a, b) => b.score - a.score)) {
    if (picked.length >= n) break;
    const dup = picked.some((p) => {
      const inter = [...c.set].filter((x) => p.set.has(x)).length;
      return inter / Math.max(1, Math.min(c.set.size, p.set.size)) > 0.6;
    });
    if (!dup) picked.push(c);
  }
  return picked.sort((a, b) => a.i - b.i).map((p) => (p.s.length > 220 ? `${p.s.slice(0, 217).trimEnd()}…` : p.s));
}

/** The notes block saved on the meeting: summary, then next steps with their days. */
export function notesBlock(summary: string, steps: { title: string; date: string }[], lang: "en" | "it"): string {
  const it = lang === "it";
  const day = (d: string) => new Intl.DateTimeFormat(it ? "es-PE" : "en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));
  const parts: string[] = [];
  const sum = summary.trim();
  if (sum) parts.push(`${it ? "Resumen" : "Summary"}\n${sum}`);
  if (steps.length) parts.push(`${it ? "Próximos pasos" : "Next steps"}\n${steps.map((s) => `• ${s.title} (${day(s.date)})`).join("\n")}`);
  return parts.join("\n\n");
}

/** Summary sentences as the bullet list the rep edits. */
export const bullets = (lines: string[]) => lines.map((l) => `• ${l}`).join("\n");

/** meeting_notes -> what the rep reads first, and the full transcript (folded away). */
export function splitNotes(text: string | null | undefined): { notes: string; transcript: string } {
  const t = text ?? "";
  const at = t.indexOf(TRANSCRIPT_MARK);
  if (at < 0) return { notes: t, transcript: "" };
  return { notes: t.slice(0, at), transcript: t.slice(at + TRANSCRIPT_MARK.length) };
}

export function joinNotes(notes: string, transcript: string): string {
  const n = notes.trim(), tr = transcript.trim();
  return tr ? `${n}${TRANSCRIPT_MARK}${tr}` : n;
}

/** A new recording added to a meeting that already has notes (and maybe an earlier transcript). */
export function appendRecording(before: string | null | undefined, block: string, transcript: string): string {
  const old = splitNotes(before);
  const notes = [old.notes.trim(), block.trim()].filter(Boolean).join("\n\n");
  const tr = [old.transcript.trim(), transcript.trim()].filter(Boolean).join("\n\n— — —\n\n");
  return joinNotes(notes, tr);
}

/** The quick picks beside each next step. Weekends move to Monday. */
export const STEP_CHIPS = [
  { key: "1d", en: "Tomorrow", it: "Mañana", days: 1 },
  { key: "1w", en: "1 week", it: "1 semana", days: 7 },
  { key: "2w", en: "2 weeks", it: "2 semanas", days: 14 },
  { key: "1m", en: "1 month", it: "1 mes", days: 0 },
] as const;

/** `days` 0 = the same day next month (15 Dec -> 15 Jan; 31 Jan -> 28 Feb). */
export function chipDate(today: string, days: number): string {
  let d = addDays(today, days);
  if (days === 0) {
    const [y, m, dd] = today.split("-").map(Number);
    const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    d = new Date(Date.UTC(y, m, Math.min(dd, last))).toISOString().slice(0, 10);
  }
  const w = new Date(`${d}T00:00:00Z`).getUTCDay();
  return w === 6 ? addDays(d, 2) : w === 0 ? addDays(d, 1) : d;
}
