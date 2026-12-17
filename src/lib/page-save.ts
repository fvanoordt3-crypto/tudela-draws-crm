"use client";

// One Save for a whole page. Each form on the page (contact details, the Log box) registers here,
// says whether it has unsaved work, and how to save it. Every Save button on the page then saves
// all of it in one go, so a half-written log entry is never lost by pressing the details' Save.
import { useSyncExternalStore } from "react";

export type SaveResult = { ok: boolean; done?: string; error?: string };
export type PagePart = {
  id: string;
  order: number; // lower saves first: details before the log, so the log's next step wins
  dirty: () => boolean;
  save: () => Promise<SaveResult>;
};

const parts = new Map<string, PagePart>();
const listeners = new Set<() => void>();
let version = 0;
let busy = false;
let lastMsg: { text: string; ok: boolean } | null = null;

function emit() {
  version++;
  listeners.forEach((l) => l());
}

export const pageSave = {
  register(p: PagePart) {
    parts.set(p.id, p);
    emit();
    return () => { parts.delete(p.id); emit(); };
  },
  /** Call when a form's dirty state may have changed. */
  changed() { lastMsg = null; emit(); },
  subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
  anyDirty() { return [...parts.values()].some((p) => p.dirty()); },
  dirtyIds() { return [...parts.values()].filter((p) => p.dirty()).map((p) => p.id); },
  busy() { return busy; },
  message() { return lastMsg; },
  /** Save every part with unsaved work (plus `force` ids even if clean). Stops at the first error. */
  async saveAll(force: string[] = []): Promise<{ ok: boolean; done: string[]; error?: string }> {
    if (busy) return { ok: false, done: [] };
    const todo = [...parts.values()].filter((p) => p.dirty() || force.includes(p.id)).sort((a, b) => a.order - b.order);
    busy = true; emit();
    const done: string[] = [];
    let error: string | undefined;
    try {
      for (const p of todo) {
        const r = await p.save();
        if (!r.ok) { error = r.error; break; }
        if (r.done) done.push(r.done);
      }
    } catch {
      error = "connection";
    } finally {
      busy = false;
    }
    lastMsg = error ? { text: error, ok: false } : done.length ? { text: done.join(" · "), ok: true } : null;
    emit();
    return { ok: !error, done, error };
  },
};

/** Re-render when anything on the page changes its unsaved state. */
export function usePageSave() {
  useSyncExternalStore(pageSave.subscribe, () => version, () => 0);
  return { dirty: pageSave.anyDirty(), dirtyIds: pageSave.dirtyIds(), busy: pageSave.busy(), message: pageSave.message() };
}

