// Spots "next Tuesday", "in 2 weeks", "martedì prossimo", "fra 15 giorni" in a visit or meeting note and
// turns each into a follow-up day, so the rep can set the follow-up with one tap. Plain rules, no AI:
// nothing leaves the phone and it costs nothing. Only phrases that clearly point at the future count,
// so "we met on Tuesday" or "last week" never become a follow-up.
import { dtf } from "@/lib/intl-cache";
import { addDays } from "./dates";

export interface NoteFollowUp {
  /** The words as written in the note, e.g. "next Tuesday" */
  phrase: string;
  /** YYYY-MM-DD */
  date: string;
  /** HH:MM when the note says a time next to it ("next Tuesday at 10"), else null */
  time: string | null;
  /** The sentence it came from, tidied and kept short: becomes the task title */
  sentence: string;
}

const DAY_WORDS: [string, number][] = [
  ["sunday", 0], ["monday", 1], ["tuesday", 2], ["wednesday", 3], ["thursday", 4], ["friday", 5], ["saturday", 6],
  ["domenica", 0], ["lunedi", 1], ["martedi", 2], ["mercoledi", 3], ["giovedi", 4], ["venerdi", 5], ["sabato", 6],
];
const DAY_RE = DAY_WORDS.map(([w]) => w).join("|");
const MONTHS_EN = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const MONTHS_IT = ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"];
// Full names, plus 3-letter short forms ("dec", "gen") except "may"/"mar" alone, which are ordinary words.
const MONTH_RE = `(?:${[...MONTHS_EN, ...MONTHS_IT].join("|")}|jan|feb|apr|jun|jul|aug|sept?|oct|nov|dec|gen|mag|giu|lug|ago|set|ott|dic)\\.?`;
const NUM_WORDS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15,
  couple: 2, "a couple of": 2, "a couple": 2, "a few": 3,
  un: 1, uno: 1, una: 1, due: 2, tre: 3, quattro: 4, cinque: 5, sei: 6, sette: 7, otto: 8, nove: 9, dieci: 10, undici: 11, dodici: 12, quindici: 15,
  "un paio di": 2, "qualche": 3,
};
const NUM_RE = `(\\d{1,3}|a couple of|a couple|a few|un paio di|qualche|${Object.keys(NUM_WORDS).filter((k) => !k.includes(" ")).sort((x, y) => y.length - x.length).join("|")})`;
const UNIT_RE = "(days?|weeks?|months?|giorni|giorno|settimane|settimana|mesi|mese)";

const pad = (n: number) => String(n).padStart(2, "0");
const dow = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
/** Same characters count as the original, so positions match the note as written. */
const fold = (s: string) => s.toLowerCase().replace(/[àáâä]/g, "a").replace(/[èéêë]/g, "e").replace(/[ìíîï]/g, "i").replace(/[òóôö]/g, "o").replace(/[ùúûü]/g, "u").replace(/’/g, "'");

function addMonths(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  const t = new Date(Date.UTC(y, m - 1 + n, Math.min(d, last)));
  return t.toISOString().slice(0, 10);
}
/** Weekends move to the Monday after: nobody follows up with a customer on a Sunday. */
function workday(day: string): string {
  const w = dow(day);
  return w === 6 ? addDays(day, 2) : w === 0 ? addDays(day, 1) : day;
}
/** The next `weekday` after today (never today itself). */
function nextDow(today: string, weekday: number): string {
  let diff = (weekday - dow(today) + 7) % 7;
  if (diff === 0) diff = 7;
  return addDays(today, diff);
}
const mondayNextWeek = (today: string) => addDays(today, 7 - ((dow(today) + 6) % 7));
function lastWorkdayOfMonth(day: string): string {
  const [y, m] = day.split("-").map(Number);
  let d = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  while (dow(d) === 0 || dow(d) === 6) d = addDays(d, -1);
  return d;
}
function monthIndex(word: string): number {
  const w = word.replace(/\.$/, "");
  for (const list of [MONTHS_EN, MONTHS_IT]) {
    const i = list.findIndex((x) => x.startsWith(w));
    if (i >= 0) return i;
  }
  return -1;
}
/** A calendar date the note names. Past dates are history ("met on Dec 3"), unless they are months away: then it is next year. */
function calendarDay(today: string, month: number, day: number): string | null {
  if (month < 0 || month > 11 || day < 1 || day > 31) return null;
  const y = Number(today.slice(0, 4));
  let d = `${y}-${pad(month + 1)}-${pad(day)}`;
  if (new Date(`${d}T00:00:00Z`).getUTCMonth() !== month) return null;
  if (d <= today) {
    const back = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${d}T00:00:00Z`)) / 86400000;
    if (back < 120) return null;
    d = `${y + 1}-${pad(month + 1)}-${pad(day)}`;
  }
  return d;
}

type Rule = { re: RegExp; date: (m: RegExpExecArray, today: string) => string | null };

function rules(lang: "en" | "it"): Rule[] {
  const amount = (m: string, unit: string, today: string) => {
    const n = /^\d+$/.test(m) ? Number(m) : NUM_WORDS[m] ?? 0;
    if (!n || n > 365) return null;
    if (/^(month|mes)/.test(unit)) return workday(addMonths(today, n));
    return workday(addDays(today, n * (/^(week|settiman)/.test(unit) ? 7 : 1)));
  };
  return [
    { re: /\b(day after tomorrow|dopodomani)\b/g, date: (_, t) => addDays(t, 2) },
    { re: /\b(tomorrow|domani)\b/g, date: (_, t) => addDays(t, 1) },
    { re: new RegExp(`\\b(?:in|within|tra|fra|entro)\\s+${NUM_RE}\\s+${UNIT_RE}\\b`, "g"), date: (m, t) => amount(m[1], m[2], t) },
    { re: /\b(?:in|within)\s+(a|one)\s+(week|month)\b|\b(?:tra|fra|entro)\s+(una|un)\s+(settimana|mese)\b/g, date: (m, t) => amount("1", m[2] ?? m[4], t) },
    { re: /\b(?:tra|fra)\s+(quindici)\s+giorni\b/g, date: (_, t) => workday(addDays(t, 15)) },
    { re: /\bend of (?:the |this )?week\b|\bfine settimana\b|\bentro (?:la fine della |fine )settimana\b/g, date: (_, t) => (dow(t) >= 5 || dow(t) === 0 ? addDays(mondayNextWeek(t), 4) : addDays(t, 5 - dow(t))) },
    { re: /\bend of next week\b|\bfine (?:della )?(?:settimana prossima|prossima settimana)\b/g, date: (_, t) => addDays(mondayNextWeek(t), 4) },
    { re: /\b(?:early |beginning of |start of |inizio |all'inizio del |ai primi del )?(?:next month|(?:il |del )?(?:mese prossimo|prossimo mese))\b/g, date: (_, t) => { const [y, m] = t.split("-").map(Number); return workday(new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10)); } },
    { re: /\bend of (?:the |this )?month\b|\bfine (?:del )?mese\b/g, date: (_, t) => { const d = lastWorkdayOfMonth(t); return d > t ? d : lastWorkdayOfMonth(addMonths(t, 1)); } },
    // "next Tuesday", "this Friday", "on Monday", "by Thursday", "martedì prossimo", "il prossimo giovedì", "entro venerdì"
    { re: new RegExp(`\\b(?:next|this coming|this|coming|by|until|before|il prossimo|la prossima|prossimo|prossima|entro|per|questo|questa)\\s+(${DAY_RE})\\b|\\b(${DAY_RE})\\s+(?:prossimo|prossima|next week)\\b`, "g"),
      date: (m, t) => { const w = DAY_WORDS.find(([x]) => x === (m[1] ?? m[2]))![1]; const d = nextDow(t, w); return /next week/.test(m[0]) && d < mondayNextWeek(t) ? addDays(d, 7) : d; } },
    { re: /\b(?:next|the following) week\b|\b(?:la |nella )?(?:settimana prossima|prossima settimana)\b/g, date: (_, t) => mondayNextWeek(t) },
    // "Dec 22", "December 22nd", "on january 5"
    { re: new RegExp(`\\b(${MONTH_RE})\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`, "g"), date: (m, t) => calendarDay(t, monthIndex(m[1]), Number(m[2])) },
    // "22 December", "il 5 gennaio", "the 5th of January"
    { re: new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTH_RE})(?![a-z])`, "g"), date: (m, t) => calendarDay(t, monthIndex(m[2]), Number(m[1])) },
    // "1/5": month/day in English, day/month in Italian. Only after on/by/il/entro/per, so prices like "3/4 lb" don't count.
    { re: /\b(?:on|by|il|entro|per|for)\s+(\d{1,2})\/(\d{1,2})\b(?!\/)/g, date: (m, t) => (lang === "it" ? calendarDay(t, Number(m[2]) - 1, Number(m[1])) : calendarDay(t, Number(m[1]) - 1, Number(m[2]))) },
  ];
}

/** "at 10", "at 3:30pm", "alle 15", "ore 9.30" right after the date phrase. */
function timeAfter(rest: string): string | null {
  const m = rest.match(/^[\s,]*(?:at|alle|ore|alle ore|@)\s*(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?(?![\d/])/);
  if (!m) return null;
  let h = Number(m[1]);
  const mi = Number(m[2] ?? 0);
  if (h > 23 || mi > 59) return null;
  if (m[3]?.startsWith("p") && h < 12) h += 12;
  else if (m[3]?.startsWith("a") && h === 12) h = 0;
  else if (!m[3] && h >= 1 && h <= 6) h += 12; // "at 3" is 3 PM in a sales day
  return `${pad(h)}:${pad(mi)}`;
}

function sentenceAround(text: string, start: number, end: number): string {
  const before = text.slice(0, start);
  const from = Math.max(before.lastIndexOf(". "), before.lastIndexOf("\n"), before.lastIndexOf("! "), before.lastIndexOf("? "), before.lastIndexOf("; "));
  const tail = text.slice(end).search(/[.!?;\n](\s|$)/);
  const to = tail < 0 ? text.length : end + tail;
  let s = text.slice(from < 0 ? 0 : from + 1, to).replace(/\s+/g, " ").trim().replace(/^[-•*,\s]+/, "");
  if (s.length > 90) s = `${s.slice(0, 87).trimEnd()}…`;
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

/**
 * Every future day a note talks about, in the order they appear, one per day.
 * `today` is the rep's date (YYYY-MM-DD); `lang` only decides how "5/1" reads.
 */
export function findFollowUps(note: string, today: string, lang: "en" | "it" = "en"): NoteFollowUp[] {
  if (!note.trim()) return [];
  const text = fold(note);
  const hits: (NoteFollowUp & { at: number; end: number })[] = [];
  for (const r of rules(lang)) {
    r.re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = r.re.exec(text))) {
      const at = m.index, end = at + m[0].length;
      if (hits.some((h) => at < h.end && end > h.at)) continue; // a longer rule already took these words
      // "last Tuesday", "scorso martedì", "ago": that is history, not a follow-up.
      if (/\b(last|scorso|scorsa|ago|fa)\s*$/.test(text.slice(Math.max(0, at - 8), at)) || /^\s*(scorso|scorsa|ago|fa)\b/.test(text.slice(end, end + 8))) continue;
      // "he may 2 cases": lowercase "may" is the verb; only "May 2" is the month.
      if (/^may\b/.test(m[0]) && note[at] === "m") continue;
      const date = r.date(m, today);
      if (!date || date <= today) continue;
      hits.push({ phrase: note.slice(at, end).trim(), date, time: timeAfter(text.slice(end, end + 20)), sentence: sentenceAround(note, at, end), at, end });
    }
  }
  hits.sort((a, b) => a.at - b.at);
  const seen = new Set<string>();
  return hits.filter((h) => !seen.has(h.date) && seen.add(h.date)).map((h) => ({ phrase: h.phrase, date: h.date, time: h.time, sentence: h.sentence }));
}

/** Task title from the note: "Follow up: Call Marco next Tuesday about the 12 oz trays". */
export function followUpTitle(f: NoteFollowUp, lang: "en" | "it"): string {
  return `${lang === "it" ? "Volver a contactar" : "Follow up"}: ${f.sentence || f.phrase}`;
}

/** "Tue 22 Dec" / "mar 22 dic" for the chip. */
export function followUpLabel(day: string, lang: "en" | "it"): string {
  return dtf(lang === "it" ? "es-PE" : "en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${day}T12:00:00Z`));
}
