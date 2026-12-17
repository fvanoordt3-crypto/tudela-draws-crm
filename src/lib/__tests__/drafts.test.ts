import { beforeEach, describe, expect, it } from "vitest";
import { clearDraft, closeDraft, DRAFT_MAX_AGE_MS, hasOpenDraft, readDraft, writeDraft } from "@/lib/drafts";

class MemStore {
  m = new Map<string, string>();
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, v); }
  removeItem(k: string) { this.m.delete(k); }
}

describe("drafts kept across Back / reload", () => {
  beforeEach(() => { (globalThis as unknown as { window: unknown }).window = { sessionStorage: new MemStore() }; });

  it("keeps an email until it is sent or discarded", () => {
    writeDraft("email:1", { subject: "Hi", body: "Ciao" });
    expect(readDraft("email:1")).toEqual({ data: { subject: "Hi", body: "Ciao" }, open: true });
    expect(hasOpenDraft()).toBe(true);
    closeDraft("email:1");
    expect(readDraft("email:1")?.open).toBe(false);
    expect(readDraft("email:1")?.data).toEqual({ subject: "Hi", body: "Ciao" });
    expect(hasOpenDraft()).toBe(false);
    clearDraft("email:1");
    expect(readDraft("email:1")).toBeNull();
  });

  it("drops drafts older than a day", () => {
    writeDraft("order:1", { lines: [] });
    expect(readDraft("order:1", Date.now() + DRAFT_MAX_AGE_MS + 1000)).toBeNull();
  });

  it("survives broken storage", () => {
    (globalThis as unknown as { window: { sessionStorage: MemStore } }).window.sessionStorage.setItem("mc-draft:x", "{not json");
    expect(readDraft("x")).toBeNull();
    expect(hasOpenDraft()).toBe(false);
  });
});
