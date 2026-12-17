// The spreadsheet import pipeline, as pure functions:
//   rows + mapping -> cleaned drafts (with issues) -> review buckets against the CRM.
// The server action feeds it the existing contacts and email check results;
// nothing is written to the database here.

import type { ImportField } from "./column-mapping";
import { ContactIndex, type MatchableContact } from "./dedupe";
import type { EmailCheck } from "./email-check";
import {
  clean,
  companyKey,
  normalizeCompanyName,
  normalizeDate,
  normalizeDomain,
  normalizeEmails,
  normalizeLinkedIn,
  normalizePhone,
  normalizeProvince,
  normalizeVat,
  properCase,
  splitFullName,
  splitTags,
} from "./normalize";
import { ACTIVITY_TYPES, BUYING_ROLES, CHANNELS, CONTACT_STATUSES, LEAD_SOURCES, RELATIONSHIPS, fold, label, matchPicklist } from "./picklists";

/** A follow-up date this far in the past is a stale to-do: keep the text, drop the date (it would flood My Day). */
export const STALE_DEADLINE_DAYS = 60;

export interface Issue {
  field: string;
  code:
    | "missing_name"
    | "no_contact_method"
    | "bad_phone"
    | "bad_vat"
    | "unknown_value"
    | "bad_date"
    | "bad_province"
    | "duplicate_in_file"
    | "extra_emails"
    | "read_unsure";
  value?: string;
  severity: "error" | "warning";
}

export interface ContactDraft {
  row: number; // 1-based row number in the file (header = row 1)
  crm_id: string | null;
  first_name: string;
  last_name: string;
  email: string | null;
  email_personal: string | null;
  phone: string | null;
  mobile: string | null;
  linkedin_url: string | null;
  job_title: string | null;
  company_name: string | null;
  company_key: string | null;
  vat_number: string | null;
  website: string | null;
  channel: string | null;
  status: string | null;
  relationship: string | null;
  buying_role: string | null;
  address: string | null;
  city: string | null;
  province: string | null;
  country: string | null;
  lead_source: string | null;
  tags: string[];
  last_contacted_at: string | null;
  /** How the last contact happened (call, visit, email...): becomes a logged activity on that date. */
  last_contact_type: string | null;
  next_step: string | null;
  next_step_at: string | null;
  notes: string | null;
  custom: Record<string, string>;
  issues: Issue[];
}

/** Contact fields that an import may write, in display order. */
export const CONTACT_FIELDS = [
  "first_name", "last_name", "email", "email_personal", "phone", "mobile", "linkedin_url", "job_title",
  "channel", "status", "relationship", "buying_role", "city", "province", "lead_source", "next_step", "next_step_at",
  "last_contacted_at",
] as const;
export type ContactField = (typeof CONTACT_FIELDS)[number];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const orNull = (s: string) => (s ? s : null);

export function rowToDraft(row: unknown[], headers: string[], mapping: ImportField[], rowNumber: number): ContactDraft {
  const d: ContactDraft = {
    row: rowNumber, crm_id: null, first_name: "", last_name: "", email: null, email_personal: null, phone: null,
    mobile: null, linkedin_url: null, job_title: null, company_name: null, company_key: null, vat_number: null,
    website: null, channel: null, status: null, relationship: null, buying_role: null, address: null, city: null,
    province: null, country: null, lead_source: null, tags: [], last_contacted_at: null, last_contact_type: null, next_step: null,
    next_step_at: null, notes: null, custom: {}, issues: [],
  };
  const extraEmails: string[] = [];
  const notes: string[] = [];

  mapping.forEach((field, i) => {
    const raw = row[i];
    const v = clean(raw);
    if (!v || field === "ignore") return;
    switch (field) {
      case "crm_id":
        if (UUID_RE.test(v)) d.crm_id = v.toLowerCase();
        break;
      case "first_name":
        d.first_name = properCase(v);
        break;
      case "last_name":
        d.last_name = properCase(v);
        break;
      case "full_name": {
        const { first, last } = splitFullName(v);
        if (!d.first_name) d.first_name = first;
        if (!d.last_name) d.last_name = last;
        break;
      }
      case "email":
      case "email_personal": {
        const { primary, extra } = normalizeEmails(v);
        if (field === "email") d.email = orNull(primary);
        else d.email_personal = orNull(primary);
        extraEmails.push(...extra);
        break;
      }
      case "phone":
      case "mobile": {
        const p = normalizePhone(raw);
        // Never guess: a number that can't be read as a phone stays out of the field, kept aside to check.
        if (!p.ok) { d.issues.push({ field, code: "bad_phone", value: v, severity: "warning" }); d.custom[`${field}_original`] = v; break; }
        // A mobile number typed in the phone column (3xx) goes to mobile when that is empty.
        if (field === "phone" && /^\+393\d{8,9}$/.test(p.value) && !d.mobile) d.mobile = p.value;
        else d[field] = orNull(p.value);
        break;
      }
      case "linkedin_url":
        d.linkedin_url = orNull(normalizeLinkedIn(v));
        break;
      case "job_title":
        d.job_title = v;
        break;
      case "company_name":
        d.company_name = normalizeCompanyName(v);
        d.company_key = orNull(companyKey(v));
        break;
      case "vat_number": {
        const vat = normalizeVat(raw);
        if (!vat.ok) d.issues.push({ field, code: "bad_vat", value: v, severity: "warning" });
        d.vat_number = orNull(vat.value);
        break;
      }
      case "website":
        d.website = orNull(normalizeDomain(v));
        break;
      case "status": {
        const m = matchPicklist(CONTACT_STATUSES, v);
        if (m) d.status = m;
        else {
          // "Broker" or "Distributor" in a status column is a kind of business, not a status.
          const asChannel = matchPicklist(CHANNELS, v);
          if (asChannel) {
            if (!d.channel) d.channel = asChannel;
            d.tags.push(fold(v));
          } else {
            d.issues.push({ field, code: "unknown_value", value: v, severity: "warning" });
            d.custom.status_original = v;
          }
        }
        break;
      }
      case "lead_source": {
        // Keep the exact show or person ("Pizza Expo 2026") next to the standard source.
        const m = matchPicklist(LEAD_SOURCES, v);
        d.lead_source = m ?? "other";
        if (!m || fold(v) !== fold(label(LEAD_SOURCES, m, "en"))) d.custom.lead_source_detail = v;
        break;
      }
      case "last_contact_type": {
        const m = matchPicklist(ACTIVITY_TYPES, v);
        if (m) d.last_contact_type = m;
        else {
          d.last_contact_type = "note";
          d.custom.last_contact_type_original = v;
        }
        break;
      }
      case "channel":
      case "relationship":
      case "buying_role": {
        const list = { channel: CHANNELS, relationship: RELATIONSHIPS, buying_role: BUYING_ROLES }[field];
        const m = matchPicklist(list, v);
        if (m) d[field] = m;
        else {
          d.issues.push({ field, code: "unknown_value", value: v, severity: "warning" });
          d.custom[`${field}_original`] = v; // keep what the rep wrote
        }
        break;
      }
      case "address":
        d.address = v;
        break;
      case "city":
        d.city = properCase(v);
        break;
      case "province": {
        const p = normalizeProvince(v);
        if (p) d.province = p;
        else d.issues.push({ field, code: "bad_province", value: v, severity: "warning" });
        break;
      }
      case "country":
        d.country = v.length === 2 ? v.toUpperCase() : properCase(v);
        break;
      case "tags":
        d.tags.push(...splitTags(v));
        break;
      case "last_contacted_at":
      case "next_step_at": {
        const date = normalizeDate(raw);
        if (date) d[field] = date;
        else d.issues.push({ field, code: "bad_date", value: v, severity: "warning" });
        break;
      }
      case "next_step":
        d.next_step = v;
        break;
      case "notes":
        notes.push(v);
        break;
      case "custom":
        d.custom[headers[i] || `column_${i + 1}`] = v;
        break;
      case "review_note":
        d.custom.review_note = v;
        d.issues.push({ field: "row", code: "read_unsure", value: v, severity: "warning" });
        break;
    }
  });

  if (d.notes === null && notes.length) d.notes = notes.join("\n");
  if (d.next_step_at && Date.parse(d.next_step_at) < Date.now() - STALE_DEADLINE_DAYS * 86400000) {
    d.custom.next_step_original_date = d.next_step_at;
    d.next_step_at = null;
  }
  d.tags = Array.from(new Set(d.tags));
  if (!d.email_personal && extraEmails.length) d.email_personal = extraEmails.shift()!;
  if (extraEmails.length) {
    d.custom.other_emails = extraEmails.join(", ");
    d.issues.push({ field: "email", code: "extra_emails", value: extraEmails.join(", "), severity: "warning" });
  }
  // A company name alone in the name column ("Ristorante Da Mario") is common: keep it, but the person needs a name.
  if (!d.first_name && !d.last_name) d.issues.push({ field: "first_name", code: "missing_name", severity: "error" });
  if (!d.email && !d.email_personal && !d.phone && !d.mobile && !d.linkedin_url) {
    d.issues.push({ field: "email", code: "no_contact_method", severity: "warning" });
  }
  return d;
}

export function isEmptyRow(row: unknown[]): boolean {
  return row.every((c) => clean(c) === "");
}

// ---- Review buckets ---------------------------------------------------------

export interface ExistingContact extends MatchableContact {
  id: string;
  owner_id: string;
  owner_name?: string | null;
  company_id?: string | null;
  company_name?: string | null;
  [key: string]: unknown;
}

export type Bucket = "new" | "update" | "unchanged" | "possible" | "conflict" | "problem";

export interface FieldChange {
  field: ContactField;
  from: string | null;
  to: string;
  /** true when the CRM field is empty: safe to fill. false = would overwrite CRM data. */
  fill: boolean;
}

export interface ReviewRow {
  draft: ContactDraft;
  bucket: Bucket;
  matchId?: string;
  matchName?: string;
  matchOwnerId?: string;
  matchOwnerName?: string | null;
  reasons: string[];
  changes: FieldChange[];
  email?: EmailCheck;
  /** Default choice shown on the review screen. */
  include: boolean;
}

export interface ClassifyOptions {
  currentUserId: string;
  /** Managers and admins may update anyone's contacts; reps may not. */
  canEditOthers: boolean;
  emailChecks?: Map<string, EmailCheck>;
}

function diff(draft: ContactDraft, existing: ExistingContact): FieldChange[] {
  const changes: FieldChange[] = [];
  for (const f of CONTACT_FIELDS) {
    const to = draft[f];
    if (to == null || to === "") continue;
    const fromRaw = existing[f];
    const from = fromRaw == null || fromRaw === "" ? null : String(fromRaw);
    if (from !== null && from.toLowerCase() === String(to).toLowerCase()) continue;
    // Never downgrade a status picked in the CRM with an older spreadsheet value; propose it instead.
    changes.push({ field: f, from, to: String(to), fill: from === null });
  }
  return changes;
}

export function classify(drafts: ContactDraft[], existing: ExistingContact[], opts: ClassifyOptions): ReviewRow[] {
  const crm = new ContactIndex<ExistingContact>(existing);
  const inFile = new ContactIndex<MatchableContact & { id: string }>();

  return drafts.map((draft) => {
    const email = draft.email ? opts.emailChecks?.get(draft.email) : undefined;
    const base: ReviewRow = { draft, bucket: "new", reasons: [], changes: [], email, include: true };

    if (draft.issues.some((i) => i.severity === "error")) return { ...base, bucket: "problem", include: false };

    const probe: MatchableContact = { ...draft, id: draft.crm_id };
    const dup = inFile.find(probe);
    inFile.add({ ...probe, id: `row-${draft.row}` });
    if (dup.kind === "sure") {
      draft.issues.push({ field: "row", code: "duplicate_in_file", value: dup.match?.id?.replace("row-", ""), severity: "warning" });
      return { ...base, bucket: "problem", reasons: dup.reasons, include: false };
    }

    const m = crm.find(probe);
    if (m.kind === "none" || !m.match) return base;

    const match = m.match;
    const common = {
      matchId: match.id,
      matchName: `${match.first_name} ${match.last_name}`.trim(),
      matchOwnerId: match.owner_id,
      matchOwnerName: match.owner_name ?? null,
      reasons: m.reasons,
    };
    if (m.kind === "possible") return { ...base, ...common, bucket: "possible", changes: diff(draft, match), include: false };

    const changes = diff(draft, match);
    if (match.owner_id !== opts.currentUserId && !opts.canEditOthers) {
      // Same person, owned by another rep: keep one record, record that this rep knows them too.
      return { ...base, ...common, bucket: "conflict", changes, include: true };
    }
    if (changes.length === 0) return { ...base, ...common, bucket: "unchanged", include: false };
    return { ...base, ...common, bucket: "update", changes, include: true };
  });
}

export function summarize(rows: ReviewRow[]): Record<Bucket, number> {
  const s: Record<Bucket, number> = { new: 0, update: 0, unchanged: 0, possible: 0, conflict: 0, problem: 0 };
  rows.forEach((r) => s[r.bucket]++);
  return s;
}

/** Issues that mean a field was left empty because it could not be read for sure: the contact is flagged "check". */
const UNSURE = new Set(["bad_phone", "bad_province", "bad_date", "read_unsure"]);

/** What a person should check on an imported contact, by field (empty when nothing). */
export function checkFlags(d: ContactDraft, emailBad = false): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of d.issues) {
    if (!UNSURE.has(i.code)) continue;
    if (i.code === "read_unsure") { for (const part of String(i.value ?? "").split(/\s*;\s*/).filter(Boolean)) { const m = /^([^:]+):\s*(.*)$/.exec(part); out[m ? m[1].trim().toLowerCase().replace(/\s+/g, "_") : "row"] = m ? m[2] : part; } continue; }
    out[i.field] = `${i.code === "bad_phone" ? "not a phone number we can read" : i.code === "bad_province" ? "state not recognized" : "date not readable"} (read: ${i.value ?? ""})`;
  }
  if (emailBad && d.email) out.email = `not a valid email (read: ${d.email})`;
  return out;
}
