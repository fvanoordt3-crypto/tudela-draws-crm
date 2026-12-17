import { describe, expect, it } from "vitest";
import { parseWhen, whenToIso } from "@/lib/when";

const today = "2026-12-04"; // Friday
describe("parseWhen", () => {
  it("tomorrow at 3pm", () => expect(parseWhen("schedule a call with tom tomorrow at 3pm", today)).toMatchObject({ date: "2026-12-05", time: "15:00", rest: "schedule a call with tom" }));
  it("time words", () => {
    expect(parseWhen("call tom at 10:30", today).time).toBe("10:30");
    expect(parseWhen("call tom at 3", today).time).toBe("15:00");
    expect(parseWhen("meeting monday morning", today)).toMatchObject({ date: "2026-12-07", time: "09:00" });
  });
  it("dates", () => {
    expect(parseWhen("call tom on dec 12", today).date).toBe("2026-12-12");
    expect(parseWhen("call tom in 2 weeks", today).date).toBe("2026-12-18");
    expect(parseWhen("call tom next week", today).date).toBe("2026-12-07");
    expect(parseWhen("call tom 1/5", today).date).toBe("2027-01-05");
  });
  it("italian", () => expect(parseWhen("chiama tom domani alle 15", today)).toMatchObject({ date: "2026-12-05", time: "15:00" }));
  it("nothing", () => expect(parseWhen("call tom at eataly", today)).toMatchObject({ date: null, time: null }));
  it("iso in eastern time", () => expect(whenToIso("2026-12-05", "15:00")).toBe("2026-12-05T20:00:00.000Z"));
});

describe("whenToIso in the rep's own time zone", () => {
  it("Pacific", () => expect(whenToIso("2026-12-05", "15:00", "America/Los_Angeles")).toBe("2026-12-05T23:00:00.000Z"));
  it("Central in summer", () => expect(whenToIso("2026-07-01", "09:30", "America/Chicago")).toBe("2026-07-01T14:30:00.000Z"));
  it("bad zone falls back to Eastern", () => expect(whenToIso("2026-12-05", "15:00", "Nowhere/Land")).toBe("2026-12-05T20:00:00.000Z"));
});
