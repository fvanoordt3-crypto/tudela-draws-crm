import { describe, expect, it } from "vitest";
import { directoryFor, datesSearchUrl, SHOW_DIRECTORY } from "../show-directory";

describe("show calendar", () => {
  it("always covers the next 12 months, rolling shows into next year", () => {
    const later = directoryFor("2027-10-20");
    // Winter Fancy Food 2028 is listed although only 2027 is on file, marked estimated with the last dates.
    const wff = later.find((s) => s.name.startsWith("Winter FancyFaire"));
    expect(wff?.starts_on.slice(0, 7)).toBe("2028-01");
    expect(wff?.estimated).toBe(true);
    expect(wff?.last).toEqual({ starts_on: "2027-01-17", ends_on: "2027-01-19" });
    // Real dates win: PLMA 2027 is on file, so it is not estimated.
    expect(later.find((s) => s.name.startsWith("PLMA"))?.estimated).toBeUndefined();
    // Nothing past, nothing beyond the horizon, soonest first.
    expect(later.every((s) => s.ends_on >= "2027-10-20" && s.starts_on <= "2028-10-20")).toBe(true);
    expect(later.map((s) => s.starts_on)).toEqual([...later.map((s) => s.starts_on)].sort());
    expect(later.length).toBeGreaterThanOrEqual(SHOW_DIRECTORY.length - 1);
  });

  it("lists only confirmed dates while they cover the year", () => {
    const now = directoryFor("2026-12-17");
    expect(now[0].name).toMatch(/Winter FancyFaire/);
    expect(now.filter((s) => !s.estimated).length).toBe(SHOW_DIRECTORY.length);
    expect(now.some((s) => s.name.startsWith("Winter FancyFaire") && s.estimated)).toBe(false); // Jan 2028 is past the horizon
  });

  it("links a dates search for the right year", () => {
    expect(datesSearchUrl({ name: "Winter FancyFaire (Winter Fancy Food Show)", starts_on: "2028-01-16" })).toContain(encodeURIComponent("Winter FancyFaire 2028 dates"));
  });
});
