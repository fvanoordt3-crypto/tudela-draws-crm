/**
 * What a QR code on a show badge, business card or phone screen holds, turned into contact fields.
 *
 * What people show at food shows (benchmarked Dec 2026):
 *  - a contact card in the code itself: vCard (iPhone/Google/Outlook exports, free QR generators,
 *    Popl/HiHello "offline" codes), MECARD (Android, QR generators) or BIZCARD. Read exactly.
 *  - a LinkedIn profile code (linkedin.com/in/<name>): only the link is in it. LinkedIn does not allow
 *    apps to read profiles, so we keep the link and offer the name from it as a suggestion to check.
 *  - a digital business card link (HiHello, Popl, Blinq, Linktree, V1CE, Mobilo, OVOU, Linq, Dot,
 *    Wave, Haystack, Tapt, Uniqode, QR Code Generator vCard Plus...): a public page meant to be shared,
 *    almost always with a "Save contact" (.vcf) file, which the CRM reads when asked.
 *  - a direct link to a contact file (.vcf).
 *  - an email ("mailto:"), a phone ("tel:") or a WhatsApp link (wa.me).
 *  - a show badge: a link to the show's site or a badge number for the organizer's lead app. Kept on
 *    the lead so the rep can open it by hand. We never fetch or read show pages.
 *
 * QR codes are read exactly (no guessing): fields from a contact card are not flagged; anything
 * worked out (a name from a LinkedIn link) is only a suggestion the rep confirms.
 */
import { parseCard, type CardFields } from "@/lib/card-parse";
import { stateFromZip } from "@/lib/smart-clean";
import { COUNTRY_CODES } from "@/lib/countries";

export type QrKind = "contact" | "email" | "phone" | "linkedin" | "profile" | "card-link" | "vcf-link" | "link" | "code" | "text";

export interface QrResult {
  kind: QrKind;
  fields: CardFields;
  /** The link in the code, when it is (or contains) one. */
  url: string;
  /** The code exactly as read. */
  raw: string;
  /** A LinkedIn profile link found in the code ("https://www.linkedin.com/in/anna-rossi"), else "". */
  linkedin: string;
  /** For a digital card link: the service's name ("HiHello"). */
  service: string;
  /** Worked out, not read: offered to the rep to confirm (e.g. the name in a LinkedIn link). */
  suggest: Partial<Record<"first_name" | "last_name" | "company" | "website", string>>;
}

const empty = (): CardFields => ({ first_name: "", last_name: "", company: "", job_title: "", email: "", phone: "", mobile: "", fax: "", street: "", zip: "", city: "", province: "", website: "", country: "", rest: [], flags: [], reasons: {} });

const result = (kind: QrKind, raw: string, more: Partial<QrResult> = {}): QrResult => ({ kind, raw, fields: empty(), url: "", linkedin: "", service: "", suggest: {}, ...more });

/** "Anna Rossi" / "anna rossi" -> "Anna Rossi"; particles stay small after the first word ("van Oordt"). */
const PARTICLES = /^(van|von|der|den|de|del|della|degli|di|da|dos|das|du|la|le|y|e|ten|ter|bin|al)$/i;
const cap = (w: string, i: number) => (i > 0 && PARTICLES.test(w) ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());

/* ---------- Links ---------- */

/** Digital business card services: public pages made to be shared, with a "Save contact" file. */
const CARD_SERVICES: [RegExp, string][] = [
  [/(^|\.)hihello\.(com|me)$/, "HiHello"],
  [/(^|\.)popl\.co$|(^|\.)poplme\.co$/, "Popl"],
  [/(^|\.)blinq\.(me|co|app)$/, "Blinq"],
  [/(^|\.)linktr\.ee$/, "Linktree"],
  [/(^|\.)v1ce\.co$/, "V1CE"],
  [/(^|\.)mobilocard\.com$|(^|\.)mobilo\.co$/, "Mobilo"],
  [/(^|\.)ovou\.com$/, "OVOU"],
  [/(^|\.)linqapp\.com$|(^|\.)linq\.(bio|com)$/, "Linq"],
  [/(^|\.)dot\.cards$|(^|\.)dotcards\.net$/, "Dot"],
  [/(^|\.)wavecnct\.com$/, "Wave"],
  [/(^|\.)haystack(app)?\.(me|io|com)$/, "Haystack"],
  [/(^|\.)tapt\.io$/, "Tapt"],
  [/(^|\.)tapni\.co$/, "Tapni"],
  [/(^|\.)(uniqode|beaconstac)\.com$|(^|\.)qr\.page$/, "Uniqode"],
  [/(^|\.)qr-code-generator\.com$|(^|\.)qrco\.de$/, "QR Code Generator"],
  [/(^|\.)qrcodechimp\.com$/, "QRCodeChimp"],
  [/(^|\.)me-qr\.com$/, "ME-QR"],
  [/(^|\.)qrcode-tiger\.com$|(^|\.)qr1\.be$/, "QR TIGER"],
  [/(^|\.)beacons\.ai$|(^|\.)bio\.link$/, "link-in-bio page"],
  [/(^|\.)canva\.(site|com)$/, "Canva"],
];

/**
 * Profile pages on job and social sites (Indeed, Xing, Instagram...): like LinkedIn, these sites
 * don't let apps read profiles, so only the link is kept on the contact (one tap to open it).
 * Xing links carry the name ("xing.com/profile/Anna_Rossi"), offered as a suggestion to check.
 */
const PROFILE_SITES: [RegExp, string][] = [
  [/(^|\.)indeed\.(com|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2})$/, "Indeed"],
  [/(^|\.)xing\.com$/, "Xing"],
  [/(^|\.)instagram\.com$|(^|\.)instagr\.am$/, "Instagram"],
  [/(^|\.)(facebook|fb)\.(com|me)$/, "Facebook"],
  [/(^|\.)(twitter|x)\.com$/, "X"],
  [/(^|\.)tiktok\.com$/, "TikTok"],
  [/(^|\.)threads\.(net|com)$/, "Threads"],
  [/(^|\.)github\.com$/, "GitHub"],
  [/(^|\.)glassdoor\.(com|[a-z]{2})$/, "Glassdoor"],
  [/(^|\.)angel\.co$|(^|\.)wellfound\.com$/, "Wellfound"],
  [/(^|\.)calendly\.com$/, "Calendly"],
  [/(^|\.)about\.me$/, "about.me"],
];
export function profileSite(url: string): string {
  let host = "";
  try { host = new URL(url).hostname.toLowerCase(); } catch { return ""; }
  return PROFILE_SITES.find(([re]) => re.test(host))?.[1] ?? "";
}
/** "https://www.xing.com/profile/Anna_Rossi2" -> Anna Rossi (a suggestion). */
export function nameFromXing(url: string): { first_name: string; last_name: string } | null {
  const m = url.match(/xing\.com\/profile\/([^/?#\s]+)/i);
  if (!m) return null;
  let slug = m[1];
  try { slug = decodeURIComponent(slug); } catch {}
  const words = slug.replace(/\d+$/, "").split(/[_-]+/).filter((w) => /^\p{L}+$/u.test(w));
  if (words.length < 2 || words.length > 4) return null;
  const t = words.map((w, i) => cap(w, i));
  return { first_name: t[0], last_name: t.slice(1).join(" ") };
}

/** The service behind a digital business card link, or "". */
export function cardService(url: string): string {
  let host = "";
  try { host = new URL(url).hostname.toLowerCase(); } catch { return ""; }
  return CARD_SERVICES.find(([re]) => re.test(host))?.[1] ?? "";
}

/** linkedin.com/in/<slug> (any country subdomain, with or without tracking), or lnkd.in short links. */
const LINKEDIN = /^(?:https?:\/\/)?(?:[a-z]{2,3}\.)?(?:www\.)?linkedin\.com\/(in|pub|company)\/([^/?#\s]+)/i;
export const isLinkedIn = (url: string) => LINKEDIN.test(url) || /^(?:https?:\/\/)?(?:www\.)?lnkd\.in\//i.test(url) || /^(?:https?:\/\/)?(?:[a-z]{2,3}\.)?(?:www\.)?linkedin\.com\//i.test(url);

/** A LinkedIn link cleaned of tracking: "https://www.linkedin.com/in/anna-rossi-3b2a1c" (or the short link as is). */
export function cleanLinkedIn(url: string): string {
  const m = url.match(LINKEDIN);
  if (!m) return /^https?:\/\//i.test(url) ? url.split(/[?#]/)[0] : `https://${url.split(/[?#]/)[0]}`;
  let slug = m[2];
  try { slug = decodeURIComponent(slug); } catch {}
  return `https://www.linkedin.com/${m[1].toLowerCase() === "pub" ? "in" : m[1].toLowerCase()}/${encodeURIComponent(slug.toLowerCase())}`;
}

/**
 * The name in a LinkedIn link, as a suggestion only: "anna-maria-rossi-3b2a1c49" -> Anna / Maria Rossi?
 * Only when it clearly looks like "first-last" (two or more words of letters). Never filled on its own.
 */
export function nameFromLinkedIn(url: string): { first_name: string; last_name: string } | null {
  const m = url.match(LINKEDIN);
  if (!m || m[1].toLowerCase() === "company") return null;
  let slug = m[2];
  try { slug = decodeURIComponent(slug); } catch {}
  const words = slug.split(/[-_]+/).filter(Boolean);
  // Drop LinkedIn's number on the end ("3b2a1c49", "123", "phd" kept as text is rare).
  while (words.length && /\d/.test(words[words.length - 1])) words.pop();
  if (words.length < 2 || words.length > 5 || !words.every((w) => /^\p{L}[\p{L}']*$/u.test(w))) return null;
  if (words.some((w) => w.length === 1 && words.length === 2)) return null;
  const names = words.map(cap);
  return { first_name: names[0], last_name: names.slice(1).join(" ") };
}

/** A company page on LinkedIn: "linkedin.com/company/acme-foods" -> "Acme Foods" (a suggestion). */
function companyFromLinkedIn(url: string): string {
  const m = url.match(LINKEDIN);
  if (!m || m[1].toLowerCase() !== "company") return "";
  let slug = m[2];
  try { slug = decodeURIComponent(slug); } catch {}
  if (/^\d+$/.test(slug)) return "";
  return slug.split(/[-_]+/).filter(Boolean).map((w, i) => cap(w, i)).join(" ");
}

const SOCIAL = /(^|\.)(facebook|fb|instagram|twitter|x|tiktok|youtube|youtu|pinterest|threads|wa|whatsapp|t)\.(com|me|be|net)$/i;
const isSocial = (url: string) => { try { return SOCIAL.test(new URL(/^https?:/i.test(url) ? url : `https://${url}`).hostname); } catch { return false; } };

/* ---------- Countries ---------- */

let COUNTRY_NAMES: Map<string, string> | null = null;
/** "Italy", "Italia", "IT", "ITA", "España" -> "IT" / "ES"; "" when unknown. */
export function countryCode(name: string): string {
  const s = name.trim().replace(/\.$/, "");
  if (!s) return "";
  if (/^(u\.?s\.?a?\.?|united states( of america)?|stati uniti|estados unidos|america)$/i.test(s)) return "US";
  if (/^[A-Z]{2}$/i.test(s) && (COUNTRY_CODES as readonly string[]).includes(s.toUpperCase())) return s.toUpperCase();
  if (/^(uk|great britain|england|scotland|wales)$/i.test(s)) return "GB";
  const iso3: Record<string, string> = { ITA: "IT", ESP: "ES", MEX: "MX", CAN: "CA", FRA: "FR", DEU: "DE", GER: "DE", PRT: "PT", GBR: "GB", IRL: "IE", NLD: "NL", BEL: "BE", CHE: "CH", AUT: "AT", GRC: "GR", BRA: "BR", ARG: "AR", AUS: "AU" };
  if (iso3[s.toUpperCase()]) return iso3[s.toUpperCase()];
  if (!COUNTRY_NAMES) {
    COUNTRY_NAMES = new Map();
    for (const lang of ["en", "it", "es", "fr", "de", "pt"]) {
      try {
        const dn = new Intl.DisplayNames([lang === "it" ? "es" : lang], { type: "region" });
        for (const c of COUNTRY_CODES) { const n = dn.of(c); if (n) COUNTRY_NAMES.set(fold(n), c); }
      } catch {}
    }
  }
  return COUNTRY_NAMES.get(fold(s)) ?? "";
}
const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

const STATES = /^(A[LKZR]|C[AOT]|D[EC]|FL|GA|HI|I[ADLN]|K[SY]|LA|M[ADEINOST]|N[CDEHJMVY]|O[HKR]|PA|RI|S[CD]|T[NX]|UT|V[AT]|W[AIVY])$/;
const STATE_NAMES: Record<string, string> = { alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA", colorado: "CO", connecticut: "CT", delaware: "DE", "district of columbia": "DC", florida: "FL", georgia: "GA", hawaii: "HI", idaho: "ID", illinois: "IL", indiana: "IN", iowa: "IA", kansas: "KS", kentucky: "KY", louisiana: "LA", maine: "ME", maryland: "MD", massachusetts: "MA", michigan: "MI", minnesota: "MN", mississippi: "MS", missouri: "MO", montana: "MT", nebraska: "NE", nevada: "NV", "new hampshire": "NH", "new jersey": "NJ", "new mexico": "NM", "new york": "NY", "north carolina": "NC", "north dakota": "ND", ohio: "OH", oklahoma: "OK", oregon: "OR", pennsylvania: "PA", "rhode island": "RI", "south carolina": "SC", "south dakota": "SD", tennessee: "TN", texas: "TX", utah: "UT", vermont: "VT", virginia: "VA", washington: "WA", "west virginia": "WV", wisconsin: "WI", wyoming: "WY" };
const usState = (s: string) => { const t = s.trim().replace(/\./g, ""); return STATES.test(t.toUpperCase()) ? t.toUpperCase() : STATE_NAMES[t.toLowerCase()] ?? ""; };

/** Put a structured address (street, city, region, zip, country) on the fields. */
function setAddress(f: CardFields, street: string, city: string, region: string, zip: string, country: string) {
  if (f.street || f.city || f.zip) return; // the first (work) address wins
  f.street = street; f.city = city; f.zip = zip;
  const cc = country ? countryCode(country) : "";
  if (cc && cc !== "PE") {
    f.country = cc;
    if (region) f.rest.push(region);
  } else {
    if (country && !cc) f.rest.push(country);
    f.province = usState(region) || (zip ? stateFromZip(zip) ?? "" : "");
  }
}

/* ---------- vCard ---------- */

/** vCard text values escape commas, semicolons and new lines. */
const unescape = (s: string) => s.replace(/\\n/gi, " ").replace(/\\([,;:\\])/g, "$1").replace(/\s+/g, " ").trim();
/** Split on ";" that are not escaped. */
const splitSemi = (s: string) => s.split(/(?<!\\);/);

/** vCard 2.1 "quoted-printable" text (old phones, Outlook): "Caf=C3=A8" -> "Caffè". */
function quotedPrintable(s: string, charset: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "=" && /^[0-9A-F]{2}$/i.test(s.slice(i + 1, i + 3))) { bytes.push(parseInt(s.slice(i + 1, i + 3), 16)); i += 2; }
    else bytes.push(s.charCodeAt(i) & 0xff);
  }
  try { return new TextDecoder(/8859|latin|1252/i.test(charset) ? "windows-1252" : "utf-8").decode(new Uint8Array(bytes)); } catch { return s; }
}

/** Where the ":" between a property's name/params and its value is (params can hold quoted ":"). */
function colonAt(line: string): number {
  let q = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') q = !q;
    else if (line[i] === ":" && !q) return i;
  }
  return -1;
}

export function fromVCard(text: string): { fields: CardFields; linkedin: string } {
  const f = empty();
  let linkedin = "";
  const src = text.replace(/\r\n?/g, "\n");
  const card = src.slice(0, (src.search(/\nEND:VCARD/i) + 1 || src.length + 1) - 1); // first card only
  // Long lines are folded (a line starting with a space continues the one before); 2.1 soft breaks end in "=".
  const lines = card.replace(/=\n/g, "").replace(/\n[ \t]/g, "").split("\n");
  const phones: { n: string; type: string }[] = [];
  const emails: { e: string; type: string }[] = [];
  const urls: string[] = [];
  let fn = "", role = "", label = "";
  for (const line of lines) {
    const i = colonAt(line);
    if (i < 0) continue;
    const head = line.slice(0, i).toUpperCase();
    let value = line.slice(i + 1);
    const name = head.split(";")[0].replace(/^[A-Z0-9-]+\./, "");
    const params = head.slice(head.split(";")[0].length);
    if (/QUOTED-PRINTABLE/.test(params)) value = quotedPrintable(value, params.match(/CHARSET=([^;:]+)/)?.[1] ?? "utf-8");
    if (/ENCODING=(B|BASE64)/.test(params)) continue; // photos, logos
    switch (name) {
      case "N": {
        const [last, first, middle] = splitSemi(value).map(unescape);
        f.last_name = last ?? "";
        f.first_name = [first, middle].filter(Boolean).join(" ");
        break;
      }
      case "FN": fn = unescape(value); break;
      case "ORG": f.company = unescape(splitSemi(value)[0] ?? ""); break;
      case "TITLE": f.job_title = unescape(value); break;
      case "ROLE": role = unescape(value); break;
      case "EMAIL": { const e = unescape(value).replace(/^mailto:/i, "").toLowerCase(); if (/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(e)) emails.push({ e, type: params }); break; }
      case "TEL": { const n = unescape(value).replace(/^tel:/i, "").trim(); if (n.replace(/\D/g, "").length >= 7) phones.push({ n, type: params }); break; }
      case "URL": case "X-SOCIALPROFILE": case "X-LINKEDIN": case "IMPP": {
        const u = unescape(value).replace(/^x-apple:/i, "");
        if (isLinkedIn(u) || /LINKEDIN/.test(params) || name === "X-LINKEDIN") { if (!linkedin && /linkedin|lnkd/i.test(u)) linkedin = cleanLinkedIn(u); }
        else if (name === "URL") urls.push(u);
        break;
      }
      case "ADR": {
        // post box;extended;street;city;region;zip;country
        const p = splitSemi(value).map(unescape);
        const street = [p[2], p[1]].filter(Boolean).join(", ");
        setAddress(f, street, p[3] ?? "", p[4] ?? "", p[5] ?? "", p[6] ?? "");
        break;
      }
      case "LABEL": label ||= unescape(value); break;
      case "NOTE": if (value.trim()) f.rest.push(unescape(value)); break;
    }
  }
  if (!f.first_name && !f.last_name && fn) {
    const parts = fn.split(/\s+/);
    f.last_name = parts.length > 1 ? parts.pop()! : "";
    f.first_name = parts.join(" ");
  }
  if (!f.job_title && role) f.job_title = role;
  if (!f.street && !f.city && label) f.rest.push(label);
  // Work email first; a home one only when there is nothing else.
  f.email = (emails.find((e) => /WORK|PREF/.test(e.type) && !/HOME/.test(e.type)) ?? emails.find((e) => !/HOME/.test(e.type)) ?? emails[0])?.e ?? "";
  for (const p of phones) {
    if (/CELL|MOBILE|IPHONE/.test(p.type)) { if (!f.mobile) f.mobile = p.n; else f.rest.push(`Tel ${p.n}`); }
    else if (/FAX/.test(p.type)) f.fax ||= p.n;
    else if (/PAGER/.test(p.type)) continue;
    else if (!f.phone) f.phone = p.n;
    else if (!f.mobile && !/WORK|MAIN/.test(p.type)) f.mobile = p.n;
    else f.rest.push(`Tel ${p.n}`);
  }
  // The website: the first link that is not social media or a card service.
  for (const u of urls) {
    if (!f.website && !isSocial(u) && !cardService(/^https?:/i.test(u) ? u : `https://${u}`)) f.website = u;
    else f.rest.push(u);
  }
  return { fields: f, linkedin };
}

/* ---------- MECARD / BIZCARD ---------- */

function keyValues(body: string): [string, string][] {
  const out: [string, string][] = [];
  for (const part of splitSemi(body)) {
    const i = part.indexOf(":");
    if (i > 0) out.push([part.slice(0, i).trim().toUpperCase(), part.slice(i + 1)]);
  }
  return out;
}

/** A one-line address "12 Main St, Springfield, IL 62701, USA". */
function freeAddress(f: CardFields, a: string) {
  const parts = a.split(",").map((s) => s.trim()).filter(Boolean);
  if (parts.length >= 5) return setAddress(f, parts[2] || parts[0], parts[3] ?? "", parts[4] ?? "", parts[5] ?? "", parts[6] ?? ""); // MECARD: po,ext,street,city,region,zip,country
  const m = a.match(/^(.*?),\s*([^,]+?),\s*([A-Za-z .]{2,20})\s+(\d{5})(?:-\d{4})?(?:,\s*(.+))?$/);
  if (m && usState(m[3])) return setAddress(f, m[1], m[2], m[3], m[4], m[5] ?? "");
  f.rest.push(a);
}

/** MECARD:N:Rossi,Anna;TEL:+1...;EMAIL:a@b.com;ORG:...;URL:...;ADR:...;; */
function fromMeCard(text: string): { fields: CardFields; linkedin: string } {
  const f = empty();
  let linkedin = "";
  for (const [key, v] of keyValues(text.replace(/^MECARD:/i, ""))) {
    const value = unescape(v);
    if (!value) continue;
    if (key === "N") {
      const [last, first] = value.split(",").map((s) => s.trim());
      if (first !== undefined) { f.last_name = last; f.first_name = first; }
      else { const w = last.split(/\s+/); f.last_name = w.length > 1 ? w.pop()! : ""; f.first_name = w.join(" "); }
    } else if (key === "TEL") { if (!f.phone) f.phone = value; else if (!f.mobile) f.mobile = value; else f.rest.push(`Tel ${value}`); }
    else if (key === "EMAIL") f.email ||= value.toLowerCase();
    else if (key === "ORG") f.company = value;
    else if (key === "TITLE") f.job_title = value;
    else if (key === "URL") { if (isLinkedIn(value)) linkedin ||= cleanLinkedIn(value); else if (!f.website && !isSocial(value)) f.website = value; else f.rest.push(value); }
    else if (key === "ADR") freeAddress(f, value);
    else if (key === "NOTE") f.rest.push(value);
  }
  return { fields: f, linkedin };
}

/** BIZCARD:N:Sean;X:Owen;T:Buyer;C:Acme;A:1 Main St, Albany, NY 12207;B:+1...;M:+1...;E:s@acme.com;; */
function fromBizCard(text: string): { fields: CardFields; linkedin: string } {
  const f = empty();
  for (const [key, v] of keyValues(text.replace(/^BIZCARD:/i, ""))) {
    const value = unescape(v);
    if (!value) continue;
    if (key === "N") f.first_name = value;
    else if (key === "X") f.last_name = value;
    else if (key === "T") f.job_title = value;
    else if (key === "C") f.company = value;
    else if (key === "A") freeAddress(f, value);
    else if (key === "B") f.phone ||= value;
    else if (key === "M") f.mobile ||= value;
    else if (key === "F") f.fax ||= value;
    else if (key === "E") f.email ||= value.toLowerCase();
  }
  return { fields: f, linkedin: "" };
}

/* ---------- The QR code ---------- */

export function parseQr(text: string): QrResult {
  const raw = text.replace(/^﻿/, "").trim();
  if (/^BEGIN:VCARD/i.test(raw)) { const { fields, linkedin } = fromVCard(raw); return result("contact", raw, { fields, linkedin }); }
  if (/^MECARD:/i.test(raw)) { const { fields, linkedin } = fromMeCard(raw); return result("contact", raw, { fields, linkedin }); }
  if (/^BIZCARD:/i.test(raw)) return result("contact", raw, { fields: fromBizCard(raw).fields });
  if (/^(mailto:|MATMSG:TO:)/i.test(raw)) {
    let email = raw.replace(/^(mailto:|MATMSG:TO:)/i, "").split(/[?;]/)[0];
    try { email = decodeURIComponent(email); } catch {}
    return result("email", raw, { fields: { ...empty(), email: email.trim().toLowerCase() } });
  }
  if (/^tel:/i.test(raw)) return result("phone", raw, { fields: { ...empty(), phone: raw.slice(4).trim() } });
  // A link (with or without https://).
  if (/^(https?:\/\/|www\.)\S+$/i.test(raw) || /^(?:[a-z0-9-]+\.)+[a-z]{2,}\/\S*$/i.test(raw)) {
    const url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    if (isLinkedIn(url)) {
      const linkedin = cleanLinkedIn(url);
      const name = nameFromLinkedIn(url);
      const company = companyFromLinkedIn(url);
      return result("linkedin", raw, { url: linkedin, linkedin, suggest: { ...(name ?? {}), ...(company ? { company } : {}) } });
    }
    // WhatsApp: wa.me/12125551234 or api.whatsapp.com/send?phone=...
    const wa = url.match(/^https?:\/\/(?:wa\.me\/|(?:api|web)\.whatsapp\.com\/send\/?\?phone=)\+?(\d{7,15})/i);
    if (wa) return result("phone", raw, { fields: { ...empty(), mobile: `+${wa[1]}` }, url });
    let path = "";
    try { path = new URL(url).pathname; } catch {}
    if (/\.vcf$/i.test(path)) return result("vcf-link", raw, { url });
    const service = cardService(url);
    if (service) return result("card-link", raw, { url, service });
    const site = profileSite(url);
    if (site && path && path !== "/") return result("profile", raw, { url, service: site, suggest: { ...(nameFromXing(url) ?? {}) } });
    // A plain home page ("https://www.acme.com"): offered as the company website, to confirm.
    const home = !path || path === "/";
    return result("link", raw, { url, suggest: home && !isSocial(url) ? { website: url.replace(/^https?:\/\//i, "").replace(/\/$/, "") } : {} });
  }
  // Several lines of plain text, or text with an email: read like a printed card. The card reader
  // flags anything it is unsure of, so nothing is guessed. Badge text split by | ^ or tabs too.
  if (/[\n|^\t]/.test(raw) || /@/.test(raw)) {
    const lines = raw.replace(/[|^\t]+/g, "\n");
    const fields = parseCard(lines);
    if (fields.first_name || fields.last_name || fields.email || fields.phone || fields.mobile) {
      const link = raw.match(/https?:\/\/\S+/)?.[0] ?? "";
      const li = raw.match(/(?:https?:\/\/)?(?:[a-z]{2,3}\.)?(?:www\.)?linkedin\.com\/in\/[^\s/?#]+/i)?.[0] ?? "";
      return result("text", raw, { fields, url: link, linkedin: li ? cleanLinkedIn(li) : "" });
    }
  }
  return result("code", raw);
}

/** Did the code give us someone to save (a name, or a way to reach them)? */
export const hasPerson = (f: CardFields) => !!(f.first_name || f.last_name || f.email || f.phone || f.mobile);
