import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { parseCommand } from "@/lib/assistant";

// Dates like "dec 12" roll to next year once they are past, so the tests run on a fixed day (Fri 4 Dec 2026, noon Eastern).
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-04T17:00:00Z")); });
afterAll(() => vi.useRealTimers());

describe("schedule and log by voice", () => {
  it("schedules a call", () => {
    const p = parseCommand("Schedule a call with Tom Okafor tomorrow at 3pm");
    expect(p).toMatchObject({ intent: "schedule", name: "tom okafor", plan: { kind: "call", time: "15:00" } });
    expect(p.plan?.date).toBeTruthy();
  });
  it("keeps the company", () => {
    expect(parseCommand("book a meeting with Liliana at Eataly on dec 12 at 10:30")).toMatchObject({ intent: "schedule", name: "liliana", company: "eataly", plan: { kind: "meeting", date: "2026-12-12", time: "10:30" } });
  });
  it("reminder", () => expect(parseCommand("remind me to call Brian Bianchi next monday morning")).toMatchObject({ intent: "schedule", name: "brian bianchi", plan: { time: "09:00" } }));
  it("logs", () => {
    expect(parseCommand("log a call with Tom Okafor, he ordered")).toMatchObject({ intent: "log", name: "tom okafor", plan: { kind: "call", outcome: "order" } });
    expect(parseCommand("I just met Liliana at Eataly")).toMatchObject({ intent: "log", name: "liliana", company: "eataly", plan: { kind: "meeting" } });
    expect(parseCommand("log my meeting")).toMatchObject({ intent: "log", ref: true });
  });
  it("leaves normal questions alone", () => {
    expect(parseCommand("call Tom Okafor").intent).toBe("call");
    expect(parseCommand("add a contact").intent).not.toBe("schedule");
    expect(parseCommand("show me the catalog").intent).toBe("catalog");
    expect(parseCommand("what do I have today").intent).toBe("today");
  });
});
