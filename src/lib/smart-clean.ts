// Smart cleaning of an uploaded sheet, before the importer sees it. Rule-based and private (no outside AI).
// Rows in real files are messy: a website in the Email column, a last name in the Street column, a phone in the
// Instagram column, "LA" meaning Los Angeles, zip codes that lost their zero. This module reads each COLUMN by what is
// inside it (not only by its header), repairs each ROW, guesses the kind of business, and lists every change it made.
import { suggestMapping, type ImportField } from "./column-mapping";
import { isRoleInbox } from "./dedupe";
import { fold, matchPicklist, CHANNELS } from "./picklists";
import { isFreeMail } from "./card-parse";
import { normalizeEmails, normalizeProvince, normalizePhone, properCase, splitFullName, normalizeCompanyName } from "./normalize";
import { PROVINCES } from "./provinces";

export interface Fix { row: number; field: string; from: string; to: string; why: string }
export interface Prepared {
  headers: string[];
  rows: unknown[][];
  mapping: ImportField[];
  fixes: Fix[];
  /** rows merged because the same person was listed twice */
  merged: number;
  /** "consumer" when most people use private mailboxes and have no company */
  audienceGuess: "business" | "consumer";
  columns: { header: string; role: string; why: string }[];
}

// ---------------------------------------------------------------- zip codes -> state (first three digits)
const ZIP3: [number, number, string][] = [
  [5, 5, "NY"], [10, 27, "MA"], [28, 29, "RI"], [30, 38, "NH"], [39, 49, "ME"], [50, 59, "VT"], [60, 69, "CT"], [70, 89, "NJ"],
  [100, 149, "NY"], [150, 196, "PA"], [197, 199, "DE"], [200, 205, "DC"], [206, 219, "MD"], [220, 246, "VA"], [247, 268, "WV"],
  [270, 289, "NC"], [290, 299, "SC"], [300, 319, "GA"], [320, 349, "FL"], [350, 369, "AL"], [370, 385, "TN"], [386, 397, "MS"],
  [398, 399, "GA"], [400, 427, "KY"], [430, 459, "OH"], [460, 479, "IN"], [480, 499, "MI"], [500, 528, "IA"], [530, 549, "WI"],
  [550, 567, "MN"], [570, 577, "SD"], [580, 588, "ND"], [590, 599, "MT"], [600, 629, "IL"], [630, 658, "MO"], [660, 679, "KS"],
  [680, 693, "NE"], [700, 714, "LA"], [716, 729, "AR"], [730, 749, "OK"], [750, 799, "TX"], [800, 816, "CO"], [820, 831, "WY"],
  [832, 838, "ID"], [840, 847, "UT"], [850, 865, "AZ"], [870, 884, "NM"], [889, 898, "NV"], [900, 961, "CA"], [967, 968, "HI"],
  [970, 979, "OR"], [980, 994, "WA"], [995, 999, "AK"],
];
export function stateFromZip(zip: string): string | null {
  if (!/^\d{5}$/.test(zip)) return null;
  const n = Number(zip.slice(0, 3));
  return ZIP3.find(([a, b]) => n >= a && n <= b)?.[2] ?? null;
}
const ZERO_STATES = new Set(["CT", "MA", "NJ", "RI", "NH", "ME", "VT"]);

/** Big cities that fix a wrong or missing state ("LA" next to Los Angeles). */
const CITY_STATE: Record<string, string> = {
  "los angeles": "CA", "san diego": "CA", "san francisco": "CA", "san jose": "CA", "sacramento": "CA", "oakland": "CA", "chicago": "IL", "houston": "TX",
  "dallas": "TX", "austin": "TX", "san antonio": "TX", "new york": "NY", "brooklyn": "NY", "miami": "FL", "orlando": "FL", "tampa": "FL", "jacksonville": "FL",
  "seattle": "WA", "denver": "CO", "boston": "MA", "philadelphia": "PA", "pittsburgh": "PA", "atlanta": "GA", "las vegas": "NV", "phoenix": "AZ",
  "portland": "OR", "minneapolis": "MN", "detroit": "MI", "baltimore": "MD", "charlotte": "NC", "raleigh": "NC", "nashville": "TN", "new orleans": "LA",
  "cleveland": "OH", "columbus": "OH", "cincinnati": "OH", "milwaukee": "WI", "kansas city": "MO", "st louis": "MO", "salt lake city": "UT",
};

// ---------------------------------------------------------------- cell detectors
const EMAIL = /[^\s@<>(),;]+@[^\s@<>(),;]+\.[a-z]{2,}/i;
const isEmail = (s: string) => EMAIL.test(s);
const isUrl = (s: string) => !isEmail(s) && !/\s/.test(s) && (/^(https?:\/\/|www\.)/i.test(s) || /^[a-z0-9][a-z0-9-]*(\.[a-z0-9-]+)*\.(com|net|org|co|us|io|biz|info|shop|store|market|food|foods|it|eu|ca|uk)(\/\S*)?$/i.test(s));
const digitsOf = (s: string) => s.replace(/\D/g, "");
const isPhone = (s: string) => !isEmail(s) && !/[a-z]{3,}/i.test(s.replace(/\b(ext|x)\b.*$/i, "")) && /^[+(\d][\d\s().+\-x/]{8,}$/i.test(s) && [10, 11].includes(digitsOf(s.replace(/\b(ext|x)\.?\s*\d+$/i, "")).length);
const isZip = (s: string) => /^\*?\d{4,5}(-\d{4})?$/.test(s.trim());
const isState = (s: string) => /^[A-Za-z .]{2,22}$/.test(s) && normalizeProvince(s.trim().replace(/\/.*$/, "")) !== null && (s.trim().length > 2 || s.trim() === s.trim().toUpperCase());
const isHandle = (s: string) => /^@[a-z0-9._]{2,30}$/i.test(s.trim());
const STREET = /\b(st|street|ave|avenue|av|rd|road|dr|drive|blvd|boulevard|ln|lane|way|ct|court|pl|place|pkwy|parkway|hwy|highway|trl|trail|cir|circle|sq|square|via|piazza|corso)\b\.?/i;
const looksLikeStreet = (s: string) => /^\d{1,6}\s+\S/.test(s) && STREET.test(s);

// Words that say "this is a business, not a person".
const ORG = /\b(llc|inc|corp|co\.?|company|ltd|srl|spa|market|markets|deli|delicatessen|foods?|restaurant|ristorante|trattoria|pizzeria|osteria|bistro|cafe|caf[eé]|grill|kitchen|tavern|bar|hotel|resort|catering|caterers?|imports?|exports?|distribut\w*|wholesale|provisions|pantry|grocers?|grocery|supermarket|butcher|bakery|brewery|farms?|store|shop|salumeria|gourmet|cheese|group|enterprises|trading|brokers?|brokerage|paradise|collective|cooperative|co-?op)\b/i;

// ---------------------------------------------------------------- business type
const KNOWN_DISTRIBUTORS = /\b(kehe|unfi|united natural|baldor|sysco|us foods|usfoods|performance food|pfg|chefs'? warehouse|cheney bro\w*|dot foods|gordon food|reinhart|shamrock foods|jetro|restaurant depot|core-?mark|mclane|di giorgio|ginsberg|d'?artagnan|aldi\b.*distribution|coastal pacific|sid wainer|driscoll)\b/;
const RULES: [string, RegExp][] = [
  ["distributor", /\b(distribut\w*|wholesal\w*|food ?service|purveyor|provisioner|supply (co|company|chain)|redistribut\w*)\b/],
  ["broker", /\b(brokers?|brokerage|sales agency|food brokers?|manufacturers'? rep\w*|rep group)\b/],
  ["importer", /\b(imports?|importers?|importazioni|exports?|trading (co|company))\b/],
  ["manufacturer", /\b(co-?pack\w*|manufactur\w*|private label|production|packers?)\b/],
  ["caterer", /\b(cater\w*)\b/],
  ["food_service", /\b(restaurants?|ristorante|trattoria|pizzeria|osteria|bistro|caf[eé]|grill|tavern|steakhouse|hotels?|resort|inn|brasserie|pub|diner|eatery|brewery|hospitality|bar & grill|kitchen|supper club|lounge)\b/],
  ["retail_chain", /\b(supermarkets?|shoprite|whole foods|harris teeter|kroger|publix|wegmans|safeway|albertsons|lidl|costco|h-?e-?b|giant|stop & shop|market basket|fresh market|sprouts|trader joe'?s?|food lion|meijer|heinen'?s?|central market|thrive market|walmart|target|ralphs|vons|fairway|stew leonard\w*|pete'?s fresh market|hy-?vee|schnucks|winn[- ]dixie|piggly wiggly)\b/],
  ["specialty_retail", /\b(delis?|delicatessen|salumeria|salumi|cheese|charcuterie|gourmet|specialty|butcher\w*|meats?|provisions|fine foods?|pantry|markets?|mercato|bottega|epicure\w*|italian foods?|grocer\w*|grocery|food co-?op|natural foods?|organic|co-?op|health foods?|bakery)\b/],
];
export function guessChannel(company: string, title = "", site = ""): { value: string; why: string } | null {
  const text = fold(`${company} ${title} ${site.replace(/^www\./, "").split(".")[0]}`);
  if (!text.trim()) return null;
  if (KNOWN_DISTRIBUTORS.test(text)) return { value: "distributor", why: "a known distributor" };
  for (const [value, re] of RULES) {
    const m = text.match(re);
    if (m) return { value, why: `“${m[0].trim()}” in the name` };
  }
  return null;
}

// ---------------------------------------------------------------- column roles
type Role = "first" | "last" | "full" | "company" | "title" | "email" | "phone" | "website" | "street" | "city" | "state" | "zip" | "instagram" | "channel" | "notes" | "date" | "skip" | "other";

function roleFromHeader(h: string): Role | null {
  const f = fold(h);
  if (!f) return null;
  if (/^(zip|zip ?code|postal( code)?|postcode|cap)$/.test(f)) return "zip";
  if (/^(street|street address|address( line)? ?1?|indirizzo|via|addr)$/.test(f)) return "street";
  if (/^(insta(gram)?|ig|ig handle|instagram handle|social)$/.test(f)) return "instagram";
  if (/^(state|st|us state|stato usa|province|provincia|prov)$/.test(f)) return "state";
  if (/^(city|town|citta|comune|localita)$/.test(f)) return "city";
  if (/^(date|data|date added|created|logged)$/.test(f)) return "date";
  if (/^(website|web site|web|url|sito|sito web|site)$/.test(f)) return "website";
  if (/(incident|resolution|request|remarks?|comments?|notes?|note|message|issue|feedback|details?|description|question|osservazioni|commenti|column ?\d+)$/.test(f)) return "notes";
  if (/^(category|type|segment|channel|canale|tipologia|business type|customer type|account type)$/.test(f)) return "channel";
  const g = suggestMapping([h])[0];
  const map: Partial<Record<ImportField, Role>> = {
    first_name: "first", last_name: "last", full_name: "full", company_name: "company", job_title: "title", email: "email", email_personal: "email",
    phone: "phone", mobile: "phone", website: "website", address: "street", city: "city", province: "state", channel: "channel", notes: "notes", ignore: "skip",
  };
  return map[g] ?? null;
}

interface ColInfo { role: Role; why: string }
function classifyColumn(header: string, cells: string[]): ColInfo {
  const vals = cells.filter(Boolean).slice(0, 300);
  const n = vals.length || 1;
  const share = (fn: (s: string) => boolean) => vals.filter(fn).length / n;
  const fromHeader = roleFromHeader(header);
  const stats = { email: share(isEmail), url: share(isUrl), phone: share(isPhone), zip: share(isZip), state: share(isState), handle: share(isHandle), long: share((s) => s.length > 45) };
  if (!vals.length) return { role: fromHeader ?? "other", why: "empty" };
  // Content beats the header when the two disagree strongly.
  if (stats.email >= 0.6) return { role: "email", why: "mostly email addresses" };
  if (stats.url >= 0.6 && fromHeader !== "instagram") return { role: "website", why: "mostly web addresses" };
  if (stats.phone >= 0.7) return { role: "phone", why: "mostly phone numbers" };
  if (fromHeader) {
    if (fromHeader === "zip" || fromHeader === "state" || fromHeader === "city" || fromHeader === "street" || fromHeader === "instagram" || fromHeader === "notes" || fromHeader === "date" || fromHeader === "channel") return { role: fromHeader, why: "header" };
    return { role: fromHeader, why: "header" };
  }
  if (stats.zip >= 0.7) return { role: "zip", why: "mostly zip codes" };
  if (stats.state >= 0.7) return { role: "state", why: "mostly US states" };
  if (stats.handle >= 0.7) return { role: "instagram", why: "mostly @handles" };
  if (stats.long >= 0.3) return { role: "notes", why: "long free text" };
  return { role: "other", why: "unknown" };
}

// ---------------------------------------------------------------- the cleaner
const TITLES = /^(mr|mrs|ms|miss|dr|prof|sig|dott|dott\.ssa|sra)\.?\s+/i;
const EMAIL_FIX: Record<string, string> = { "gmial.com": "gmail.com", "gmai.com": "gmail.com", "gamil.com": "gmail.com", "gmail.co": "gmail.com", "gmail.con": "gmail.com", "hotmial.com": "hotmail.com", "hotmal.com": "hotmail.com", "hotmail.con": "hotmail.com", "yaho.com": "yahoo.com", "yahooo.com": "yahoo.com", "yahoo.con": "yahoo.com", "outlok.com": "outlook.com", "icloud.con": "icloud.com", "iclould.com": "icloud.com" };
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const cellText = (v: unknown) => (v == null ? "" : v instanceof Date ? v.toISOString().slice(0, 10) : String(v)).replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim();

const OUT_HEADERS = ["First name", "Last name", "Company", "Job title", "Email", "Phone", "Website", "Street", "City", "State", "Zip", "Instagram", "Category", "Notes"];
const OUT_MAP: ImportField[] = ["first_name", "last_name", "company_name", "job_title", "email", "phone", "website", "custom", "city", "province", "custom", "custom", "channel", "notes"];

export function prepareSheet(headers: string[], rows: unknown[][]): Prepared {
  const width = headers.length;
  const sample = (i: number) => rows.map((r) => cellText(r[i]));
  const info = headers.map((h, i) => classifyColumn(h, sample(i)));
  // Only the first business-type column feeds Category; a second one ("Channel": B2C / Food service) is kept as its own field.
  const firstChannel = info.findIndex((c) => c.role === "channel");
  info.forEach((c, i) => { if (c.role === "channel" && i !== firstChannel) info[i] = { role: "other", why: "second category column" }; });
  // A content-sniffed person-name column when the file has no name header at all.
  if (!info.some((c) => ["first", "last", "full"].includes(c.role))) {
    const idx = headers.findIndex((_, i) => info[i].role === "other" && sample(i).filter(Boolean).length > 0 && sample(i).filter(Boolean).every((v) => /^[A-Za-zÀ-ÿ'’.\- ]{2,40}$/.test(v) && v.split(" ").length <= 4));
    if (idx >= 0) info[idx] = { role: "full", why: "short person-like names" };
  }
  const extraIdx = headers.map((_, i) => i).filter((i) => info[i].role === "other");
  const fixes: Fix[] = [];
  const out: string[][] = [];
  const extraHeaders = extraIdx.map((i) => headers[i] || `Column ${i + 1}`);
  const seen = new Map<string, number>();
  let merged = 0;
  let consumerish = 0, withEmail = 0;

  rows.forEach((raw, ri) => {
    const rowNo = ri + 2;
    const cells = Array.from({ length: width }, (_, i) => cellText(raw[i]));
    if (cells.every((c) => !c)) return;
    const fix = (field: string, from: string, to: string, why: string) => { if (from !== to) fixes.push({ row: rowNo, field, from, to, why }); };

    const r = { first: "", last: "", full: "", company: "", title: "", email: "", phone: "", website: "", street: "", city: "", state: "", zip: "", ig: "", channel: "", date: "" };
    const notes: string[] = [];
    const loose: { i: number; v: string; role: Role }[] = []; // short cells in columns we could not place
    const put = (k: keyof typeof r, v: string) => { if (v && !r[k]) { r[k] = v; return true; } return false; };

    cells.forEach((v, i) => {
      if (!v) return;
      const role = info[i].role;
      switch (role) {
        case "first": put("first", v); break;
        case "last": put("last", v); break;
        case "full": put("full", v); break;
        case "company": put("company", v); break;
        case "title": put("title", v); break;
        case "email": put("email", v); break;
        case "phone": put("phone", v); break;
        case "website": put("website", v); break;
        case "street": put("street", v); loose.push({ i, v, role }); break;
        case "city": put("city", v); break;
        case "state": put("state", v); break;
        case "zip": put("zip", v); break;
        case "instagram": put("ig", v); break;
        case "channel": put("channel", v); break;
        case "date": put("date", v); break;
        case "notes": notes.push(`${headers[i] ? headers[i] + ": " : ""}${v}`); break;
        case "other": loose.push({ i, v, role }); break;
        default: break;
      }
    });

    // 1. A value in the wrong column: email / web address / phone / zip found in any short cell.
    const stray = (field: keyof typeof r, label: string, detect: (s: string) => boolean, from: string[], clean?: (s: string) => string) => {
      for (const key of from as (keyof typeof r)[]) {
        const v = r[key];
        if (v && v !== "" && detect(v) && !(key === field)) {
          if (!r[field]) { r[field] = clean ? clean(v) : v; r[key] = ""; fix(label, v, r[field], `was in the ${String(key)} column`); }
        }
      }
    };
    stray("email", "Email", isEmail, ["website", "ig", "company", "title", "city", "street", "first", "last", "full"]);
    stray("website", "Website", isUrl, ["email", "ig", "company", "city", "street"]);
    stray("phone", "Phone", isPhone, ["ig", "street", "city", "company", "email", "zip"]);
    stray("zip", "Zip", (s) => isZip(s) && !isPhone(s), ["street", "city", "phone"]);
    // handle sitting in other text (e.g. "@name")
    for (const k of ["company", "title", "city", "street"] as const) if (isHandle(r[k]) && !r.ig) { fix("Instagram", r[k], r[k], `was in the ${k} column`); r.ig = r[k]; r[k] = ""; }
    // "Heard about us on FB" in the Instagram column is a note, not a handle.
    if (r.ig && !/^@?[a-z0-9._]{2,30}$/i.test(r.ig) && !isUrl(r.ig)) { notes.push(`Source: ${r.ig}`); fix("Notes", r.ig, r.ig, "text in the Instagram column moved to notes"); r.ig = ""; }
    if (/instagram\.com\//i.test(r.ig)) r.ig = r.ig.replace(/^.*instagram\.com\/([^/?#\s]+).*$/i, "$1");
    r.ig = r.ig.replace(/^@/, "").trim();

    // 2. Email.
    if (r.email) {
      const { primary, extra } = normalizeEmails(r.email);
      let e = primary.replace(/,com$/i, ".com");
      const [local, dom] = e.split("@");
      if (dom && EMAIL_FIX[dom]) { e = `${local}@${EMAIL_FIX[dom]}`; fix("Email", primary, e, "domain looked misspelled"); }
      fix("Email", r.email, e, "lower case, spaces removed");
      r.email = e;
      if (extra.length) notes.push(`More emails: ${extra.join(", ")}`);
    }

    // 3. Address pieces: "85 Ferris St. Bridgeport" in the City cell, "Name4882 Fountain Ave".
    if (r.city && looksLikeStreet(r.city)) {
      const m = r.city.match(/^(\d{1,6}\s+.*?\b(?:st|street|ave|avenue|av|rd|road|dr|drive|blvd|boulevard|ln|lane|way|ct|court|pl|place|pkwy|parkway|hwy)\b\.?)\s+(.+)$/i);
      if (m && (!r.street || /^[A-Za-zÀ-ÿ'’\-]{2,20}$/.test(r.street))) { fix("Street", r.city, m[1], "address was in the City column"); fix("City", r.city, m[2], "city split from the address"); r.street = m[1]; r.city = m[2]; }
    }
    const glued = (r.full || r.first || r.company).match(/^(.*?[A-Za-z])(\d{1,6}\s+[A-Z].*)$/);
    if (glued && STREET.test(glued[2])) {
      const holder = r.full ? "full" : r.first ? "first" : "company";
      fix("Street", r[holder as "full"], glued[2], "street number was glued to the name");
      if (!r.street) r.street = glued[2];
      r[holder as "full"] = glued[1].trim();
    }
    // "Boston, MA 02110" or "Boston MA" in the city cell.
    const cs = r.city.match(/^(.*?),?\s+([A-Z]{2})\s*(\d{5})?$/);
    if (cs && normalizeProvince(cs[2])) { if (!r.state) r.state = cs[2]; if (!r.zip && cs[3]) r.zip = cs[3]; fix("City", r.city, cs[1].trim(), "state and zip split from the city"); r.city = cs[1].trim(); }
    r.city = r.city ? properCase(r.city) : "";

    // 4. Name: business in the name cell, "Last, First", titles, missing last name next to the first name.
    let first = r.first, last = r.last;
    if (r.full && !first && !last) {
      const nm = r.full.replace(TITLES, "");
      if (ORG.test(nm) && !r.company) { fix("Company", r.full, nm, "the Name cell holds a business"); r.company = nm; }
      else { const s = splitFullName(nm); first = s.first; last = s.last; if (s.first + " " + s.last !== r.full) fix("Name", r.full, `${s.first} ${s.last}`.trim(), "split into first and last name"); }
    }
    if (first && !last && !first.includes(" ")) {
      // The surname often drifts into the next column (Street).
      const cand = loose.find((l) => /^[A-Za-zÀ-ÿ'’\-]{2,20}$/.test(l.v) && !isState(l.v) && fold(l.v) !== fold(first) && (l.role === "street" || Math.abs(l.i - cells.findIndex((c) => c === r.first)) === 1));
      if (cand) { last = properCase(cand.v); fix("Last name", cand.v, last, `last name was in the ${headers[cand.i] || "next"} column`); if (r.street === cand.v) r.street = ""; cand.v = ""; }
    }
    first = first.replace(TITLES, "");
    first = properCase(first); last = properCase(last);
    if (first && last === "" && first.includes(" ") && !ORG.test(first)) { const s = splitFullName(first); first = s.first; last = s.last; }
    if (!first && !last && r.email) {
      const local = r.email.split("@")[0].replace(/\d+$/g, "");
      const parts = local.split(/[._-]/).filter((p) => /^[a-z]{2,}$/.test(p));
      if (parts.length) { first = cap(parts[0]); last = parts.length > 1 ? cap(parts[parts.length - 1]) : ""; fix("Name", "", `${first} ${last}`.trim(), "name taken from the email address: please confirm"); }
    }
    if (!first && !last && r.ig) { first = `@${r.ig}`; fix("Name", "", first, "no name: Instagram handle used"); }

    // 5. Company and business type.
    const company = r.company ? normalizeCompanyName(r.company) : "";
    if (company !== r.company) fix("Company", r.company, company, "capitalisation tidied");
    let channel = r.channel ? (matchPicklist(CHANNELS, r.channel) ?? "") : "";
    if (!channel && company) {
      const g = guessChannel(company, r.title, r.website);
      if (g) { channel = g.value; fix("Category", "", g.value, `guessed from ${g.why}`); }
    }

    // 6. State, zip, phone.
    let zip = r.zip.replace(/[^\d-]/g, "");
    let state = r.state ? (normalizeProvince(r.state.replace(/\/.*$/, "").trim()) ?? "") : "";
    if (r.state && /[\/&]/.test(r.state) && !state) notes.push(`State written as ${r.state}`);
    // City and State swapped ("Pembroke Pines" | "Florida"): swap them back.
    if (r.state && r.city && !state && normalizeProvince(r.city)) {
      fix("City", r.city, properCase(r.state), "city and state were swapped");
      state = normalizeProvince(r.city)!;
      r.city = properCase(r.state);
      r.state = "";
    }
    // A city typed in the State column while City is empty ("Dallas"): use it as the city.
    if (r.state && !state && !r.city && !/[\/&\-]/.test(r.state) && !/^(canada|mexico|panama|italy|italia|usa|us)$/i.test(r.state.trim())) {
      r.city = properCase(r.state); fix("City", r.state, r.city, "a city was in the State column");
      const cs3 = CITY_STATE[fold(r.city)]; if (cs3) { state = cs3; fix("State", "", cs3, `${r.city} is in ${cs3}`); }
      r.state = "";
    }
    if (r.state && !state && !/[\/&]/.test(r.state)) { notes.push(`State written as ${r.state}`); fix("State", r.state, "", "not a US state: moved to notes"); }
    if (r.state && /[\/&]/.test(r.state)) { state = ""; fix("State", r.state, "", "two states: left empty, kept in notes"); }
    if (zip && /^\d{4}$/.test(zip) && (!state || ZERO_STATES.has(state))) { fix("Zip", r.zip, `0${zip}`, "leading zero restored"); zip = `0${zip}`; }
    if (zip && zip !== r.zip && r.zip) fix("Zip", r.zip, zip, "stray characters removed");
    const zs = stateFromZip(zip.slice(0, 5));
    if (zs && state && zs !== state) { fix("State", state, zs, `zip ${zip.slice(0, 5)} is in ${zs}`); state = zs; }
    else if (zs && !state) { fix("State", "", zs, `taken from zip ${zip.slice(0, 5)}`); state = zs; }
    const cs2 = CITY_STATE[fold(r.city)];
    if (cs2 && !zs && state !== cs2 && (!state || r.state.toUpperCase() === "LA" || state === "LA")) { fix("State", state, cs2, `${r.city} is in ${cs2}`); state = cs2; }
    else if (cs2 && !state) { state = cs2; fix("State", "", cs2, `${r.city} is in ${cs2}`); }
    let phone = "";
    if (r.phone) {
      const ext = r.phone.match(/\b(?:ext\.?|x)\s*(\d+)\s*$/i);
      const p = normalizePhone(r.phone.replace(/\b(?:ext\.?|x)\s*\d+\s*$/i, ""));
      if (p.ok) { phone = p.value; if (ext) notes.push(`Phone extension ${ext[1]}`); fix("Phone", r.phone, phone, "international format"); }
      else { phone = ""; notes.push(`Phone as written: ${r.phone}`); fix("Phone", r.phone, "", "not a valid phone number: moved to notes"); }
    }
    const website = r.website ? r.website.trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "").toLowerCase() : "";
    if (website && website !== r.website) fix("Website", r.website, website, "tidied");

    // 7. Same person twice in the file: merge.
    const key = r.email && !isRoleInbox(r.email) ? `e:${r.email}` : r.email && (first || last) ? `n:${fold(first + " " + last)}|${r.email}` : r.email ? `e:${r.email}` : first || last ? `n:${fold(first + " " + last)}|${fold(company)}` : "";
    const outRow = [first, last, company, r.title, r.email, phone, website, r.street, r.city, state, zip.slice(0, 10), r.ig, channel, notes.join(" | ")];
    const extras = extraIdx.map((i) => cells[i]);
    if (r.date && !extras.length) { /* the date stays with the notes of the row */ outRow[13] = [outRow[13], `Date: ${r.date}`].filter(Boolean).join(" | "); }
    const full = [...outRow, ...extras];
    if (r.email) { withEmail++; if (isFreeMail(r.email.split("@")[1] ?? "") && !company) consumerish++; }
    if (key && seen.has(key)) {
      const at = seen.get(key)!;
      const prev = out[at];
      for (let c = 0; c < full.length; c++) {
        if (!prev[c] && full[c]) prev[c] = full[c];
        else if (c === 13 && full[c] && full[c] !== prev[c]) prev[c] = `${prev[c]} | ${full[c]}`;
        else if (prev[c] && full[c] && prev[c] !== full[c] && [7, 8, 9, 10].includes(c)) prev[13] = [prev[13], `Another address: ${full[7] || ""} ${full[8] || ""} ${full[9] || ""} ${full[10] || ""}`.replace(/\s+/g, " ").trim()].filter(Boolean).join(" | ");
      }
      merged++;
      fixes.push({ row: rowNo, field: "Row", from: `${first} ${last}`.trim(), to: "merged", why: "the same person was listed twice" });
      return;
    }
    if (key) seen.set(key, out.length);
    out.push(full);
  });

  const outHeaders = [...OUT_HEADERS, ...extraHeaders];
  // Extra columns keep their meaning when the header says it (Status, Last contact date, Action, Deadline...).
  const taken = new Set<ImportField>(OUT_MAP.filter((f) => f !== "custom"));
  const extraMap = suggestMapping(extraHeaders).map((f): ImportField => (f === "ignore" || f === "custom" || !taken.has(f) ? f : "custom"));
  const mapping: ImportField[] = [...OUT_MAP, ...extraMap];
  // Columns that stayed empty in the whole file are ignored.
  outHeaders.forEach((_, c) => { if (out.every((row) => !row[c])) mapping[c] = "ignore"; });
  const audienceGuess = withEmail >= 3 && consumerish / withEmail >= 0.6 ? "consumer" : "business";
  return {
    headers: outHeaders, rows: out, mapping, fixes, merged, audienceGuess,
    columns: headers.map((h, i) => ({ header: h, role: info[i].role, why: info[i].why })),
  };
}

export { PROVINCES };
