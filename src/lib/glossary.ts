// The words of our trade, so the assistant knows what "microfibra felpa" or "colección cápsula" means.
// Plain data and plain code: no outside service. Each entry has the names people use
// (aliases), how a phone's microphone tends to mishear them (heard), and a short
// definition in English and Italian. Reference: standard salumi and US food-distribution
// glossaries (Wikipedia "Salumi", Food Republic's charcuterie terms, foodservice
// distribution glossaries); our own FOB meanings come from joe.

export type TermKind = "product" | "process" | "label" | "trade" | "crm";

export interface Term {
  id: string;
  name: string; // how we say it
  kind: TermKind;
  aliases: string[]; // other real names and spellings (name itself is included automatically)
  heard: string[]; // mishearings of the microphone
  en: string;
  it: string;
}

const t = (id: string, name: string, kind: TermKind, aliases: string[], heard: string[], en: string, it: string): Term => ({ id, name, kind, aliases, heard, en, it });

export const GLOSSARY: Term[] = [
  // ---- Products ----
  t("felpa", "microfibra felpa", "product", ["toalla felpa", "felpa", "toalla de felpa"], ["micro fibra felpa", "felpa"],
    "Plush microfiber (felpa) is the towel fabric with a fluffy, terry-like surface: soft, very absorbent and dries fast. Tudela Draws felpa towels: S/ 69 each or 2 for S/ 129.",
    "La microfibra felpa es la tela de toalla con superficie afelpada: suave, muy absorbente y de secado rápido. Toallas felpa Tudela Draws: S/ 69 cada una o 2 x S/ 129."),
  t("delgada", "microfibra delgada", "product", ["toalla delgada", "microfibra lisa", "delgada"], ["micro fibra delgada"],
    "Thin microfiber (delgada) has a smooth, velvety surface: light, packs small and shows the print in sharp detail. Tudela Draws: S/ 79 each or 2 for S/ 149.",
    "La microfibra delgada tiene superficie lisa y aterciopelada: liviana, ocupa poco y muestra el diseño con mucho detalle. Tudela Draws: S/ 79 cada una o 2 x S/ 149."),
  t("poncho", "surf poncho", "product", ["poncho", "poncho de surf", "toalla poncho"], ["surf pancho", "poncho"],
    "A surf poncho is a hooded towel you wear to change clothes on the beach.",
    "El surf poncho es una toalla con capucha para cambiarse en la playa."),
  t("polo", "polo", "product", ["polos", "camiseta", "t-shirt", "tshirt", "remera"], [],
    "Polos are Tudela Draws printed t-shirts (sizes S to XL): S/ 69 to 79, or 1 x 69, 2 x 119, 3 x 169 on the summer offer.",
    "Los polos son los t-shirts estampados de Tudela Draws (tallas S a XL): S/ 69 a 79, u oferta de verano 1 x 69, 2 x 119, 3 x 169."),
  t("gorra", "gorra", "product", ["gorras", "cap", "caps", "jockey"], ["gora"],
    "Caps with embroidered or printed Tudela Draws art: S/ 49.",
    "Gorras con arte Tudela Draws bordado o estampado: S/ 49."),
  t("mousepad", "mouse pad XL", "product", ["mousepad", "mouse pad", "pad xl"], ["mouse pat", "mouse bad"],
    "XL mouse pads (70 x 30 cm) with Tudela Draws designs: S/ 75 each or 2 for S/ 135.",
    "Mouse pads XL (70 x 30 cm) con diseños Tudela Draws: S/ 75 cada uno o 2 x S/ 135."),
  // ---- Collaborations ----
  t("capsula", "colección cápsula", "trade", ["capsule collection", "capsula", "cápsula", "edición limitada", "limited edition"], [],
    "A capsule collection is a short, limited line of designs made for a brand or a season.",
    "Una colección cápsula es una línea corta y limitada de diseños hecha para una marca o una temporada."),
  t("licencia", "licenciamiento", "trade", ["licensing", "licencia", "licenciar"], [],
    "Licensing lets a brand use an existing Tudela Draws illustration on its products for a fee or royalty.",
    "El licenciamiento permite a una marca usar una ilustración existente de Tudela Draws en sus productos a cambio de un pago o regalía."),
  t("mural", "mural", "trade", ["murales", "intervención artística", "vinil"], [],
    "Murals and large vinyl pieces for stores, offices and events.",
    "Murales y piezas de vinil de gran formato para tiendas, oficinas y eventos."),
  // ---- CRM ----
  t("d2c", "D2C", "crm", ["b2c", "consumidor final", "direct to consumer", "venta directa"], [],
    "D2C (direct to consumer): selling straight to the end customer through Instagram, WhatsApp, the website or fairs.",
    "D2C (directo al consumidor): venta directa al cliente final por Instagram, WhatsApp, la web o ferias."),
  t("b2b", "B2B", "crm", ["empresa", "corporativo", "business to business"], [],
    "B2B: sales and collaborations with companies: surf brands, stores, corporate gifts, events.",
    "B2B: ventas y colaboraciones con empresas: marcas de surf, tiendas, regalos corporativos, eventos."),
  t("recompra", "recompra", "crm", ["reorder", "volver a comprar", "repeat purchase"], [],
    "A repeat purchase by a customer who already bought. My day reminds you when a customer is past their usual buying rhythm.",
    "Una nueva compra de un cliente que ya compró. Mi día te avisa cuando un cliente pasó su ritmo habitual de compra."),
  t("pipeline", "pipeline", "crm", ["embudo", "negocios abiertos"], [],
    "The pipeline is the list of open deals by stage: New lead, Samples, Proposal sent, then Won or Lost.",
    "El pipeline es la lista de negocios abiertos por etapa: Nuevo, Muestras, Propuesta enviada, luego Ganado o Perdido."),
];

// ---- Matching -----------------------------------------------------------

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/['’`]/g, "").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

/** Rough sound of a word: consonants only, with similar-sounding letters merged (gabagool ~ capicola). */
export function sound(word: string): string {
  const w = fold(word).replace(/ /g, "").replace(/ph/g, "f").replace(/ck/g, "k").replace(/sc(?=[ei])/g, "s").replace(/gn/g, "n").replace(/ch/g, "k").replace(/gh/g, "g");
  const map: Record<string, string> = { c: "k", q: "k", g: "k", b: "p", d: "t", v: "f", z: "s", x: "s", j: "k" };
  let out = "";
  for (const ch of w) {
    if ("aeiouyhw".includes(ch)) continue;
    const m = map[ch] ?? ch;
    if (out[out.length - 1] !== m) out += m;
  }
  return out;
}

const dist = (a: string, b: string, max: number): number => {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
};

interface Entry { term: Term; phrase: string; kind: "name" | "alias" | "heard" }
const ENTRIES: Entry[] = [];
const BY_PHRASE = new Map<string, Entry>();
for (const term of GLOSSARY) {
  const add = (p: string, kind: Entry["kind"]) => {
    const phrase = fold(p);
    if (!phrase) return;
    const e = { term, phrase, kind };
    ENTRIES.push(e);
    // The real names win over mishearings if two entries share a phrase.
    const old = BY_PHRASE.get(phrase);
    if (!old || (old.kind === "heard" && kind !== "heard")) BY_PHRASE.set(phrase, e);
  };
  add(term.name, "name");
  term.aliases.forEach((a) => add(a, "alias"));
  term.heard.forEach((h) => add(h, "heard"));
}
const MAX_WORDS = Math.max(...ENTRIES.map((e) => e.phrase.split(" ").length));
// Words long enough to be matched by sound alone (short ones like "cup" would clash with everyday words).
const SOUNDS = ENTRIES.filter((e) => e.kind !== "heard" && !e.phrase.includes(" ") && e.phrase.length >= 6 && sound(e.phrase).length >= 4).map((e) => ({ e, s: sound(e.phrase) }));
// Everyday words that must never be rewritten into a term.
const COMMON = new Set("coupon copper proper copy corner capital capacity capture carry carrying category kitchen cola local lunch land lot case cases price prices cost list lead leads mold mould fee fees order orders dollar".split(" "));

/** Find a term by exact name, alias or known mishearing, or (for longer words) by sound. */
function lookWord(phrase: string): Entry | null {
  const hit = BY_PHRASE.get(phrase);
  if (hit) return hit;
  if (phrase.includes(" ") || phrase.length < 6 || COMMON.has(phrase)) return null;
  const sd = sound(phrase);
  if (sd.length < 4) return null;
  let best: Entry | null = null, bd = 99;
  for (const { e, s } of SOUNDS) {
    if (s !== sd) continue;
    const d = dist(phrase, e.phrase, 4);
    if (d <= 4 && d < bd) { best = e; bd = d; }
  }
  return best;
}

export interface Found { term: Term; start: number; end: number; exact: boolean }

/** Every glossary term spoken in a sentence, longest phrase first, left to right. */
export function findTerms(text: string): Found[] {
  const ws = fold(text).split(" ").filter(Boolean);
  const found: Found[] = [];
  for (let i = 0; i < ws.length; ) {
    let hit: Found | null = null;
    for (let n = Math.min(MAX_WORDS, ws.length - i); n >= 1 && !hit; n--) {
      const e = lookWord(ws.slice(i, i + n).join(" "));
      if (e) hit = { term: e.term, start: i, end: i + n, exact: e.kind !== "heard" && e.phrase === ws.slice(i, i + n).join(" ") };
    }
    if (hit) { found.push(hit); i = hit.end; } else i++;
  }
  return found;
}

/** Put the standard name in place of a mishearing: "what is a cuppa" -> "what is a coppa". */
export function normalizeSpeech(text: string): string {
  const ws = fold(text).split(" ").filter(Boolean);
  const hits = findTerms(text);
  if (!hits.length) return text;
  const out: string[] = [];
  let i = 0;
  for (const h of hits) {
    out.push(...ws.slice(i, h.start));
    // Real names and spellings stay as said (the catalog may use "capocollo"); only mishearings are fixed.
    out.push(h.exact ? ws.slice(h.start, h.end).join(" ") : fold(h.term.name));
    i = h.end;
  }
  out.push(...ws.slice(i));
  return out.join(" ");
}

/** All the names one thing goes by, to search the catalog with every one of them. */
export function namesFor(term: Term): string[] {
  return Array.from(new Set([term.name, ...term.aliases].map(fold).filter((n) => n.length >= 3)));
}

/** The nearest few terms to something we don't know, for "did you mean". */
export function suggest(text: string, limit = 3): Term[] {
  const q = fold(text).replace(/ /g, "");
  if (q.length < 3) return [];
  const sq = sound(q);
  return ENTRIES.filter((e) => e.kind !== "heard")
    .map((e) => ({ e, d: Math.min(dist(q, e.phrase.replace(/ /g, ""), 4), sq && sound(e.phrase) === sq ? 2 : 9) }))
    .filter((x) => x.d <= 3)
    .sort((a, b) => a.d - b.d)
    .filter((x, i, arr) => arr.findIndex((y) => y.e.term.id === x.e.term.id) === i)
    .slice(0, limit)
    .map((x) => x.e.term);
}
