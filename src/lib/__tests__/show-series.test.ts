import { describe, expect, it } from "vitest";
import { editionLabel, editionNumber, groupSeries, ordinalYear, seriesKey, showKey } from "../show-series";
import { editionStats } from "../show-stats";
import { showIdsFor, showOptions } from "../campaign-segment";

const wff26 = { id: "a", name: "Winter Fancy Food Show 2026", starts_on: "2026-01-11" };
const wff27 = { id: "b", name: "Winter FancyFaire", starts_on: "2027-01-17" };
const wff28 = { id: "c", name: "Winter FancyFaire 2028", starts_on: "2028-01-16" };
const sff26 = { id: "d", name: "Summer Fancy Food Show 2026", starts_on: "2026-06-28" };
const iddba = { id: "e", name: "IDDBA", starts_on: "2026-06-07" };

describe("trade shows by year", () => {
  it("knows the Winter FancyFaire is the Winter Fancy Food Show renamed", () => {
    expect(showKey("Winter FancyFaire")).toBe("winter fancy food");
    expect(showKey("Winter Fancy Fair")).toBe("winter fancy food");
    expect(showKey("SFF 2026")).toBe("summer fancy food");
    expect(showKey("Pizza Expo 2026")).toBe(showKey("International Pizza Expo 2026"));
    expect(seriesKey({ name: "Something new", series: "Winter Fancy Food Show" })).toBe("winter fancy food");
  });
  it("always shows the year", () => {
    expect(editionLabel(wff27)).toBe("Winter FancyFaire 2027");
    expect(editionLabel(wff26)).toBe("Winter Fancy Food Show 2026");
    expect(editionLabel(iddba)).toBe("IDDBA 2026");
  });
  it("counts 1st, 2nd, 3rd year from the earliest year in the CRM", () => {
    const all = [wff27, sff26, wff28, wff26, iddba];
    expect(editionNumber(wff26, all)).toBe(1);
    expect(editionNumber(wff27, all)).toBe(2);
    expect(editionNumber(wff28, all)).toBe(3);
    expect(editionNumber(sff26, all)).toBe(1);
    const g = groupSeries(all);
    const w = g.find((x) => x.key === "winter fancy food")!;
    expect(w.editions.map((e) => e.id)).toEqual(["a", "b", "c"]);
    expect(w.years).toEqual([2026, 2027, 2028]);
    expect(w.name).toBe("Winter FancyFaire");
    expect(ordinalYear(1, "en")).toBe("1st year");
    expect(ordinalYear(2, "en")).toBe("2nd year");
    expect(ordinalYear(3, "en")).toBe("3rd year");
    expect(ordinalYear(11, "en")).toBe("11th year");
    expect(ordinalYear(5, "it")).toBe("5.º año");
  });
  it("campaign 'every year' covers the renamed show too", () => {
    const o = showOptions([wff26, wff27]);
    expect(o[0].value).toBe("all:winter fancy food");
    expect(showIdsFor(o[0].value, [wff26, wff27, sff26])).toEqual(["a", "b"]);
  });
  it("credits leads and deals to the year they were met", () => {
    const st = editionStats([wff26, wff27], [
      { id: "p1", status: "client", trade_show_id: "a", company_id: "co1" },
      { id: "p2", status: "lead", trade_show_id: "b", company_id: "co2" },
      { id: "p3", status: "not_interested", trade_show_id: "b", company_id: null },
    ], [
      { id: "d1", stage: "won", value: 5000, contact_id: "p1", company_id: "co1", created_at: "2026-02-01T00:00:00Z" },
      { id: "d2", stage: "proposal", value: 1000, contact_id: null, company_id: "co2", created_at: "2027-01-20T00:00:00Z" },
      { id: "d3", stage: "won", value: 900, contact_id: null, company_id: "co2", created_at: "2026-05-01T00:00:00Z" }, // before the show: not credited
    ]);
    expect(st.get("a")).toMatchObject({ leads: 1, clients: 1, dealsWon: 1, wonValue: 5000 });
    expect(st.get("b")).toMatchObject({ leads: 2, interested: 1, notInterested: 1, dealsOpen: 1, openValue: 1000, dealsWon: 0 });
  });
});
