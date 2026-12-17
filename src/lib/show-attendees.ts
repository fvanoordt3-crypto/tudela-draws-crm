// A trade show's attendee list (the organizer's Excel) turned into rows we can match against our own
// contacts and companies. The file can have any columns: we reuse the importer's column guesser.
import { rowToDraft, isEmptyRow } from "./import-pipeline";
import type { ImportField } from "./column-mapping";
import { ContactIndex, companySimilarity, type MatchableContact } from "./dedupe";
import { normalizeDomain } from "./normalize";
import { fold } from "./picklists";
import { isFreeMail } from "./card-parse";

export interface AttendeeDraft {
  key: string;
  first_name: string;
  last_name: string;
  job_title: string | null;
  company_name: string | null;
  company_key: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
  city: string | null;
  province: string | null;
  extra: Record<string, string>;
}

/** The only fields a show list needs; everything else the file has is kept as "extra". */
export const ATTENDEE_FIELDS: ImportField[] = ["first_name", "last_name", "full_name", "job_title", "company_name", "email", "phone", "mobile", "website", "city", "province", "channel", "custom", "ignore"];

/** One key per person (email, else name + company) or per company, so a re-upload never doubles anyone. */
export function attendeeKey(d: { email: string | null; first_name: string; last_name: string; company_key: string | null }): string {
  if (d.email) return `e:${d.email.toLowerCase()}`;
  const name = fold(`${d.first_name} ${d.last_name}`).replace(/\s+/g, " ").trim();
  if (name) return `n:${name}|${d.company_key ?? ""}`;
  return `c:${d.company_key ?? ""}`;
}

export function buildAttendees(headers: string[], rows: unknown[][], mapping: ImportField[]): { drafts: AttendeeDraft[]; empty: number; duplicates: number } {
  const seen = new Map<string, AttendeeDraft>();
  let empty = 0, duplicates = 0;
  rows.forEach((row, i) => {
    if (isEmptyRow(row)) { empty++; return; }
    const d = rowToDraft(row, headers, mapping, i + 2);
    if (!d.first_name && !d.last_name && !d.company_name && !d.email) { empty++; return; }
    const extra: Record<string, string> = {};
    if (d.channel) extra.Type = d.channel;
    for (const [k, v] of Object.entries(d.custom)) if (v && !k.endsWith("_original") && k !== "other_emails") extra[k] = String(v).slice(0, 300);
    const a: AttendeeDraft = {
      key: "", first_name: d.first_name, last_name: d.last_name, job_title: d.job_title, company_name: d.company_name, company_key: d.company_key,
      email: d.email, phone: d.mobile ?? d.phone, website: d.website, city: d.city, province: d.province, extra,
    };
    a.key = attendeeKey(a);
    const prev = seen.get(a.key);
    if (prev) {
      duplicates++;
      // Fill the gaps of the first copy from the second, never overwrite.
      for (const f of ["job_title", "company_name", "company_key", "email", "phone", "website", "city", "province"] as const) if (!prev[f] && a[f]) (prev[f] as string | null) = a[f];
      return;
    }
    seen.set(a.key, a);
  });
  return { drafts: Array.from(seen.values()), empty, duplicates };
}

export interface CrmContact extends MatchableContact {
  id: string;
  owner_id: string;
  company_id: string | null;
}
export interface CrmCompany { id: string; name: string; key: string; domain: string | null }

export type MatchKind = "contact" | "possible" | "company" | "new";
export interface AttendeeMatch { key: string; kind: MatchKind; contactId: string | null; companyId: string | null; reasons: string[] }

const domainOf = (a: AttendeeDraft) => {
  const fromSite = a.website ? normalizeDomain(a.website) : "";
  if (fromSite.includes(".")) return fromSite;
  const m = a.email?.split("@")[1]?.toLowerCase();
  return m && !isFreeMail(m) ? m : "";
};

/** Match every attendee: same person (email, phone, name + company), else a company we know, else new. */
export function matchAttendees(drafts: AttendeeDraft[], contacts: CrmContact[], companies: CrmCompany[]): AttendeeMatch[] {
  const idx = new ContactIndex<CrmContact>(contacts);
  const byKey = new Map<string, CrmCompany>();
  const byDomain = new Map<string, CrmCompany>();
  const block = new Map<string, CrmCompany[]>();
  for (const c of companies) {
    if (c.key && !byKey.has(c.key)) byKey.set(c.key, c);
    if (c.domain) byDomain.set(c.domain.toLowerCase().replace(/^www\./, ""), c);
    const b = c.key.slice(0, 3);
    if (b) (block.get(b) ?? block.set(b, []).get(b)!).push(c);
  }
  const findCompany = (a: AttendeeDraft): { c: CrmCompany; why: string } | null => {
    const dom = domainOf(a).replace(/^www\./, "");
    if (dom && byDomain.has(dom)) return { c: byDomain.get(dom)!, why: "domain" };
    if (!a.company_key) return null;
    const exact = byKey.get(a.company_key);
    if (exact) return { c: exact, why: "company" };
    let best: CrmCompany | null = null, score = 0;
    for (const c of block.get(a.company_key.slice(0, 3)) ?? []) {
      const s = companySimilarity(a.company_key, c.key);
      if (s > score) { best = c; score = s; }
    }
    return best && score >= 0.93 ? { c: best, why: "similar_company" } : null;
  };
  return drafts.map((a) => {
    const base = { key: a.key, contactId: null, companyId: null, reasons: [] as string[] };
    if (a.first_name || a.last_name || a.email) {
      const m = idx.find({ first_name: a.first_name, last_name: a.last_name, email: a.email, phone: a.phone, company_key: a.company_key });
      if (m.kind !== "none" && m.match) return { ...base, kind: (m.kind === "sure" ? "contact" : "possible") as MatchKind, contactId: m.match.id, companyId: m.match.company_id, reasons: m.reasons };
    }
    const co = findCompany(a);
    if (co) return { ...base, kind: "company" as MatchKind, companyId: co.c.id, reasons: [co.why] };
    return { ...base, kind: "new" as MatchKind };
  });
}

