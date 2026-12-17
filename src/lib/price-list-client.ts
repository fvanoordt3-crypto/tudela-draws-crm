import type { Attachment } from "@/lib/email-attachments";

/** Who a price list is for: a person or an account already in the CRM, picked while typing. */
export interface ClientHit {
  kind: "contact" | "company";
  id: string;
  name: string;
  /** contact: their company; company: null */
  company: string | null;
  /** contact only: where the price list can be emailed */
  email: string | null;
  /** company: city/state; contact: null */
  place: string | null;
}

/** What goes on the PDF after "Prepared for": "Lucia Hoffmann, Acme Foods", or just the account name. */
export function clientLabel(h: Pick<ClientHit, "kind" | "name" | "company">): string {
  const name = h.name.trim();
  const co = (h.company ?? "").trim();
  if (h.kind === "company" || !co || co.toLowerCase() === name.toLowerCase()) return name;
  return `${name}, ${co}`;
}

/** People first (closest name match first), then accounts not already shown through a person. */
export function mergeClientHits(people: ClientHit[], companies: ClientHit[], q: string, max = 8): ClientHit[] {
  const t = q.trim().toLowerCase();
  const rank = (h: ClientHit) => {
    const n = h.name.toLowerCase();
    return n === t ? 0 : n.startsWith(t) ? 1 : n.split(/\s+/).some((w) => w.startsWith(t)) ? 2 : 3;
  };
  const ppl = [...people].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  const cos = [...companies].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  const nPeople = Math.min(ppl.length, Math.max(max - Math.min(cos.length, 3), Math.ceil(max / 2)));
  return [...ppl.slice(0, nPeople), ...cos].slice(0, max);
}

/** A price list made in the Catalog, waiting to be attached when the contact's email opens. */
export const PENDING_PRICE_LIST_KEY = "maestri.pendingPriceList";
export interface PendingPriceList { contactId: string; attachment: Attachment; at: number }

/** The waiting price list for this contact, if fresh (10 minutes). */
export function readPendingPriceList(raw: string | null, contactId: string, now = Date.now()): PendingPriceList | null {
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as PendingPriceList;
    if (p?.contactId !== contactId || !p.attachment?.path || now - p.at > 10 * 60_000) return null;
    return p;
  } catch {
    return null;
  }
}
