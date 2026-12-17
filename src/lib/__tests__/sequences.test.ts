import { describe, expect, it } from "vitest";
import { cleanSteps, dueAt, stepSubject, stopReason, STARTER_STEPS } from "../sequences";

describe("sequences", () => {
  it("keeps valid steps in day order and drops empty emails", () => {
    const s = cleanSteps([{ type: "email", day: 7, subject: "B", body: "b" }, { type: "call", day: 3 }, { type: "email", day: 0, subject: "X", body: "" }, { type: "email", day: 0, subject: "A", body: "a" }]);
    expect(s.map((x) => `${x.type}${x.day}`)).toEqual(["email0", "call3", "email7"]);
    expect(cleanSteps("nope")).toEqual([]);
  });

  it("puts steps at 9:00 local on their day, never in the past", () => {
    const steps = cleanSteps(STARTER_STEPS.en);
    const now = new Date("2026-12-08T15:00:00Z");
    expect(dueAt("2026-12-08", steps, 0, "America/New_York", now)).toBe(now.toISOString()); // day 0 9:00 already passed
    expect(dueAt("2026-12-08", steps, 1, "America/New_York", now)).toBe("2026-12-11T14:00:00.000Z");
    expect(dueAt("2026-12-08", steps, 9, "America/New_York", now)).toBeNull();
  });

  it("stops on a real conversation, a bounce, an unsubscribe or do-not-contact", () => {
    const base = { doNotContact: false, emailStatus: "valid", optedOut: false, outcomesSince: [] as (string | null)[] };
    expect(stopReason(base)).toBeNull();
    expect(stopReason({ ...base, outcomesSince: ["no_answer", "voicemail"] })).toBeNull();
    expect(stopReason({ ...base, outcomesSince: [null, "reached"] })?.status).toBe("replied");
    expect(stopReason({ ...base, emailStatus: "bounced" })?.status).toBe("bounced");
    expect(stopReason({ ...base, optedOut: true })?.reason).toBe("unsubscribed");
    expect(stopReason({ ...base, doNotContact: true })?.status).toBe("stopped");
  });

  it("threads follow-ups under the first subject", () => {
    const steps = cleanSteps(STARTER_STEPS.en);
    expect(stepSubject(steps, 0)).toBe("Italian specialties for {company}");
    expect(stepSubject(steps, 2)).toBe("Re: Italian specialties for {company}");
  });
});
