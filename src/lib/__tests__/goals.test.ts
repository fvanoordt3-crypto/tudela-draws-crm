import { describe, expect, it } from "vitest";
import { goalFor, goalProgress, workdaysGone } from "@/lib/goals";

describe("weekly goals", () => {
  it("uses the rep's own numbers over the team's, and nothing when unset", () => {
    const rows = [{ profile_id: null, calls: 20, meetings: 4, orders: null }, { profile_id: "a", calls: null, meetings: 6, orders: 2 }];
    expect(goalFor(rows, "a")).toEqual({ calls: 20, meetings: 6, orders: 2 });
    expect(goalFor(rows, "b")).toEqual({ calls: 20, meetings: 4 });
    expect(goalFor([], "a")).toEqual({});
  });
  it("counts working days and pace", () => {
    expect(workdaysGone("2026-12-07")).toBe(1); // Monday
    expect(workdaysGone("2026-12-09")).toBe(3); // Wednesday
    expect(workdaysGone("2026-12-13")).toBe(5); // Sunday
    const [calls, meetings] = goalProgress({ calls: 20, meetings: 5 }, { calls: 12, meetings: 1, orders: 0 }, "2026-12-09");
    expect(calls).toMatchObject({ done: 12, goal: 20, pct: 60, onPace: true });
    expect(meetings).toMatchObject({ pct: 20, onPace: false });
  });
});
