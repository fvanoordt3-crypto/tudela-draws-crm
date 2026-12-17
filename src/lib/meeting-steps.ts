// Next steps spoken in a recorded meeting or call ("I'll send you the price list Friday", "ti mando i
// campioni la settimana prossima") become follow-up tasks. Plain rules, no AI: it runs on the phone or
// laptop and costs nothing. A sentence counts when someone commits to something sales-related, or when
// it names a future day (the same day-reading as notes, src/lib/note-follow-ups.ts).
import { addDays } from "./dates";
import { findFollowUps } from "./note-follow-ups";

export interface MeetingStep {
  /** Task title, e.g. "Send the price list for the 12 oz trays" */
  title: string;
  /** YYYY-MM-DD */
  date: string;
  /** HH:MM when said ("Tuesday at 10"), else null */
  time: string | null;
  /** true when nobody named a day: the CRM picked 2 working days out, so the rep should check it */
  guessedDate: boolean;
}

const fold = (s: string) => s.toLowerCase().replace(/[àáâä]/g, "a").replace(/[èéêë]/g, "e").replace(/[ìíîï]/g, "i").replace(/[òóôö]/g, "o").replace(/[ùúûü]/g, "u").replace(/[’`]/g, "'");

// Someone takes something on.
const COMMIT = new RegExp([
  "\\b(i'll|i will|we'll|we will|i'm going to|we're going to|i am going to|we are going to|i'd like to|let's|let me|i can|we can|i need to|we need to|i have to|we have to|you'll|you will|can you|could you|would you|please|next step|next steps|action item|to do|follow up|follow-up|remind me|don't forget|make sure)\\b",
  "\\b(ti mando|vi mando|le mando|ti invio|vi invio|le invio|ti mandero|ti inviero|ti chiamo|vi chiamo|la chiamo|ti richiamo|vi richiamo|la richiamo|ci sentiamo|ci vediamo|ci aggiorniamo|dobbiamo|devo|bisogna|prossimo passo|prossimi passi|ricordami|fammi sapere|mi mandi|mandami|mi fai sapere|mi raccomando|mandero|inviero|preparo|preparero)\\b",
  // Spanish (Mauricio's and David's customers): "te mando", "le envío", "te llamo", "quedamos"...
  "\\b(te mando|le mando|les mando|te envio|le envio|les envio|te enviare|le enviare|te llamo|le llamo|lo llamo|la llamo|te vuelvo a llamar|nos vemos|quedamos|hablamos|tengo que|tenemos que|hay que|voy a|vamos a|me mandas|mandame|enviame|me avisas|avisame|proximo paso|proximos pasos|no te olvides|recuerdame|te preparo|le preparo)\\b",
].join("|"));
// ...and it is about selling: sending, calling, prices, samples, orders, meeting again.
const ACTION = /\b(send|sending|email|e-mail|mail|call|ring|phone|text|whatsapp|quote|quotation|price|prices|pricing|price list|sample|samples|order|orders|po\b|purchase order|proposal|catalog|catalogue|deck|presentation|meet|meeting|visit|schedule|book|check|confirm|follow|ship|shipping|deliver|delivery|introduce|connect|demo|tasting|spec|specs|invoice|contract|listing|reorder|get back|touch base|loop in|share)|\b(mand|invi|chiam|sent|preventiv|prezz|listin|campion|ordin|propost|catalog|incontr|riunion|visit|fiss|conferm|spedi|consegn|verific|controll|present|degust|contratt|fattur|aggiorn|envi|llam|precio|cotizaci|muestra|pedido|propuesta|catalogo|reuni|cita|entreg|factur|contrato)/;

/** Workdays only: a step due on Saturday lands on Monday. */
function workday(day: string): string {
  const w = new Date(`${day}T00:00:00Z`).getUTCDay();
  return w === 6 ? addDays(day, 2) : w === 0 ? addDays(day, 1) : day;
}
/** Two working days out: soon enough not to forget, enough time to do it. */
export function defaultStepDate(today: string): string {
  let d = today, n = 0;
  while (n < 2) { d = addDays(d, 1); const w = new Date(`${d}T00:00:00Z`).getUTCDay(); if (w !== 0 && w !== 6) n++; }
  return workday(d);
}

const WEEKDAYS: Record<string, number> = { sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6, domenica: 0, lunedi: 1, martedi: 2, mercoledi: 3, giovedi: 4, venerdi: 5, sabato: 6, domingo: 0, lunes: 1, martes: 2, miercoles: 3, jueves: 4, viernes: 5, sabado: 6 };
/** "I'll send it Friday": in a promise a bare weekday means the next one (notes need "next"/"by"). */
function bareWeekday(folded: string, today: string): string | null {
  const m = folded.match(/\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday|domenica|lunedi|martedi|mercoledi|giovedi|venerdi|sabato|domingo|lunes|martes|miercoles|jueves|viernes|sabado)\b/);
  if (!m) return null;
  let diff = (WEEKDAYS[m[1]] - new Date(`${today}T00:00:00Z`).getUTCDay() + 7) % 7;
  if (diff === 0) diff = 7;
  return workday(addDays(today, diff));
}

/** Sentences of a transcript. Live transcripts come in lines without full stops, so lines count too. */
export function sentences(text: string): string[] {
  // "[IT] " marks where a recording switched language: not part of what was said.
  return text.split(/\n+|(?<=[.!?;])\s+/).map((s) => s.replace(/^\[(EN|IT|ES)\] /, "").replace(/\s+/g, " ").trim()).filter((s) => s.length >= 6);
}

function tidy(s: string): string {
  let t = s.replace(/^[-•*,\s]+/, "").replace(/[\s,;]+$/, "");
  // Spoken fillers at the start ("ok so I'll...", "allora ti mando...") add nothing to a task title.
  for (let prev = ""; prev !== t;) { prev = t; t = t.replace(/^(and|so|ok|okay|well|um|uh|yeah|right|e|allora|quindi|va bene|bene|y|pues|bueno|entonces|vale)\b[,\s]+/i, ""); }
  if (t.length > 110) t = `${t.slice(0, 107).trimEnd()}…`;
  return t ? t[0].toUpperCase() + t.slice(1) : t;
}

/**
 * The next steps in a transcript, in the order they were said, at most `max`.
 * `today` is the rep's date (YYYY-MM-DD); `lang` decides how "5/1" reads.
 */
export function findMeetingSteps(transcript: string, today: string, lang: "en" | "it" = "en", max = 8): MeetingStep[] {
  const out: MeetingStep[] = [];
  const seen = new Set<string>();
  for (const s of sentences(transcript)) {
    const f = fold(s);
    const day = findFollowUps(s, today, lang)[0];
    const committed = COMMIT.test(f) && ACTION.test(f);
    if (!committed && !day) continue;
    // A date alone with no action ("the show is on March 3rd") is not a task.
    if (!committed && !ACTION.test(f)) continue;
    const title = tidy(s);
    const key = fold(title).replace(/[^a-z0-9]+/g, " ").trim();
    if (!title || seen.has(key)) continue;
    seen.add(key);
    const weekday = day ? null : bareWeekday(f, today);
    out.push({ title, date: day?.date ?? weekday ?? defaultStepDate(today), time: day?.time ?? null, guessedDate: !day && !weekday });
    if (out.length >= max) break;
  }
  return out;
}

/** "Recorded meeting · 24 min · 3 next steps" for the activity line in the feed. */
export function recordingHeadline(kind: "meeting" | "call" | "visit", minutes: number, steps: number, lang: "en" | "it"): string {
  const k = lang === "it" ? { meeting: "Reunión registrada", call: "Llamada registrada", visit: "Visita registrada" }[kind] : { meeting: "Recorded meeting", call: "Recorded call", visit: "Recorded visit" }[kind];
  const m = `${Math.max(1, Math.round(minutes))} min`;
  const n = steps ? (lang === "it" ? `${steps} ${steps === 1 ? "próximo paso" : "próximos pasos"}` : `${steps} next step${steps === 1 ? "" : "s"}`) : "";
  return [k, m, n].filter(Boolean).join(" · ");
}

/** What the rep reads out before recording. Several US states (FL, IL, CA, WA, PA...) need everyone's OK. */
export const CONSENT_LINE = {
  en: "Quick note before we start: I'd like to record this call so I don't miss anything in my notes. Is that OK with you?",
  it: "Antes de empezar: ¿puedo grabar esta llamada para no perder nada en mis apuntes? ¿Está bien para usted?",
};
