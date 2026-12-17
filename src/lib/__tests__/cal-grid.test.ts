import { describe, expect, it } from "vitest";
import { addMonths, freeSlots, layoutDay, minutesIn, parseView, stepAnchor, viewHasToday, viewRange } from "../cal-grid";

describe("calendar views", () => {
  it("defaults to week and accepts the four views", () => {
    expect(parseView(undefined)).toBe("week");
    expect(parseView("month")).toBe("month");
    expect(parseView("bogus")).toBe("week");
  });

  it("week runs Monday to Sunday around any day", () => {
    const r = viewRange("week", "2026-12-11", "2026-12-11");
    expect(r.dates[0]).toBe("2026-12-07");
    expect(r.dates).toHaveLength(7);
    expect(r.to).toBe("2026-12-14");
  });

  it("month covers whole weeks from the week of the 1st to the week of the last day", () => {
    const r = viewRange("month", "2026-12-20", "2026-12-11");
    expect(r.dates[0]).toBe("2026-11-30");
    expect(r.dates.at(-1)).toBe("2027-01-03");
    expect(r.dates.length % 7).toBe(0);
  });

  it("bad anchor falls back to today", () => {
    expect(viewRange("day", "nope", "2026-12-11").dates).toEqual(["2026-12-11"]);
  });

  it("arrows move a day, a week or a month, also back into November", () => {
    expect(stepAnchor("day", "2026-12-01", -1)).toBe("2026-11-30");
    expect(stepAnchor("week", "2026-12-11", -1)).toBe("2026-11-30");
    expect(stepAnchor("week", "2026-11-30", -1)).toBe("2026-11-23");
    expect(stepAnchor("month", "2026-12-11", -1)).toBe("2026-11-01");
    expect(stepAnchor("month", "2026-12-31", 1)).toBe("2027-01-01");
    expect(addMonths("2027-01-31", 1)).toBe("2027-02-28");
  });

  it("knows when today is on screen", () => {
    expect(viewHasToday("week", "2026-11-23", "2026-12-11")).toBe(false);
    expect(viewHasToday("week", "2026-12-07", "2026-12-11")).toBe(true);
    expect(viewHasToday("month", "2026-12-01", "2026-12-11")).toBe(true);
    expect(viewHasToday("day", "2026-12-10", "2026-12-11")).toBe(false);
  });
});

describe("time grid", () => {
  it("reads the time of day in the rep's zone", () => {
    expect(minutesIn("2026-12-11T15:30:00Z", "America/New_York")).toBe(10 * 60 + 30);
    expect(minutesIn("2026-12-11T15:30:00Z", "America/Los_Angeles")).toBe(7 * 60 + 30);
  });

  it("puts overlapping meetings side by side, touching ones full width", () => {
    const l = layoutDay([
      { id: "a", start: 600, end: 660 },
      { id: "b", start: 630, end: 690 },
      { id: "c", start: 690, end: 720 },
    ]);
    expect(l.get("a")).toMatchObject({ col: 0, cols: 2 });
    expect(l.get("b")).toMatchObject({ col: 1, cols: 2 });
    expect(l.get("c")).toMatchObject({ col: 0, cols: 1 });
  });

  it("reuses a freed column", () => {
    const l = layoutDay([
      { id: "a", start: 540, end: 570 },
      { id: "b", start: 540, end: 660 },
      { id: "c", start: 600, end: 630 },
    ]);
    expect(l.get("b")!.cols).toBe(2);
    expect(l.get("c")!.col).toBe(l.get("a")!.col === 0 && l.get("b")!.col === 1 ? 0 : 1);
  });

  it("finds free time between 8 and 6, at least 30 minutes", () => {
    expect(freeSlots([])).toEqual([{ start: 480, end: 1080 }]);
    expect(freeSlots([{ start: 540, end: 600 }, { start: 615, end: 1080 }])).toEqual([{ start: 480, end: 540 }]);
    expect(freeSlots([{ start: 420, end: 500 }, { start: 490, end: 1100 }])).toEqual([]);
  });
});
