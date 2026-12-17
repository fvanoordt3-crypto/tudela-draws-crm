import { describe, expect, it } from "vitest";
import { filterShowSeries, isShowFiltered, NO_SHOW_FILTER } from "@/lib/show-filter";

const series = [
  { name: "Winter Fancy Food Show", lines: [
    { id: "a", year: 2026, leads: 0, kind: "national", attendees: ["joe"], label: "Winter Fancy Food Show 2026", city: "San Francisco", state: "CA" },
    { id: "b", year: 2027, leads: 1, kind: "national", attendees: ["david"], label: "Winter FancyFaire 2027", city: "San Francisco", state: "CA" },
  ] },
  { name: "Sysco Denver", lines: [{ id: "c", year: 2026, leads: 0, kind: "distributor", attendees: [], label: "Sysco Denver 2026", city: "Denver", state: "CO" }] },
];

describe("filterShowSeries", () => {
  it("no filter keeps everything", () => {
    expect(filterShowSeries(series, NO_SHOW_FILTER)).toHaveLength(2);
    expect(isShowFiltered(NO_SHOW_FILTER)).toBe(false);
  });
  it("year keeps only that year's lines", () => {
    const r = filterShowSeries(series, { ...NO_SHOW_FILTER, year: "2027" });
    expect(r.map((g) => g.lines.map((x) => x.id))).toEqual([["b"]]);
  });
  it("type, rep and leads", () => {
    expect(filterShowSeries(series, { ...NO_SHOW_FILTER, kind: "distributor" })[0].name).toBe("Sysco Denver");
    expect(filterShowSeries(series, { ...NO_SHOW_FILTER, rep: "joe" })[0].lines[0].id).toBe("a");
    expect(filterShowSeries(series, { ...NO_SHOW_FILTER, leads: "yes" })[0].lines.map((x) => x.id)).toEqual(["b"]);
    expect(filterShowSeries(series, { ...NO_SHOW_FILTER, leads: "no" }).flatMap((g) => g.lines.map((x) => x.id))).toEqual(["a", "c"]);
  });
  it("search matches name, renamed edition, city and state, any case and accents", () => {
    expect(filterShowSeries(series, { ...NO_SHOW_FILTER, q: "fancyfaire" })[0].lines[0].id).toBe("b");
    expect(filterShowSeries(series, { ...NO_SHOW_FILTER, q: "DENVER" })[0].name).toBe("Sysco Denver");
    expect(filterShowSeries(series, { ...NO_SHOW_FILTER, q: "fancy ca" })[0].lines).toHaveLength(2);
    expect(filterShowSeries(series, { ...NO_SHOW_FILTER, q: "zzz" })).toHaveLength(0);
  });
});
