import { cleanAttachments, type Attachment } from "./email-attachments";
import { baseName, editionLabel, seriesKey, type ShowEdition } from "./show-series";

// Who gets a campaign. The filters are saved with the campaign; the same code counts and picks the people.
export interface Segment {
  audience: "business" | "consumer" | "both";
  owner: "mine" | "all" | string; // "all" is for managers; a rep id is for managers too
  status: string[];
  channel: string[];
  states: string[];
  tags: string[];
  notContactedDays: number; // 0 = anyone
  skipRecentDays: number; // skip people who got any campaign email in the last N days
  hasCompany: boolean;
  /** trade show id (one edition, e.g. Winter Fancy Food 2026), "all:<showKey>" = every year of that show, "" = any */
  show: string;
  /** assigned to (territory or picked by hand): "" any, "me", "none" (unassigned) or a rep id */
  assigned: string;
  /** words in the name, company, email or city */
  q: string;
  relationship: string[];
  buyingRole: string[];
  source: string; // lead source, "" = any
  country: "" | "PE" | "abroad";
  /** people picked one by one (added even when the filters leave them out) */
  include: string[];
  /** people unticked from the filtered list */
  exclude: string[];
  /** only the people picked one by one; the filters just help find them */
  pickOnly: boolean;
  /** files sent with the campaign as download buttons (kept with the campaign, not about who gets it) */
  attachments: Attachment[];
  /** true = send this campaign without the rep's email signature (Settings → Email signature) */
  noSignature?: boolean;
}

export const DEFAULT_SEGMENT: Segment = { audience: "both", owner: "all", status: [], channel: [], states: [], tags: [], notContactedDays: 0, skipRecentDays: 14, hasCompany: false, show: "", assigned: "", q: "", relationship: [], buyingRole: [], source: "", country: "", include: [], exclude: [], pickOnly: false, attachments: [] };

const UUID = /^[0-9a-f-]{36}$/i;
export const MAX_PICKED = 5000;

export function cleanSegment(raw: unknown): Segment {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<Segment>;
  const arr = (x: unknown) => (Array.isArray(x) ? x.map(String).filter(Boolean).slice(0, 60) : []);
  const ids = (x: unknown) => (Array.isArray(x) ? [...new Set(x.map(String).filter((v) => UUID.test(v)))].slice(0, MAX_PICKED) : []);
  return {
    audience: r.audience === "business" || r.audience === "consumer" ? r.audience : "both", // Tudela: consumers are the main audience
    owner: typeof r.owner === "string" && r.owner ? r.owner : "all",
    status: arr(r.status), channel: arr(r.channel), states: arr(r.states).map((s) => s.toUpperCase()), tags: arr(r.tags),
    notContactedDays: Math.max(0, Math.min(3650, Number(r.notContactedDays) || 0)),
    skipRecentDays: Math.max(0, Math.min(365, r.skipRecentDays === undefined ? 14 : Number(r.skipRecentDays) || 0)),
    hasCompany: !!r.hasCompany,
    show: typeof r.show === "string" && (UUID.test(r.show) || /^all:[a-z0-9 ]{1,120}$/.test(r.show)) ? r.show : "",
    assigned: typeof r.assigned === "string" && (r.assigned === "me" || r.assigned === "none" || UUID.test(r.assigned)) ? r.assigned : "",
    q: typeof r.q === "string" ? r.q.slice(0, 80) : "",
    relationship: arr(r.relationship), buyingRole: arr(r.buyingRole),
    source: typeof r.source === "string" ? r.source.slice(0, 40) : "",
    country: r.country === "PE" || r.country === "abroad" ? r.country : "",
    include: ids(r.include), exclude: ids(r.exclude),
    pickOnly: !!r.pickOnly,
    attachments: cleanAttachments(r.attachments),
    ...(r.noSignature ? { noSignature: true } : {}),
  };
}

export interface Excluded { noEmail: number; badEmail: number; optedOut: number; recent: number }

export interface CampaignContact {
  id: string; first_name: string | null; last_name: string | null; full_name: string | null; email: string | null; company_name: string | null;
  city: string | null; province: string | null; status: string | null; channel: string | null; tags: string[] | null; audience: string | null;
  email_status: string | null; last_contacted_at: string | null; owner_id: string;
}

/**
 * Who is ticked: in filter mode everyone the filters find, minus the ones unticked, plus the ones added by hand;
 * in "pick only" mode just the ones added by hand.
 */
export function isPicked(seg: Pick<Segment, "include" | "exclude" | "pickOnly">, id: string, matched: boolean): boolean {
  if (seg.include.includes(id)) return true;
  if (seg.pickOnly) return false;
  return matched && !seg.exclude.includes(id);
}

/** Tick or untick one person, keeping include/exclude minimal. */
export function togglePick<S extends Pick<Segment, "include" | "exclude" | "pickOnly">>(seg: S, id: string, matched: boolean, on: boolean): S {
  const include = seg.include.filter((x) => x !== id);
  const exclude = seg.exclude.filter((x) => x !== id);
  if (on) { if (seg.pickOnly || !matched) include.push(id); }
  else if (!seg.pickOnly && matched) exclude.push(id);
  return { ...seg, include, exclude };
}

// ---------- trade shows by year ----------

export { showKey, editionLabel, type ShowEdition } from "./show-series";

export interface ShowOption { value: string; label: { en: string; it: string } }

/**
 * The "Met at" choices: every edition with its year, newest first, and for a show held in more
 * than one year also "every year", so last year's visitors can be emailed before this year's show.
 */
export function showOptions(shows: ShowEdition[]): ShowOption[] {
  const sorted = [...shows].sort((a, b) => (b.starts_on ?? "").localeCompare(a.starts_on ?? ""));
  const byKey = new Map<string, ShowEdition[]>();
  for (const s of sorted) { const k = seriesKey(s); if (k) byKey.set(k, [...(byKey.get(k) ?? []), s]); }
  const out: ShowOption[] = [];
  const done = new Set<string>();
  for (const s of sorted) {
    const k = seriesKey(s);
    const group = byKey.get(k) ?? [];
    if (k && group.length > 1 && !done.has(k)) {
      done.add(k);
      const base = baseName(group[0].series?.trim() || group[0].name);
      out.push({ value: `all:${k}`, label: { en: `Met at ${base} (every year)`, it: `Conocidos en ${base} (todos los años)` } });
    }
    out.push({ value: s.id, label: { en: `Met at ${editionLabel(s)}`, it: `Conocidos en ${editionLabel(s)}` } });
  }
  return out;
}

/** The show ids a segment's "Met at" choice covers. */
export function showIdsFor(choice: string, shows: ShowEdition[]): string[] {
  if (!choice) return [];
  if (!choice.startsWith("all:")) return [choice];
  const k = choice.slice(4);
  return shows.filter((s) => seriesKey(s) === k).map((s) => s.id);
}
