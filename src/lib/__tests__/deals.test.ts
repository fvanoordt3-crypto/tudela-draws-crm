import { describe, expect, it } from "vitest";
import { dealWarning, monthForecast, reorderStatus, stageInfo, summarize, weighted, type DealRow } from "@/lib/deals";
import { DEAL_STAGES, DEAL_TEMPERATURES, normalizeStage } from "@/lib/picklists";

const deal = (p: Partial<DealRow>): DealRow => ({
  id: Math.random().toString(36), name: "D", kind: "new_account", stage: "new", value: 1000,
  expected_close: null, next_step: null, next_step_at: "2026-12-10", stage_changed_at: "2026-12-01T10:00:00Z",
  closed_at: null, created_at: "2026-11-01T10:00:00Z", owner_id: "u", company_id: null, contact_id: null, ...p,
});

describe("deals", () => {
  it("weights value by stage probability", () => {
    expect(weighted(deal({ stage: "proposal", value: 1000 }))).toBe(550);
    expect(weighted(deal({ stage: "lost", value: 1000 }))).toBe(0);
  });

  it("flags open deals that need attention", () => {
    expect(dealWarning(deal({ next_step_at: null }), "2026-12-02")).toBe("no_next_step");
    expect(dealWarning(deal({ next_step_at: "2026-11-30" }), "2026-12-02")).toBe("overdue");
    expect(dealWarning(deal({ stage_changed_at: "2026-10-01T00:00:00Z" }), "2026-12-02")).toBe("stuck");
    expect(dealWarning(deal({}), "2026-12-02")).toBeNull();
    expect(dealWarning(deal({ stage: "won", next_step_at: null }), "2026-12-02")).toBeNull();
  });

  it("summarizes the pipeline and win rate", () => {
    const s = summarize([
      deal({ stage: "new", value: 1000 }),
      deal({ stage: "negotiation", value: 2000 }),
      deal({ stage: "won", value: 3000, closed_at: "2026-11-21T10:00:00Z" }),
      deal({ stage: "lost", value: 500, closed_at: "2026-11-25T00:00:00Z" }),
      deal({ stage: "won", value: 9000, closed_at: "2026-01-01T00:00:00Z" }),
    ], "2026-11-01");
    expect(s.open).toBe(2);
    expect(s.openValue).toBe(3000);
    // An old "negotiation" deal counts as Proposal sent (55%) since 16 Dec.
    expect(s.weightedValue).toBe(100 + 1100);
    expect(s.won).toBe(1);
    expect(s.winRate).toBe(50);
    expect(s.avgCycleDays).toBe(20);
    expect(s.byStage.map((b) => b.stage)).toEqual(["new", "sampling", "proposal"]);
    expect(s.byStage.find((b) => b.stage === "proposal")?.count).toBe(1);
  });

  it("maps the removed stages to the nearest one left", () => {
    expect(normalizeStage("qualified")).toBe("new");
    expect(normalizeStage("negotiation")).toBe("proposal");
    expect(normalizeStage("sampling")).toBe("sampling");
    expect(DEAL_STAGES.map((s) => s.value)).toEqual(["new", "sampling", "proposal", "won", "lost"]);
    expect(stageInfo("qualified").value).toBe("new");
  });

  it("keeps deal temperature apart from contact relationship", () => {
    expect(DEAL_TEMPERATURES.map((t) => t.value)).toEqual(["hot", "mild", "cold"]);
    // Relationship says Warm; the deal says Mild, so the two never read the same.
    expect(DEAL_TEMPERATURES.map((t) => t.en)).not.toContain("Warm");
  });

  it("works out a client's reorder rhythm", () => {
    expect(reorderStatus(["2026-11-01"], "2026-12-02")).toBeNull();
    const r = reorderStatus(["2026-09-01", "2026-10-01", "2026-10-31"], "2026-12-02");
    expect(r?.every).toBe(30);
    expect(r?.last).toBe("2026-10-31");
    expect(r?.dueIn).toBe(30 - 32);
  });
});

describe("monthForecast", () => {
  const base = { kind: "new_account", next_step: null, next_step_at: null, stage_changed_at: "2026-12-01T00:00:00Z", created_at: "2026-11-01T00:00:00Z", company_id: null, contact_id: null };
  const deal = (o: Partial<import("@/lib/deals").DealRow>) => ({ ...base, id: Math.random().toString(), name: "x", stage: "proposal", value: 1000, expected_close: "2026-12-20", closed_at: null, owner_id: "a", forecast: null, ...o }) as import("@/lib/deals").DealRow;
  it("splits the month by the rep's call and counts won deals", () => {
    const { total, byOwner } = monthForecast([
      deal({ forecast: "commit", value: 5000 }),
      deal({ forecast: "best_case", value: 2000, owner_id: "b" }),
      deal({ forecast: "stretch", value: 700 }),
      deal({ value: 300 }), // not called yet
      deal({ stage: "won", closed_at: "2026-12-03T10:00:00Z", value: 900 }),
      deal({ stage: "won", closed_at: "2026-11-28T10:00:00Z", value: 99999 }), // last month
      deal({ forecast: "commit", expected_close: "2027-01-15", value: 88888 }), // next month
      deal({ stage: "lost", forecast: "commit", value: 77777 }),
      deal({ forecast: "commit", expected_close: "2026-11-20", value: 400 }), // slipped: still counts
    ], "2026-12-01", "2026-12-31");
    expect(total).toMatchObject({ won: 900, commit: 5400, best_case: 2000, stretch: 700, uncalled: 300 });
    expect(total.counts).toMatchObject({ won: 1, commit: 2, uncalled: 1 });
    expect(byOwner.find((l) => l.owner_id === "b")?.best_case).toBe(2000);
  });
});
