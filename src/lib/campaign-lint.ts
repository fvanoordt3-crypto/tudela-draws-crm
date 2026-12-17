// Quick check before sending, so the email does not look like spam. These are the things inbox providers react to.
import { brokenBraces, unknownFields } from "./merge";

export interface LintItem { level: "block" | "warn"; en: string; it: string }

const SPAM_WORDS = ["free money", "act now", "click here", "100% free", "guarantee", "winner", "urgent", "limited time", "no obligation", "buy now", "cash", "risk free", "earn $", "!!!", "$$$", "congratulations", "dear friend"];

export function lintCampaign(subject: string, body: string): LintItem[] {
  const out: LintItem[] = [];
  const add = (level: LintItem["level"], en: string, it: string) => out.push({ level, en, it });
  const s = subject.trim();
  if (!s) add("block", "The subject is empty.", "El asunto está vacío.");
  if (!body.trim()) add("block", "The message is empty.", "El mensaje está vacío.");
  const unk = unknownFields(`${subject}\n${body}`);
  if (unk.length) add("block", `Unknown merge field ${unk.join(", ")}. Use the buttons to insert fields.`, `Campo desconocido ${unk.join(", ")}. Usa los botones para insertar los campos.`);
  if (brokenBraces(`${subject}\n${body}`)) add("block", "There is a stray { or } in the text: a merge field is broken.", "Hay una { o } suelta: un campo está roto.");
  if (s.length > 70) add("warn", "The subject is long (over 70 characters): it gets cut on phones.", "El asunto es largo (más de 70 caracteres): en el celular se corta.");
  const letters = s.replace(/[^A-Za-z]/g, "");
  if (letters.length > 6 && letters === letters.toUpperCase()) add("warn", "The subject is ALL CAPS: spam filters dislike that.", "El asunto está todo en MAYÚSCULAS: a los filtros antispam no les gusta.");
  if ((s.match(/!/g) ?? []).length > 1 || (body.match(/!/g) ?? []).length > 3) add("warn", "Too many exclamation marks.", "Demasiados signos de exclamación.");
  const low = `${subject} ${body}`.toLowerCase();
  const hit = SPAM_WORDS.filter((w) => low.includes(w));
  if (hit.length) add("warn", `Spammy words: ${hit.slice(0, 4).join(", ")}. Say it in a plain, personal way instead.`, `Palabras de spam: ${hit.slice(0, 4).join(", ")}. Escribe de forma simple y personal.`);
  const links = body.match(/https?:\/\/\S+/g) ?? [];
  if (links.length > 3) add("warn", "More than 3 links: keep it to one or two.", "Más de 3 enlaces: deja uno o dos.");
  if (links.some((l) => /(bit\.ly|tinyurl|t\.co|goo\.gl|ow\.ly)/i.test(l))) add("warn", "Link shorteners (bit.ly and similar) are often blocked. Use the full address.", "Los acortadores de enlaces (bit.ly y similares) a menudo se bloquean. Usa la dirección completa.");
  if (body.trim().length > 0 && body.trim().length < 40) add("warn", "Very short message: add a sentence about why you are writing.", "Mensaje muy corto: agrega por qué escribes.");
  if (!/\{\s*(first|full)/i.test(`${subject} ${body}`)) add("warn", "No name in the email. Start with “Hi {first},” so each person feels it is for them.", "Sin nombre en el correo. Empieza con “Hola {first},” así cada uno lo siente para sí.");
  return out;
}
