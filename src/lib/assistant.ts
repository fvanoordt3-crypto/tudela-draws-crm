import { parseWhen } from "./when";
import { guideRequest } from "@/lib/guide";

// The built-in assistant: understands short spoken or typed requests in English
// and Italian, entirely on our own server. No outside AI sees the data.

export type Intent =
  | "call" | "text" | "whatsapp" | "email" | "directions" | "contact"
  | "today" | "overdue" | "reorders" | "alerts" | "deals" | "quiet" | "samples" | "help"
  // Lookups across the whole CRM
  | "deal" | "company" | "price" | "catalog" | "files" | "team" | "lookup"
  // "Where is the map?", "how do I add a contact?", "take me to deals"
  | "guide"
  // "Schedule a call with Tom tomorrow at 3", "log my meeting with Tom"
  | "schedule" | "log"
  // Meeting prep, activity recaps, trade shows, deals that need a push or are about to close
  | "brief" | "activity" | "shows" | "stuck" | "closing";

/** The time span of an activity or closing question. */
export type SpanKey = "today" | "yesterday" | "week" | "last_week" | "month" | "last_month" | "year" | "next_month" | "quarter";

export interface Parsed {
  intent: Intent;
  name: string; // who or what to look up ("" when not needed)
  company: string; // "at Eataly" narrows the search
  /** "call him", "what's the price of it": refers to what we just talked about. */
  ref?: boolean;
  /** For the guide intent: explain ("ask"), open the page ("go") or give the tour. */
  guide?: "ask" | "go" | "tour";
  /** For schedule and log: what kind of touch, when, and how it went. */
  plan?: { kind: "call" | "meeting" | "visit" | "message" | "email"; date: string | null; time: string | null; outcome: string | null };
  /** For activity and closing questions: which period. */
  span?: SpanKey;
  /** Whole team rather than me (activity). */
  team?: boolean;
  /** For shows: the list (when/where), the people met there, or what they cost. */
  show?: "list" | "people" | "cost";
}

const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

// Order matters: the first rule that matches wins.
const ACTIONS: [Intent, RegExp][] = [
  ["whatsapp", /\b(whats ?app|wa)\b/],
  ["email", /\b(e-?mail|mail|scrivi una mail|manda una mail)\b/],
  ["text", /\b(text|sms|message|messaggio|scrivi|imessage)\b/],
  ["call", /\b(call|ring|dial|chiama|telefona)\b/],
  ["directions", /\b(directions?|navigate|drive to|take me to|route to|how do i get to|portami|indicazioni|naviga)\b/],
];

const LISTS: [Intent, RegExp][] = [
  ["help", /^(help|aiuto|what can you do|cosa puoi fare|cosa sai fare)\b/],
  ["overdue", /\b(overdue|late|behind|missed|scadut\w*|in ritardo)\b/],
  ["reorders", /\b(reorders?|restock|riordin\w*)\b/],
  ["samples", /\b(samples?|campion\w*)\b/],
  ["quiet", /\b(quiet|gone silent|haven'?t (called|talked)|silenzios\w*)\b/],
  ["alerts", /\b(alerts?|attention|urgent|avvisi|urgent\w*)\b/],
  ["today", /\b(today|my day|agenda|schedule|plan|what'?s next|what do i have|oggi|programma)\b/],
];

// What the question is about. Each topic word is removed from the name to look up.
const T_FILES = /\b(price ?list|pricelist|spec ?sheets?|brochures?|presentations?|decks?|pdfs?|files?|documents?|listino|scheda tecnica|schede tecniche|documenti)\b/;
const T_PRICE = /\b(prices?|pricing|costs?|how much|wholesale|retail|msrp|srp|per case|per pound|prezz\w*|cost[oa]|quanto costa|quanto viene|fob|f o b|delivered|consegnat[oai]|promo|promos|promo price|net net)\b/;
// Price words that also say which price ("distributor", "retail"): removed from the product name.
const T_TIER = /\b(distributors?|distribution|distributore|distributori|wholesale|retail|dettaglio|store|delivered|consegnat[oai]|fob|f o b|promo|promos|net net|case|cartone|pound|lb)\b/;
// "What does FOB mean?": a definition, not a price.
const DEFINE = /\b(mean|means|meaning|stand for|stands for|definition|significa|vuol dire|differenza|difference)\b/;
const T_CATALOG = /\b(catalog(ue)?|products?|range|line ?up|skus?|items?|what do we (sell|have)|(do|does) we (sell|have|carry|stock)|portfolio|catalogo|prodott\w*|gamma|articol\w*)\b/;
const T_DEAL = /\b(deals?|opportunit\w*|pipeline|forecast|trattativ\w*)\b/;
const T_COMPANY = /\b(company|companies|account|accounts|client|customer|store|azienda|aziende|cliente|clienti|negozio)\b/;
const T_TEAM = /\b(team|everyone|everybody|all reps|whole team|squadra|tutti|del team)\b/;
// Deal stages said out loud ("what's in sampling?", "deals in negotiation").
const STAGES: [string, RegExp][] = [
  // "qualified" and "negotiation" were stages until 16 Dec: they now mean New lead / Proposal sent.
  ["new", /\b(new leads?|nuov[io] lead|nuov[ie]|qualified|qualificat\w*)\b/],
  ["sampling", /\b(sampling|campionatura)\b/],
  ["proposal", /\b(proposals?( sent)?|offert\w*|negotiat\w*|negoziazion\w*)\b/],
  ["won", /\b(won|wins|vint\w*)\b/],
  ["lost", /\b(lost|pers[ie])\b/],
];
const THE_DEAL = /\b(the|this|that|his|her|their|questa|quella|la) (deal|opportunity|trattativa)\b/;
const PRONOUN = /^(him|her|them|it|this|that|this one|that one|lui|lei|loro|questo|questa|quello|quella|esso)$/;

// Words that carry no name: greetings, politeness, verbs, pronouns, question words.
const FILLER = new Set(`hey hi hello ok okay maestri tudela assistant please can could would you u i i'd id me my mine our we us
carry stock sell sells need want wanna like to with for the a an of on about and info information details detail tell show give get find look up search
contact connect reach touch in put who is whos who's what whats what's where wheres where's number phone mobile cell email
call ring dial text sms message whatsapp wa mail send write directions direction navigate drive take route how do does go get
now right quickly quick again just let lets let's pull open bring access status update latest current is are was were be
much many which there that's thats its it's has have had any some talk speak doing going know say read ask everything anything
overview summary situation rundown recap latest happening up whats up brief me about current
ciao ehi per favore perfavore puoi potresti mi mettimi metti in contatto con il lo la le gli i un una di del della dello dei degli delle su chi e è
dove trova trovami cerca cercami dammi mostrami dimmi parlami raccontami aggiornami situazione informazioni info numero telefono chiama telefona scrivi manda messaggio
portami indicazioni naviga verso da a al alla allo ai sul sulla qual quale quali com come sta va va' sono era`.split(/\s+/));

// Extra words that often come with a list question ("any reorders due this week?").
const LIST_NOISE = new Set(`any due follow up follow-up followup followups follow-ups there are have has got how many much going this week
need needs push pushing open my all list ho cosa ci sono quali quanti questa settimana miei mie tutti tutte
case cases pound pounds lb lbs unit units each oz ounce`.split(/\s+/));

const TOPIC_WORDS = [T_FILES, T_PRICE, T_TIER, T_CATALOG, T_DEAL, T_COMPANY, T_TEAM];

// ---- Meeting prep, activity, shows, stuck and closing deals ----
const T_BRIEF = /\b(prep|prepare|prepped|brief|briefing|get me ready|ready for|before my (meeting|call|visit)|preparami|prepara\w*)\b/;
const T_ACTIVITY = /\b(activit(y|ies)|attivit\w*|how many (calls|visits|meetings|emails|messages|texts|touches)|quant[ei] (chiamate|visite|riunioni|email|messaggi)|what did (\w+ ){1,3}do|what has (\w+ ){1,3}done|cosa ha fatto|cosa hanno fatto|sales log|weekly log|calls? (this|last) (week|month)|who called|who logged)\b/;
const T_SHOW = /\b(trade ?shows?|shows|show|fairs?|fiera|fiere|expo|fancy food|kehe show|iddba)\b/;
const T_STUCK = /\b(stuck|stale|stalled|need(s)? a push|no next step|without (a )?next step|ferm[ei]|bloccat\w*|at risk|a rischio|slipping)\b/;
const T_CLOSING = /\b(closing|close (this|next)|expected to close|about to close|in chiusura|chiudono|chiude|chiusura prevista)\b/;
const SPANS: [SpanKey, RegExp][] = [
  ["last_week", /\b(last week|past week|previous week|settimana scorsa|scorsa settimana)\b/],
  ["last_month", /\b(last month|past month|previous month|mese scorso|scorso mese)\b/],
  ["next_month", /\b(next month|prossimo mese|mese prossimo)\b/],
  ["yesterday", /\b(yesterday|ieri)\b/],
  ["today", /\b(today|oggi)\b/],
  ["quarter", /\b(this quarter|quarter|trimestre)\b/],
  ["year", /\b(this year|year to date|ytd|quest'?anno|anno)\b/],
  ["month", /\b(this month|month|questo mese|mese)\b/],
  ["week", /\b(this week|week|questa settimana|settimana)\b/],
];
const spanOf = (raw: string, def: SpanKey): SpanKey => SPANS.find(([, re]) => re.test(raw))?.[0] ?? def;
const SPAN_WORDS = /\b(this|last|past|previous|next|week|month|year|quarter|today|yesterday|ytd|to date|so far|questa|questo|quest'?anno|scors[ao]|prossimo|settimana|mese|anno|trimestre|oggi|ieri)\b/g;
const EXTRA_NOISE = new Set(`at from did does done do has have had make made log logged many much how what which who when where whens wheres
calls call visits visit meetings meeting emails email messages texts touches activity activities attivita report sales weekly
prep prepare prepped brief briefing ready before get for on with me cosa ha hanno fatto quante quanti chiamate visite riunioni preparami prepara
shows show trade tradeshow fair fairs fiera fiere expo upcoming coming next met meet meeting people leads contacts spend spent budget costs cost chi incontrato incontrati
stuck stale stalled push risk slipping closing close expected about ferme fermi bloccate rischio chiusura chiudono deals deal`.split(/\s+/));
const clean = (s: string) => s.replace(SPAN_WORDS, " ").split(" ").filter((w) => w && !FILLER.has(w) && !LIST_NOISE.has(w) && !EXTRA_NOISE.has(w)).join(" ").trim();


// ---- Scheduling and logging by voice ----
const SCHED_VERB = /\b(schedule|book|set up|setup|set|plan|arrange|fix|add|put|create|make|remind me|reminder|fissa|programma|prenota|ricordami|promemoria|metti in agenda|aggiungi)\b/;
const LOG_VERB = /\b(log|logged|record|register|registra|segna|annota|(i|we) (just )?(called|met|talked|spoke|texted|emailed|visited|saw|messaged)|had a (call|meeting|visit|chat)|ho (chiamato|incontrato|parlato|sentito|visitato)|abbiamo (parlato|chiamato|incontrato))\b/;
const KIND_WORDS: [NonNullable<Parsed["plan"]>["kind"], RegExp][] = [
  ["email", /\b(e-?mail|emailed|mail)\b/],
  ["message", /\b(texts?|texted|sms|whats ?app|messages?|messaged|messaggio)\b/],
  ["visit", /\b(visit|visited|visita|stop by|drop by|store visit)\b/],
  ["call", /\b(calls?|called|phone|ring|chiamata|chiamato|chiamare|telefonata|telefonato)\b/],
  ["meeting", /\b(meeting|met|meet|riunione|incontro|incontrato|lunch|coffee|demo|tasting|appointment|appuntamento|chat)\b/],
];
const OUTCOMES: [string, RegExp][] = [
  ["no_answer", /\b(no answer|voicemail|did ?n'?t (pick|answer)|no response|left a (message|voicemail)|non risponde|segreteria)\b/],
  ["not_interested", /\b(not interested|declined|passed|non interessat\w*)\b/],
  ["order", /\b(order(ed)?|placed an order|ordine|ordinato)\b/],
  ["meeting_set", /\b(meeting set|booked a meeting|appuntamento fissato)\b/],
  ["callback", /\b(call (him|her|them) back|callback|call back|richiamare|da richiamare)\b/],
  ["reached", /\b(reached|talked|spoke|got through|answered|connected|parlato|sentito)\b/],
];
const PLAN_WORDS = new Set(`schedule book set up setup plan arrange fix add put create make remind reminder log logged record register
call calls called phone meeting meet met visit visited text texted email emailed mail message messaged lunch coffee demo tasting appointment
follow followup follow-up chat saw spoke talked just new a an the my to for on at with in about he she they his her their it him them was were is wants want wanted says said ordered ordering and but
fissa programma prenota ricordami promemoria metti agenda aggiungi registra segna annota chiamata riunione incontro visita appuntamento un una con per il la lo`.split(/\s+/));

/** "schedule a call with Tom at Eataly tomorrow at 3pm" or "log my meeting with Tom, he ordered". */
function parsePlan(input: string): Parsed | null {
  const raw = fold(input).replace(/[?!,;"]/g, " ").replace(/'s\b/g, "").replace(/\s+/g, " ").trim();
  // "How many calls did I log this week?" is a question about activity, not a new log.
  if (/\b(how many|how much|quant[ei]|what did|cosa ha|activit(y|ies)|who (called|logged)|prep\w*|brief\w*)\b/.test(raw)) return null;
  const sched = SCHED_VERB.test(raw);
  const log = LOG_VERB.test(raw) && !/\b(call log|catalog)\b/.test(raw);
  if (!sched && !log) return null;
  const kindHit = KIND_WORDS.find(([, re]) => re.test(raw));
  if (!kindHit && !/\bremind(er)?\b|ricordami|promemoria|follow ?-?up/.test(raw)) return null;
  const when = parseWhen(raw);
  // A scheduling sentence needs a person; "add a contact" or "set the price" is something else.
  if (sched && !log && !when.date && !when.time && !/\bremind/.test(raw)) return null;
  const kind = kindHit?.[0] ?? "call";
  let text = ` ${when.rest} `;
  const outcome = log ? OUTCOMES.find(([, re]) => re.test(raw))?.[0] ?? null : null;
  for (const [, re] of OUTCOMES) text = text.replace(new RegExp(re.source, "g"), " ");
  let company = "";
  const at = text.trim().match(/^(.*\S)\s+(?:at|from|presso|di)\s+(.+)$/);
  if (at && at[1].split(" ").some((w) => !PLAN_WORDS.has(w))) { text = at[1]; company = at[2].split(" ").filter((w) => !PLAN_WORDS.has(w) && !FILLER.has(w)).join(" "); }
  const name = text.split(" ").filter((w) => w && !PLAN_WORDS.has(w) && !FILLER.has(w) && !LIST_NOISE.has(w)).join(" ").trim();
  const ref = !name && !company;
  return { intent: log ? "log" : "schedule", name: PRONOUN.test(name) ? "" : name, company, ...(ref || PRONOUN.test(name) ? { ref: true } : {}), plan: { kind, date: when.date, time: when.time, outcome } };
}

/** Meeting prep, activity, shows, stuck and closing deals: questions with their own shape. */
function specialQuestion(raw0: string): Parsed | null {
  // "show me ..." / "tell me ..." are verbs, not trade shows.
  const raw = raw0.replace(/^(show|tell|give)\b/, " ").replace(/\b(show|give|tell) (me|us)\b/g, " ").replace(/\s+/g, " ").trim();
  const team = T_TEAM.test(raw) || /\b(reps|the reps|venditori|each rep|per rep|by rep|aes|the aes|each ae|account executives|the account executives|each account executive|by account executive)\b/.test(raw);
  if (T_BRIEF.test(raw)) {
    const m = raw.match(/^(.*\S)\s+(?:at|from|presso)\s+(.+)$/);
    const name = clean(m ? m[1] : raw), company = m ? clean(m[2]) : "";
    return { intent: "brief", name, company, ...(!name && !company ? { ref: true } : {}) };
  }
  if (T_ACTIVITY.test(raw)) {
    const name = clean(raw.replace(T_TEAM, " ").replace(/\b(account executives|account executive|aes|each ae|reps|venditori|each rep|per rep|by rep|i|my|mine|me|io)\b/g, " "));
    return { intent: "activity", name, company: "", span: spanOf(raw, "week"), ...(team ? { team: true } : {}) };
  }
  if (T_SHOW.test(raw)) {
    const show = /\b(who|met|meet|leads?|contacts|people|cards|chi|incontrat\w*)\b/.test(raw) ? "people" : /\b(spend|spent|budget|costs?|how much|cost[oa]|spes[ao]|spese)\b/.test(raw) ? "cost" : "list";
    const name = clean(raw.replace(T_SHOW, (m) => (m === "fancy food" ? m : " ")));
    return { intent: "shows", name, company: "", show };
  }
  if (T_STUCK.test(raw) && (T_DEAL.test(raw) || /\b(what|which|whats|quali|cosa|any)\b/.test(raw))) return { intent: "stuck", name: "", company: "", ...(team ? { team: true } : {}) };
  if (T_CLOSING.test(raw) && (T_DEAL.test(raw) || /\b(what|which|whats|quali|cosa)\b/.test(raw))) return { intent: "closing", name: "", company: "", span: spanOf(raw, "month"), ...(team ? { team: true } : {}) };
  return null;
}

/** Turn "hey, please contact me with Liliana at Eataly" into { intent, name, company }. */
export function parseCommand(input: string): Parsed {
  // Where things are, and how to do them: answered from the built-in guide.
  const g = guideRequest(input);
  if (g) return { intent: "guide", name: g.topic?.id ?? "", company: "", guide: g.mode };
  const plan = parsePlan(input);
  if (plan) return plan;
  const raw = fold(input).replace(/[?!.,;:"]/g, " ").replace(/'s\b/g, "").replace(/\s+/g, " ").trim();
  const action = ACTIONS.find(([, re]) => re.test(raw))?.[0];
  const special = specialQuestion(raw);
  if (special && (!action || special.intent === "brief" || special.intent === "activity")) return special;

  // Split off "at <company>" / "from <company>" / "da <company>" (only when something comes before it).
  let text = raw;
  let company = "";
  const at = raw.match(/^(.*\S)\s+(?:at|from|presso)\s+(.+)$/);
  if (at && !/\b(look|price|cost)$/.test(at[1])) { text = at[1]; company = at[2].replace(/^(the|il|la)\s+/, "").trim(); }
  // "the FOB of mortadella for Aldi", "prezzo della mortadella per Aldi": that customer's price list.
  if (!company && T_PRICE.test(raw)) {
    const forCo = text.match(/^(.*\S)\s+(?:for|per)\s+(?!(?:a |the |un |il )?(?:case|cases|cartone|pound|lb|unit|each|distribut\w*|retail\w*|stores?|wholesale\w*|dettaglio)\b)(.+)$/);
    const leftHasProduct = forCo && forCo[1].replace(new RegExp(T_PRICE.source, "g"), " ").replace(new RegExp(T_TIER.source, "g"), " ").split(" ").some((w) => w && !FILLER.has(w) && !LIST_NOISE.has(w));
    if (forCo && leftHasProduct) { text = forCo[1]; company = forCo[2].replace(/^(the|il|la)\s+/, "").trim(); }
  }

  // The name: what's left once filler and topic words are gone.
  let stripped = ` ${text} `;
  for (const re of TOPIC_WORDS) stripped = stripped.replace(new RegExp(re.source, "g"), " ");
  const words = stripped.split(" ").filter((w) => w && !FILLER.has(w));
  let name = words.join(" ").trim();
  const ref = PRONOUN.test(name) || (!name && !company && /\b(him|her|them|it|lui|lei)\b/.test(raw));
  if (ref) name = "";

  if (action) {
    // "call" with a topic word is still a call; drop list noise
    return { intent: action, name: name.split(" ").filter((w) => !LIST_NOISE.has(w)).join(" "), company, ref: ref || undefined };
  }

  const leftover = name.split(" ").filter((w) => w && !LIST_NOISE.has(w) && !LISTS.some(([, re]) => re.test(w)));
  const subject = leftover.join(" ");
  const out = (intent: Intent, n = subject): Parsed => ({ intent, name: n, company, ...(ref ? { ref: true } : {}) });

  if (T_FILES.test(raw)) return out("files");
  if (DEFINE.test(raw) && !company) return { intent: "lookup", name: subject.replace(new RegExp(DEFINE.source, "g"), " ").replace(/\s+/g, " ").trim(), company: "" };
  if (T_PRICE.test(raw)) return out(subject || company || ref ? "price" : "catalog");
  if (T_CATALOG.test(raw)) return out(subject || ref ? "price" : "catalog");
  const stage = STAGES.find(([, re]) => re.test(raw));
  if (stage) {
    let rest = subject;
    for (const [, re] of STAGES) rest = rest.replace(new RegExp(re.source, "g"), " ");
    rest = rest.replace(/\b(in|at|stage|fase)\b/g, " ").replace(/\s+/g, " ").trim();
    if (!rest && !company && (T_DEAL.test(raw) || /\b(in|what|whats|which|quali|cosa)\b/.test(raw))) return { intent: "deals", name: stage[0], company: "" };
  }
  if (T_DEAL.test(raw)) {
    if (subject || company || ref) return out("deal");
    if (THE_DEAL.test(raw)) return { intent: "deal", name: "", company: "", ref: true };
    return out(T_TEAM.test(raw) ? "team" : "deals", "");
  }
  if (T_TEAM.test(raw) && !subject && !company) return { intent: "team", name: "", company: "" };
  if (T_COMPANY.test(raw) && (subject || company || ref)) return out("company");
  if (T_COMPANY.test(raw) && /\b(the|this|that|their|his|her|questa|quella)\b/.test(raw)) return { intent: "company", name: "", company: "", ref: true };

  const list = LISTS.find(([, re]) => re.test(raw))?.[0];
  if (list === "help") return { intent: "help", name: "", company: "" };
  if (list && (!subject || list === "today")) return { intent: list, name: "", company: "" };
  if (ref) return out("lookup", "");
  if (!subject && !company) return { intent: "help", name: "", company: "" };
  // Anything else is a name: a person, a company, a deal or a product. The server finds which.
  return { intent: subject.split(" ").length <= 3 ? "contact" : "lookup", name: subject, company };
}

/** First and last day (inclusive) of a spoken period, and how to say it. Weeks start on Monday. */
export function spanRange(span: SpanKey, today: string): { from: string; to: string; en: string; it: string } {
  const d = new Date(`${today}T12:00:00Z`);
  const iso = (x: Date) => x.toISOString().slice(0, 10);
  const add = (day: string, n: number) => iso(new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000));
  const monday = add(today, -((d.getUTCDay() + 6) % 7));
  const y = d.getUTCFullYear(), m = d.getUTCMonth();
  const monthStart = (yy: number, mm: number) => iso(new Date(Date.UTC(yy, mm, 1, 12)));
  const monthEnd = (yy: number, mm: number) => iso(new Date(Date.UTC(yy, mm + 1, 0, 12)));
  switch (span) {
    case "today": return { from: today, to: today, en: "today", it: "hoy" };
    case "yesterday": return { from: add(today, -1), to: add(today, -1), en: "yesterday", it: "ayer" };
    case "last_week": return { from: add(monday, -7), to: add(monday, -1), en: "last week", it: "la semana pasada" };
    case "month": return { from: monthStart(y, m), to: monthEnd(y, m), en: "this month", it: "este mes" };
    case "last_month": return { from: monthStart(y, m - 1), to: monthEnd(y, m - 1), en: "last month", it: "el mes pasado" };
    case "next_month": return { from: monthStart(y, m + 1), to: monthEnd(y, m + 1), en: "next month", it: "el próximo mes" };
    case "quarter": { const q = Math.floor(m / 3) * 3; return { from: monthStart(y, q), to: monthEnd(y, q + 2), en: "this quarter", it: "este trimestre" }; }
    case "year": return { from: `${y}-01-01`, to: `${y}-12-31`, en: "this year", it: "este año" };
    default: return { from: monday, to: add(monday, 6), en: "this week", it: "esta semana" };
  }
}

/** "12 x 6 oz" -> "12 by 6 ounce": units the voice reads naturally. */
export function speakable(s: string): string {
  return s
    .replace(/(\d)\s*x\s*(\d)/gi, "$1 by $2")
    .replace(/\boz\b\.?/gi, "ounce").replace(/\blbs?\b\.?/gi, "pound").replace(/\bkg\b/gi, "kilo").replace(/\bg\b/g, "gram")
    .replace(/\(demo\)/gi, "").replace(/\s+/g, " ").replace(/ ([,.])/g, "$1").trim();
}

/** "12 days ago", "yesterday", "today" in the user's language. */
export function agoText(days: number | null, lang: "en" | "it"): string {
  if (days == null) return lang === "it" ? "nunca" : "never";
  if (days <= 0) return lang === "it" ? "hoy" : "today";
  if (days === 1) return lang === "it" ? "ayer" : "yesterday";
  return lang === "it" ? `hace ${days} días` : `${days} days ago`;
}

/** "in 3 days", "tomorrow", "2 days late". */
export function dueText(days: number, lang: "en" | "it"): string {
  if (days === 0) return lang === "it" ? "hoy" : "today";
  if (days === 1) return lang === "it" ? "mañana" : "tomorrow";
  if (days === -1) return lang === "it" ? "ayer, atrasado" : "yesterday, overdue";
  if (days > 1) return lang === "it" ? `en ${days} días` : `in ${days} days`;
  return lang === "it" ? `${-days} días de atraso` : `${-days} days overdue`;
}
