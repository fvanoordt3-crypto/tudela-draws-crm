// Unsent work (an email, a sales order, meeting notes) kept in this browser tab, so the phone's
// Back button, a reload or a new version of the app never throws it away. Kept until it is sent
// or the rep discards it. Tab only (sessionStorage): nothing leaves the device.

const PREFIX = "mc-draft:";
/** Drafts older than this are dropped (a forgotten draft should not pop up days later). */
export const DRAFT_MAX_AGE_MS = 24 * 3600 * 1000;

type Stored<T> = { at: number; open: boolean; data: T };

function store(): Storage | null {
  try { return typeof window === "undefined" ? null : window.sessionStorage; } catch { return null; }
}

/** The saved draft, or null. `open` = the writer was still open when the rep left. */
export function readDraft<T>(key: string, now = Date.now()): { data: T; open: boolean } | null {
  const s = store();
  if (!s) return null;
  try {
    const raw = s.getItem(PREFIX + key);
    if (!raw) return null;
    const v = JSON.parse(raw) as Stored<T>;
    if (!v || typeof v !== "object" || !("data" in v) || now - (v.at ?? 0) > DRAFT_MAX_AGE_MS) { s.removeItem(PREFIX + key); return null; }
    return { data: v.data, open: !!v.open };
  } catch { return null; }
}

/** Save (or with null, forget) a draft. */
export function writeDraft<T>(key: string, data: T | null, open = true): void {
  const s = store();
  if (!s) return;
  try {
    if (data == null) s.removeItem(PREFIX + key);
    else s.setItem(PREFIX + key, JSON.stringify({ at: Date.now(), open, data } satisfies Stored<T>));
  } catch { /* storage full or blocked: the draft just isn't kept */ }
}

/** Mark a kept draft as closed (the rep pressed Close) without losing it. */
export function closeDraft(key: string): void {
  const d = readDraft<unknown>(key);
  if (d) writeDraft(key, d.data, false);
}

export const clearDraft = (key: string) => writeDraft(key, null);

/** True while any writer is open with unsent work (the app then never reloads itself). */
export function hasOpenDraft(): boolean {
  const s = store();
  if (!s) return false;
  try {
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i);
      if (!k?.startsWith(PREFIX)) continue;
      const v = JSON.parse(s.getItem(k) ?? "null") as Stored<unknown> | null;
      if (v?.open && Date.now() - v.at < DRAFT_MAX_AGE_MS) return true;
    }
  } catch {}
  return false;
}

/**
 * After a crash: every kept draft stays kept, but none re-opens by itself. A draft that broke a
 * page can then never break it again on reload; the rep can still open it by hand.
 */
export function closeAllDrafts(): void {
  const s = store();
  if (!s) return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < s.length; i++) { const k = s.key(i); if (k?.startsWith(PREFIX)) keys.push(k); }
    for (const k of keys) {
      try {
        const v = JSON.parse(s.getItem(k) ?? "null") as Stored<unknown> | null;
        if (v && typeof v === "object" && v.open) s.setItem(k, JSON.stringify({ ...v, open: false }));
        else if (!v || typeof v !== "object") s.removeItem(k);
      } catch { s.removeItem(k); }
    }
  } catch {}
}
