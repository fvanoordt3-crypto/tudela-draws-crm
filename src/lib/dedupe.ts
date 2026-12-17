// Duplicate detection across all reps.
// Sure match   = same CRM ID, email, phone/mobile or LinkedIn URL -> safe to treat as the same person.
// Possible     = very similar name at a similar company -> a person decides, never auto-merged.

import { fold } from "./picklists";

export interface MatchableContact {
  id?: string | null;
  first_name: string;
  last_name: string;
  email?: string | null;
  email_personal?: string | null;
  phone?: string | null;
  mobile?: string | null;
  linkedin_url?: string | null;
  company_key?: string | null;
  owner_id?: string | null;
}

export type MatchKind = "sure" | "possible" | "none";

export interface MatchResult<T extends MatchableContact = MatchableContact> {
  kind: MatchKind;
  match?: T;
  /** Why we think it is the same person, e.g. ["email"] or ["name", "company"]. */
  reasons: string[];
  score: number;
}

/** Jaro-Winkler similarity, 0..1. Good for short strings such as names. */
export function jaroWinkler(a: string, b: string): number {
  if (a === b) return a.length ? 1 : 0;
  if (!a.length || !b.length) return 0;
  const range = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const aM = new Array(a.length).fill(false);
  const bM = new Array(b.length).fill(false);
  let matches = 0;
  for (let i = 0; i < a.length; i++) {
    const lo = Math.max(0, i - range), hi = Math.min(i + range + 1, b.length);
    for (let j = lo; j < hi; j++) {
      if (bM[j] || a[i] !== b[j]) continue;
      aM[i] = bM[j] = true;
      matches++;
      break;
    }
  }
  if (!matches) return 0;
  let t = 0, k = 0;
  for (let i = 0; i < a.length; i++) {
    if (!aM[i]) continue;
    while (!bM[k]) k++;
    if (a[i] !== b[k]) t++;
    k++;
  }
  const jaro = (matches / a.length + matches / b.length + (matches - t / 2) / matches) / 3;
  let prefix = 0;
  while (prefix < 4 && a[prefix] === b[prefix]) prefix++;
  return jaro + prefix * 0.1 * (1 - jaro);
}

export function nameKey(first: string, last: string): string {
  return fold(`${first} ${last}`);
}

/** Name similarity that tolerates initials ("F. Venord") and swapped order ("Venord Franco"). */
export function nameSimilarity(a: MatchableContact, b: MatchableContact): number {
  const af = fold(a.first_name), al = fold(a.last_name), bf = fold(b.first_name), bl = fold(b.last_name);
  if (!al && !bl) return jaroWinkler(af, bf);
  const direct = (jaroWinkler(af, bf) + 2 * jaroWinkler(al, bl)) / 3;
  const swapped = (jaroWinkler(af, bl) + 2 * jaroWinkler(al, bf)) / 3;
  let best = Math.max(direct, swapped);
  // Initial: "f" vs "franco" with the same surname
  const initialA = af.replace(/\s/g, "").length === 1, initialB = bf.replace(/\s/g, "").length === 1;
  if ((initialA || initialB) && af[0] && af[0] === bf[0]) best = Math.max(best, (0.9 + 2 * jaroWinkler(al, bl)) / 3);
  return best;
}

export function companySimilarity(a?: string | null, b?: string | null): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length >= 4 && b.length >= 4 && (a.includes(b) || b.includes(a))) return 0.95;
  return jaroWinkler(a, b);
}

function phones(c: MatchableContact): string[] {
  return [c.phone, c.mobile].filter((p): p is string => !!p && p.replace(/\D/g, "").length >= 8);
}

const ROLE_INBOX = /^(sales|info|office|orders?|order|admin|contact|hello|team|support|purchasing|buyers?|accounting|ap|ar|customerservice|service|marketing|ordini|vendite|amministrazione)$/;
/** Shared team mailbox such as sales@company.com. */
export function isRoleInbox(email: string): boolean {
  return ROLE_INBOX.test(email.split("@")[0]?.toLowerCase() ?? "");
}

function emails(c: MatchableContact): string[] {
  return [c.email, c.email_personal].filter((e): e is string => !!e && e.includes("@")).map((e) => e.toLowerCase());
}

/** Index of existing contacts for fast exact lookups. Build once per import. */
export class ContactIndex<T extends MatchableContact> {
  private byId = new Map<string, T>();
  private byEmail = new Map<string, T>();
  private byPhone = new Map<string, T>();
  private byLinkedIn = new Map<string, T>();
  private bySurname = new Map<string, T[]>();

  constructor(items: T[] = []) {
    items.forEach((i) => this.add(i));
  }

  add(c: T) {
    if (c.id) this.byId.set(c.id, c);
    emails(c).forEach((e) => this.byEmail.set(e, c));
    phones(c).forEach((p) => this.byPhone.set(p, c));
    if (c.linkedin_url) this.byLinkedIn.set(c.linkedin_url.toLowerCase(), c);
    // Block on the first 3 letters of the surname (and of the first name, for swapped order).
    for (const k of new Set([fold(c.last_name).slice(0, 3), fold(c.first_name).slice(0, 3)])) {
      if (!k) continue;
      const list = this.bySurname.get(k) ?? [];
      list.push(c);
      this.bySurname.set(k, list);
    }
  }

  find(c: MatchableContact): MatchResult<T> {
    if (c.id && this.byId.has(c.id)) return { kind: "sure", match: this.byId.get(c.id), reasons: ["crm_id"], score: 1 };
    for (const e of emails(c)) {
      const m = this.byEmail.get(e);
      // A shared team inbox (sales@, info@) is not proof either: different names = different people.
      if (m && isRoleInbox(e) && nameSimilarity(c, m) < 0.75) continue;
      if (m) return { kind: "sure", match: m, reasons: ["email"], score: 1 };
    }
    for (const p of phones(c)) {
      const m = this.byPhone.get(p);
      // A shared switchboard number is not proof: also require a similar name.
      // Two different personal emails on one office number are two people (Martin and Shoraya Prieto).
      const ea = emails(c), eb = m ? emails(m) : [];
      const differentPeople = ea.length > 0 && eb.length > 0 && !ea.some((x) => eb.includes(x)) && !ea.concat(eb).some(isRoleInbox);
      if (m && !differentPeople && nameSimilarity(c, m) >= 0.75) return { kind: "sure", match: m, reasons: ["phone"], score: 1 };
    }
    if (c.linkedin_url) {
      const m = this.byLinkedIn.get(c.linkedin_url.toLowerCase());
      if (m) return { kind: "sure", match: m, reasons: ["linkedin"], score: 1 };
    }
    let best: MatchResult<T> = { kind: "none", reasons: [], score: 0 };
    const keys = new Set([fold(c.last_name).slice(0, 3), fold(c.first_name).slice(0, 3)]);
    const seen = new Set<T>();
    for (const k of keys) {
      for (const cand of this.bySurname.get(k) ?? []) {
        if (seen.has(cand)) continue;
        seen.add(cand);
        const ns = nameSimilarity(c, cand);
        if (ns < 0.85) continue;
        const cs = companySimilarity(c.company_key, cand.company_key);
        const bothHaveCompany = !!c.company_key && !!cand.company_key;
        let score = 0;
        const reasons = ["name"];
        if (bothHaveCompany && cs >= 0.85) {
          score = (ns + cs) / 2;
          reasons.push("company");
        } else if (!bothHaveCompany && ns >= 0.95) {
          score = ns * 0.9; // same name, company unknown on one side
        } else continue;
        if (score > best.score) best = { kind: "possible", match: cand, reasons, score };
      }
    }
    return best;
  }
}
