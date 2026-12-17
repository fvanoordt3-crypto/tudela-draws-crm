// Cleaning rules applied to every value that enters the CRM, whether typed in
// the app or imported from a spreadsheet. Pure functions: easy to test.

import { fold } from "./picklists";
import { PROVINCES } from "./provinces";

export function clean(v: unknown): string {
  if (v == null) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).replace(/\s+/g, " ").trim();
}

/** "MARIO ROSSI" -> "Mario Rossi", "d'angelo" -> "D'Angelo". Mixed case is kept as typed. */
export function properCase(raw: unknown): string {
  const s = clean(raw);
  if (!s) return "";
  const hasUpper = /[A-ZÀ-Ý]/.test(s);
  const hasLower = /[a-zß-ÿ]/.test(s);
  if (hasUpper && hasLower) return s;
  return s
    .toLowerCase()
    .replace(/(^|[\s'’\-.])([a-zà-ÿ])/g, (_m, sep: string, ch: string) => sep + ch.toUpperCase());
}

/** Split a single "name" cell. Handles "Rossi, Mario" and "Mario Rossi". */
export function splitFullName(raw: unknown): { first: string; last: string } {
  const s = clean(raw);
  if (!s) return { first: "", last: "" };
  if (s.includes(",")) {
    const [last, first] = s.split(",", 2).map((x) => properCase(x));
    return { first: first ?? "", last: last ?? "" };
  }
  const parts = properCase(s).split(" ");
  if (parts.length === 1) return { first: parts[0], last: "" };
  return { first: parts[0], last: parts.slice(1).join(" ") };
}

/** Lowercased primary email plus any extra addresses found in the same cell. */
export function normalizeEmails(raw: unknown): { primary: string; extra: string[] } {
  const s = clean(raw).toLowerCase().replace(/mailto:/g, "");
  if (!s) return { primary: "", extra: [] };
  const found = s.match(/[^\s,;/<>()"']+@[^\s,;/<>()"']+/g) ?? [];
  const uniq = Array.from(new Set(found.map((e) => e.replace(/[.]+$/, ""))));
  if (uniq.length === 0) return { primary: s, extra: [] }; // keep the bad value so it can be flagged
  return { primary: uniq[0], extra: uniq.slice(1) };
}

export interface PhoneResult {
  value: string; // E.164 when ok, otherwise the cleaned original
  ok: boolean;
}

/**
 * Normalize to international E.164 format. The team works in the US, so a
 * 10-digit number gets +1. Numbers written with 00 or + keep their country
 * (Italian suppliers, a Mexican customer).
 */
export function normalizePhone(raw: unknown, defaultCountry = "51"): PhoneResult {
  const s = clean(raw);
  if (!s) return { value: "", ok: true };
  // Excel sometimes turns phone numbers into floats like 2125551234.0
  const cleaned = s.replace(/\.0+$/, "").replace(/\s*(ext\.?|x)\s*\d+$/i, "");
  let digits = cleaned.replace(/[^\d+]/g, "");
  if (digits.startsWith("00")) digits = "+" + digits.slice(2);
  if (!digits.startsWith("+")) {
    const d = digits.replace(/\D/g, "");
    if (defaultCountry === "1" && d.length === 11 && d.startsWith("1")) digits = "+" + d;
    else if (defaultCountry === "1" && d.length === 10) digits = "+1" + d;
    else if (defaultCountry === "51" && /^51(9\d{8}|1\d{7}|[4-8]\d{7})$/.test(d)) digits = "+" + d; // already has Peru's 51
    else if (defaultCountry === "51" && /^0?1\d{7}$/.test(d)) digits = "+51" + d.replace(/^0/, ""); // Lima landline 01 + 7 digits
    else if (defaultCountry === "51" && /^0?[4-8]\d{7}$/.test(d)) digits = "+51" + d.replace(/^0/, ""); // other cities
    else if (/^39(3\d{8,9}|0\d{5,10})$/.test(d)) digits = "+" + d;
    else digits = "+" + defaultCountry + d;
  }
  const body = digits.slice(1).replace(/\D/g, "");
  const ok = body.startsWith("1") ? body.length === 11 : body.length >= 8 && body.length <= 15;
  return { value: ok ? "+" + body : cleaned, ok };
}

/** Show +51969552538 as +51 969 552 538 (Peru mobile), +12125551234 as (212) 555-1234; others stay in + format. */
export function formatPhone(e164: string | null | undefined): string {
  if (!e164) return "";
  const pe = e164.match(/^\+51(9\d{2})(\d{3})(\d{3})$/);
  if (pe) return `+51 ${pe[1]} ${pe[2]} ${pe[3]}`;
  const m = e164.match(/^\+1(\d{3})(\d{3})(\d{4})$/);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : e164;
}

/** Check digit test for an 11-digit Italian Partita IVA. */
export function isValidItalianVat(digits: string): boolean {
  if (!/^\d{11}$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    let n = Number(digits[i]);
    if (i % 2 === 1) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
  }
  return (10 - (sum % 10)) % 10 === Number(digits[10]);
}

export interface VatResult {
  value: string;
  ok: boolean;
}

export function normalizeVat(raw: unknown): VatResult {
  let s = clean(raw).toUpperCase().replace(/[\s.\-]/g, "");
  if (!s) return { value: "", ok: true };
  s = s.replace(/\.0+$/, "");
  const italian = s.startsWith("IT");
  if (italian) s = s.slice(2);
  // US Employer Identification Number (EIN): 9 digits, shown as 12-3456789.
  if (!italian && /^\d{9}$/.test(s)) return { value: `${s.slice(0, 2)}-${s.slice(2)}`, ok: true };
  if (/^\d+$/.test(s)) {
    // Excel drops leading zeros: restore them for Italian numbers.
    if (s.length === 10) s = s.padStart(11, "0");
    return { value: s, ok: isValidItalianVat(s) };
  }
  // Foreign VAT numbers (export customers): keep as typed, cannot verify here.
  return { value: s, ok: /^[A-Z]{2}[A-Z0-9]{2,13}$/.test(s) };
}

const LEGAL_FORMS = [
  "s r l s", "srls", "s r l", "srl", "s p a", "spa", "s n c", "snc", "s a s", "sas", "s a p a", "sapa",
  "soc coop", "societa cooperativa", "societa agricola", "soc agr", "s s", "ditta", "ltd", "gmbh", "sarl", "sa", "inc", "llc", "bv",
];

/** Matching key for a company name: no accents, no legal form, no punctuation. */
export function companyKey(raw: unknown): string {
  let s = " " + fold(clean(raw)) + " ";
  for (const f of LEGAL_FORMS) s = s.replace(new RegExp(` ${f} `, "g"), " ");
  return s.replace(/\s+/g, " ").trim();
}

/** Display form of a company name: tidy spacing, proper case if typed all caps or all lower. */
export function normalizeCompanyName(raw: unknown): string {
  const orig = clean(raw);
  // Short all-caps names are acronyms (GFI, HEB, UNFI): keep them.
  if (/^[A-Z0-9&]{2,4}$/.test(orig)) return orig;
  let s = properCase(raw);
  // In an all-caps name, short words without vowels are acronyms too ("PFG DFW").
  if (orig === orig.toUpperCase()) {
    const words = orig.split(/\s+/);
    s = s.split(/\s+/).map((w, i) => (/^[BCDFGHJKLMNPQRSTVWXZ&]{2,4}$/.test(words[i] ?? "") ? words[i] : w)).join(" ");
  }
  // keep legal forms readable: "Srl" -> "S.r.l." is a matter of taste; we just upper-case them.
  return s.replace(/\b(Srl|Srls|Spa|Snc|Sas)\b/g, (m) => m.toUpperCase());
}

export function normalizeDomain(raw: unknown): string {
  let s = clean(raw).toLowerCase();
  if (!s) return "";
  if (s.includes("@")) s = s.split("@").pop() ?? "";
  s = s.trim().replace(/^(https?|ftp)?:?\/\/+/, "").replace(/^https?:/, "");
  // "www." and its scanner slips ("ww.", "wwww.", "www,") when a real domain follows.
  const rest = s.replace(/^w{1,4}[.,]/, "");
  if (rest !== s && /[.,]/.test(rest.split(/[/?#:\s]/)[0])) s = rest;
  s = s.split(/[/?#:\s]/)[0].replace(/,/g, ".").replace(/\.{2,}/g, ".").replace(/^\.|\.$/g, "");
  return s;
}

/**
 * Whatever a rep types or a card gives for a website, as "www.example.com":
 * "medicus.com.ar", "https://Medicus.com.ar/", "ww.medicus.com.ar", "http//x.com" all work.
 * Gives "" when there is no real domain in it (no dot), never an invented one.
 */
export function tidyWebsite(raw: unknown): string {
  const d = normalizeDomain(raw);
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(d) ? `www.${d}` : "";
}

export function normalizeLinkedIn(raw: unknown): string {
  const s = clean(raw);
  if (!s) return "";
  const m = s.match(/linkedin\.com\/(in|company)\/([^/?#\s]+)/i);
  if (!m) return s;
  return `https://www.linkedin.com/${m[1].toLowerCase()}/${decodeURIComponent(m[2]).toLowerCase()}`;
}

/** US state: "tx", "(TX)", "Texas", "T.X." -> "TX". Returns null when unknown. */
export function normalizeProvince(raw: unknown): string | null {
  const s = clean(raw).replace(/[().]/g, "");
  if (!s) return null;
  const up = s.toUpperCase();
  if (/^[A-Z]{2}$/.test(up) && PROVINCES.some((p) => p.code === up)) return up;
  const f = fold(s).replace(/^state of /, "");
  const hit = PROVINCES.find((p) => fold(p.name) === f);
  if (hit) return hit.code;
  // One typo in a long state name ("Tennesse", "Lousiana").
  if (f.length >= 6) {
    const near = PROVINCES.filter((p) => editDistance(fold(p.name), f) <= 1);
    if (near.length === 1) return near[0].code;
  }
  return null;
}

/** Parse dates as reps type them: 12/31/2025 (US order), 2025-12-31, Excel serial numbers. */
export function normalizeDate(raw: unknown): string | null {
  if (raw == null || raw === "") return null;
  if (raw instanceof Date && !isNaN(raw.getTime())) return raw.toISOString().slice(0, 10);
  const s = clean(raw);
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    const d = new Date(Date.UTC(1899, 11, 30) + Number(s) * 86400000);
    return d.toISOString().slice(0, 10);
  }
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})$/);
  if (m) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    // US order month/day/year; when the first number cannot be a month (31/12/2025) read it day first.
    return +m[1] > 12 ? iso(y, +m[2], +m[1]) : iso(y, +m[1], +m[2]);
  }
  return null;
}

function iso(y: number, mo: number, d: number): string | null {
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCMonth() !== mo - 1) return null;
  return dt.toISOString().slice(0, 10);
}

export function splitTags(raw: unknown): string[] {
  const s = clean(raw);
  if (!s) return [];
  return Array.from(new Set(s.split(/[,;|]/).map((t) => t.trim()).filter(Boolean)));
}

/** Levenshtein distance, for short strings. */
export function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
