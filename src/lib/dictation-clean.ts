// Tidies what the speech engine heard before it goes into a text box. Rule-based and free:
// spoken punctuation ("comma", "virgola", "new line", "a capo"), capitals at sentence starts,
// "i" -> "I", doubled words, spacing. No AI, so it cannot rewrite real grammar mistakes.

export type DictLang = "en" | "it" | "es";
/** How the box will use the text: free writing, a one-line field, an email address, a phone, a search. */
export type BoxKind = "text" | "line" | "email" | "tel" | "url" | "search" | "number";

type Rule = [RegExp, string];

// Order matters: longer phrases first. "\u0000" marks are turned into real punctuation later.
const SPOKEN: Record<DictLang, Rule[]> = {
  en: [
    [/\b(new paragraph)\b/gi, "\u0000P"],
    [/\b(new line|next line|newline)\b/gi, "\u0000N"],
    [/\b(question mark)\b/gi, "\u0000?"],
    [/\b(exclamation (mark|point))\b/gi, "\u0000!"],
    [/\b(full stop|dot dot dot)\b/gi, "\u0000."],
    [/\b(semicolon|semi colon)\b/gi, "\u0000;"],
    [/\b(comma)\b/gi, "\u0000,"],
    [/\b(colon)\b/gi, "\u0000:"],
    [/\b(open (bracket|parenthesis))\b/gi, "\u0000("],
    [/\b(close (bracket|parenthesis))\b/gi, "\u0000)"],
    [/\b(hyphen|dash)\b/gi, "\u0000-"],
    // "period" is also a normal word ("trial period"): only as the last word or before another mark.
    [/\bperiod\s*$/gi, "\u0000."],
    [/\bperiod(?=\s*\u0000)/gi, "\u0000."],
  ],
  it: [
    [/\b(nuovo paragrafo)\b/gi, "\u0000P"],
    [/\b(a capo|nuova riga)\b/gi, "\u0000N"],
    [/\b(punto interrogativo|punto di domanda)\b/gi, "\u0000?"],
    [/\b(punto esclamativo)\b/gi, "\u0000!"],
    [/\b(punto e virgola)\b/gi, "\u0000;"],
    [/\b(due punti)\b/gi, "\u0000:"],
    [/\b(virgola)\b/gi, "\u0000,"],
    [/\b(apri parentesi)\b/gi, "\u0000("],
    [/\b(chiudi parentesi)\b/gi, "\u0000)"],
    [/\b(trattino)\b/gi, "\u0000-"],
    // "punto" is also a normal word ("punto vendita"): only as the last word or before another mark.
    [/\bpunto\s*$/gi, "\u0000."],
    [/\bpunto(?=\s*\u0000)/gi, "\u0000."],
  ],
  es: [
    [/\b(nuevo p[aá]rrafo|punto y aparte)\b/gi, "\u0000P"],
    [/\b(nueva l[ií]nea)\b/gi, "\u0000N"],
    [/\b(signo de interrogaci[oó]n|signo de pregunta)\b/gi, "\u0000?"],
    [/\b(signo de exclamaci[oó]n)\b/gi, "\u0000!"],
    [/\b(punto y coma)\b/gi, "\u0000;"],
    [/\b(dos puntos)\b/gi, "\u0000:"],
    [/\b(coma)\b/gi, "\u0000,"],
    [/\b(abre par[eé]ntesis|abrir par[eé]ntesis)\b/gi, "\u0000("],
    [/\b(cierra par[eé]ntesis|cerrar par[eé]ntesis)\b/gi, "\u0000)"],
    [/\b(gui[oó]n)\b/gi, "\u0000-"],
    // "punto" is also a normal word ("punto de venta"): only as the last word or before another mark.
    [/\b(punto final)\b/gi, "\u0000."],
    [/\bpunto\s*$/gi, "\u0000."],
    [/\bpunto(?=\s*\u0000)/gi, "\u0000."],
  ],
};

const MARKS: Record<string, string> = { P: "\n\n", N: "\n" };

const cap = (s: string) => s.replace(/^(\s*)(\p{Ll})/u, (_, sp: string, c: string) => sp + c.toUpperCase());

/** Does a new piece of text start a sentence, given what is already in the box before the cursor? */
export function startsSentence(before: string): boolean {
  const t = before.replace(/[ \t]+$/, "");
  return t === "" || /[.!?\n]$/.test(t);
}

function emailish(raw: string, lang: DictLang): string {
  let s = ` ${raw.toLowerCase()} `;
  const at = lang === "it" ? /\s(at|chiocciola)\s/g : lang === "es" ? /\s(at|arroba)\s/g : /\s(at)\s/g;
  const dot = lang === "en" ? /\s(dot)\s/g : /\s(dot|punto)\s/g;
  s = s.replace(at, "@").replace(dot, ".").replace(/\s(underscore|trattino basso|guion bajo|guión bajo)\s/g, "_").replace(/\s(dash|hyphen|trattino|guion|guión)\s/g, "-");
  return s.replace(/\s+/g, "");
}

function phoneish(raw: string): string {
  const s = raw.replace(/\bplus\b|\bpiù\b|\bmás\b/gi, "+");
  const keep = s.replace(/[^\d+]/g, "");
  return keep.replace(/(?!^)\+/g, "");
}

/**
 * Turns raw speech into tidy text for a box.
 * `before` = text already in the box before the cursor (decides the capital letter and spacing).
 */
export function cleanDictation(raw: string, opts: { lang: DictLang; kind?: BoxKind; before?: string; final?: boolean } ): string {
  const { lang, kind = "text", before = "" } = opts;
  let s = (raw ?? "").replace(/\s+/g, " ").trim();
  if (!s) return "";
  if (kind === "email") return emailish(s, lang);
  if (kind === "tel") return phoneish(s);
  if (kind === "url") return emailish(s, lang).replace(/@/g, "");
  if (kind === "number") return s.replace(/[^\d.,-]/g, "");

  for (const [re, to] of SPOKEN[lang]) s = s.replace(re, to);
  // Real punctuation: no space before , . ; : ? ! ) and after (, one space after.
  s = s.replace(/\s*\u0000([PN])\s*/g, (_, m: string) => MARKS[m]);
  s = s.replace(/\s*\u0000([,.;:?!)])/g, "$1").replace(/\u0000\(\s*/g, " (").replace(/\s*\u0000-\s*/g, " - ");
  s = s.replace(/([,.;:?!])(?=[^\s\d,.;:?!)\n])/g, "$1 ");
  s = s.replace(/([,;:])\1+/g, "$1").replace(/\.{2,}(?!\.)/g, ".").replace(/ {2,}/g, " ").replace(/^ +| +$/gm, "");

  if (lang === "en") {
    s = s.replace(/\bi\b(?=$|[\s,.;:?!'’])/g, "I").replace(/\bi(['’])(m|ll|ve|d)\b/g, "I$1$2");
  }
  // Doubled words the engine sometimes hears ("the the", "che che"), but keep numbers.
  s = s.replace(/\b(\p{L}+)\s+\1\b/giu, "$1");

  if (kind === "search") return s.replace(/[.!?]+$/, "");

  // Capitals after sentence ends and line breaks inside the piece.
  s = s.replace(/([.!?]\s+|\n\s*)(\p{Ll})/gu, (_, a: string, c: string) => a + c.toUpperCase());
  if (startsSentence(before)) s = cap(s);

  // Spacing against what is already in the box.
  const needsSpace = before !== "" && !/[\s(]$/.test(before) && !/^[\n,.;:?!)]/.test(s);
  return (needsSpace ? " " : "") + s;
}

/** Which kind of box this is, from its HTML attributes. */
export function boxKindOf(el: { tagName: string; type?: string; inputMode?: string; name?: string; autocomplete?: string }): BoxKind {
  if (el.tagName === "TEXTAREA") return "text";
  const type = (el.type || "text").toLowerCase();
  const im = (el.inputMode || "").toLowerCase();
  const ac = `${el.autocomplete || ""} ${el.name || ""}`.toLowerCase();
  if (type === "email" || im === "email" || /\bemail\b/.test(ac)) return "email";
  if (type === "tel" || im === "tel" || /\btel\b|phone/.test(ac)) return "tel";
  if (type === "url" || im === "url") return "url";
  if (type === "search") return "search";
  if (type === "number" || im === "numeric" || im === "decimal") return "number";
  return "line";
}

/** Input types that get a mic (dates, passwords, checkboxes and the like do not). */
export const DICTATE_TYPES = new Set(["", "text", "search", "email", "tel", "url"]);
