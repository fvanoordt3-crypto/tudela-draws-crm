import { describe, expect, it } from "vitest";
import { asTier, byUrgency, daysLate, isDue, rhythmDays } from "../keep-in-touch";

const now = new Date("2026-12-14T15:00:00Z");
const ago = (d: number) => new Date(now.getTime() - d * 86400000).toISOString();

describe("keep-in-touch rhythm", () => {
  it("maps tiers to days, no tier keeps 30", () => {
    expect(rhythmDays("a")).toBe(30);
    expect(rhythmDays("B")).toBe(60);
    expect(rhythmDays("c")).toBe(90);
    expect(rhythmDays("d")).toBe(120);
    expect(rhythmDays(null)).toBe(30);
    expect(asTier("x")).toBeNull();
  });
  it("is due once the rhythm has passed", () => {
    expect(isDue(ago(29), "a", now)).toBe(false);
    expect(isDue(ago(30), "a", now)).toBe(true);
    expect(isDue(ago(45), "b", now)).toBe(false);
    expect(isDue(ago(61), "b", now)).toBe(true);
    expect(isDue(ago(89), "c", now)).toBe(false);
    expect(isDue(ago(40), null, now)).toBe(true);
    expect(isDue(null, "c", now)).toBe(true);
    // D = light touch, about 3 times a year
    expect(isDue(ago(119), "d", now)).toBe(false);
    expect(isDue(ago(120), "d", now)).toBe(true);
  });
  it("reads plain dates", () => {
    expect(daysLate("2026-11-14", "a", now)).toBe(0);
  });
  it("sorts A first, then most late, never contacted first within a tier", () => {
    const rows = [
      { id: 1, tier: "c", last: ago(200) },
      { id: 2, tier: "a", last: ago(31) },
      { id: 3, tier: "a", last: null },
      { id: 4, tier: null, last: ago(300) },
      { id: 5, tier: "a", last: ago(50) },
      { id: 6, tier: "d", last: ago(400) },
    ];
    expect(rows.sort(byUrgency(now)).map((r) => r.id)).toEqual([3, 5, 2, 1, 6, 4]);
  });
});
