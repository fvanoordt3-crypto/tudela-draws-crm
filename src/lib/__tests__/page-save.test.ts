import { describe, expect, it } from "vitest";
import { pageSave } from "../page-save";

describe("page-wide Save", () => {
  it("saves the details first, then a typed log entry, in one go", async () => {
    const calls: string[] = [];
    const a = pageSave.register({ id: "log", order: 1, dirty: () => true, save: async () => { calls.push("log"); return { ok: true, done: "Call logged" }; } });
    const b = pageSave.register({ id: "details", order: 0, dirty: () => true, save: async () => { calls.push("details"); return { ok: true, done: "Details saved" }; } });
    const r = await pageSave.saveAll();
    expect(calls).toEqual(["details", "log"]);
    expect(r.done).toEqual(["Details saved", "Call logged"]);
    expect(pageSave.message()).toEqual({ text: "Details saved · Call logged", ok: true });
    a(); b();
  });

  it("never logs an empty log box from Save, but the Log button can force it", async () => {
    let logged = 0;
    const off = pageSave.register({ id: "log", order: 1, dirty: () => false, save: async () => { logged++; return { ok: true }; } });
    await pageSave.saveAll();
    expect(logged).toBe(0);
    await pageSave.saveAll(["log"]);
    expect(logged).toBe(1);
    off();
  });

  it("stops at the first error and keeps the log entry when details fail", async () => {
    let logged = 0;
    const a = pageSave.register({ id: "details", order: 0, dirty: () => true, save: async () => ({ ok: false, error: "duplicate" }) });
    const b = pageSave.register({ id: "log", order: 1, dirty: () => true, save: async () => { logged++; return { ok: true }; } });
    const r = await pageSave.saveAll();
    expect(r.ok).toBe(false);
    expect(logged).toBe(0);
    expect(pageSave.message()).toEqual({ text: "duplicate", ok: false });
    expect(pageSave.anyDirty()).toBe(true);
    a(); b();
  });

  it("reports a dropped connection instead of crashing", async () => {
    const off = pageSave.register({ id: "log", order: 1, dirty: () => true, save: async () => { throw new Error("net"); } });
    const r = await pageSave.saveAll();
    expect(r.error).toBe("connection");
    expect(pageSave.busy()).toBe(false);
    off();
  });
});
