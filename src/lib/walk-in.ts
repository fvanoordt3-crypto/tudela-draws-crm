import { stageInfo } from "@/lib/deals";

// "Before you walk in": the one-glance brief a rep reads in the car park before a meeting or visit.
// Pure shaping here (tested); the database reads are in src/app/actions/walk-in.ts (one round trip).

export interface WalkInTouch { id: string; type: string; outcome: string | null; text: string | null; at: string; who: string | null; by: string | null }
export interface WalkInPerson { id: string; name: string; title: string | null; role: string | null; relationship: string | null; guest: boolean; lastContact: string | null; phone: string | null }
export interface WalkInDeal { id: string; name: string; stage: string; value: number | null; nextStep: string | null }
export interface WalkInSample { id: string; at: string; text: string | null; who: string | null }
export interface WalkInFile { id: string; name: string; kind: string; path: string; at: string }

export interface WalkInBrief {
  company: { id: string; name: string; accountType: string | null; owner: string | null } | null;
  touches: WalkInTouch[];
  deals: WalkInDeal[];
  samples: WalkInSample[];
  people: WalkInPerson[];
  files: WalkInFile[];
}

/* eslint-disable @typescript-eslint/no-explicit-any */
const one = (v: any) => (Array.isArray(v) ? v[0] : v) ?? null;
const nm = (v: any): string | null => one(v)?.full_name ?? one(v)?.name ?? null;

/** CRM bookkeeping lines (invite sent, calendar sync) start with a short code; never show the code. */
export function touchText(a: { subject?: string | null; body?: string | null; note?: string | null }): string | null {
  const subj = (a.subject ?? "").trim();
  const clean = /^[a-z]{2,4}:/.test(subj) ? "" : subj;
  const raw = [a.note, clean, a.body].map((x) => (x ?? "").replace(/\s+/g, " ").trim()).find(Boolean) ?? "";
  if (!raw) return null;
  return raw.length > 140 ? raw.slice(0, 137).trimEnd() + "…" : raw;
}

const ROLE_ORDER: Record<string, number> = { decision_maker: 0, buyer: 1, influencer: 2, user: 3, gatekeeper: 4 };

/**
 * Shape the raw rows into the card. Touches = the last 3 real contacts (no plain notes, no samples (listed apart), no "booked" markers
 * for meetings still to come). People: today's guests first, then who decides, then who buys, then the rest.
 */
export function buildWalkIn(raw: {
  company: any | null;
  people: any[];
  acts: any[];
  deals: any[];
  files: any[];
  guestIds: string[];
  now?: string;
}): WalkInBrief {
  const now = raw.now ?? new Date().toISOString();
  const guests = new Set(raw.guestIds);
  const acts = [...raw.acts].sort((a, b) => String(b.occurred_at).localeCompare(String(a.occurred_at)));
  const real = acts.filter((a) => a.type !== "note" && a.occurred_at <= now);
  const seen = new Set<string>();
  const touches: WalkInTouch[] = [];
  for (const a of real) {
    // Samples have their own list on the card: never show the same entry twice (joe, 15 Dec).
    if (seen.has(a.id) || a.type === "sample") continue;
    seen.add(a.id);
    touches.push({ id: a.id, type: a.type, outcome: a.outcome ?? null, text: touchText(a), at: a.occurred_at, who: nm(a.contacts), by: nm(a.profiles) });
    if (touches.length === 3) break;
  }
  const samples: WalkInSample[] = real.filter((a) => a.type === "sample").slice(0, 3)
    .map((a) => ({ id: a.id, at: a.occurred_at, text: touchText({ body: a.body, note: a.note }), who: nm(a.contacts) }));

  const people: WalkInPerson[] = raw.people.map((p) => ({
    id: p.id, name: p.full_name, title: p.job_title ?? null, role: p.buying_role ?? null, relationship: p.relationship ?? null,
    guest: guests.has(p.id), lastContact: p.last_contacted_at ?? null, phone: p.mobile ?? p.phone ?? null,
  }));
  people.sort((a, b) => Number(b.guest) - Number(a.guest)
    || (ROLE_ORDER[a.role ?? ""] ?? 9) - (ROLE_ORDER[b.role ?? ""] ?? 9)
    || String(b.lastContact ?? "").localeCompare(String(a.lastContact ?? "")));

  const deals: WalkInDeal[] = raw.deals.filter((d) => stageInfo(d.stage).open)
    .map((d) => ({ id: d.id, name: d.name, stage: d.stage, value: d.value == null ? null : Number(d.value), nextStep: d.next_step ?? null }));

  const files: WalkInFile[] = raw.files.slice(0, 4).map((f) => ({ id: f.id, name: f.name, kind: f.kind, path: f.path, at: f.created_at }));
  const co = raw.company;
  return {
    company: co ? { id: co.id, name: co.name, accountType: co.account_type ?? null, owner: nm(co.profiles) } : null,
    touches, deals, samples, people: people.slice(0, 6), files,
  };
}
