import { describe, expect, it } from "vitest";
import { BOOKING_DEFAULTS, bookingLang, busyFrom, cleanSettings, dayIn, freeSlots, parseHm, slugify, zonedToUtc } from "../booking";

const NY = "America/New_York";
// Monday 14 Dec 2026, 8:00 AM New York (13:00 UTC)
const MON_8AM = Date.parse("2026-12-14T13:00:00Z");
const base = { ...BOOKING_DEFAULTS, notice_hours: 0, days_ahead: 7 };
const iso = (ms: number) => new Date(ms).toISOString();

describe("booking link names", () => {
  it("makes a clean slug from a rep's name", () => {
    expect(slugify("Maurizio Gamberucci")).toBe("maurizio-gamberucci");
    expect(slugify("  Niccolò  D'Amico ")).toBe("niccolo-d-amico");
  });
  it("pads very short names", () => {
    expect(slugify("Al")).toMatch(/^al-[a-z0-9]{1,4}$/);
  });
});

describe("time zones", () => {
  it("turns wall-clock time into the right moment, winter and summer", () => {
    expect(iso(zonedToUtc("2026-12-15", 540, NY))).toBe("2026-12-15T14:00:00.000Z");
    expect(iso(zonedToUtc("2026-07-15", 540, NY))).toBe("2026-07-15T13:00:00.000Z");
    expect(iso(zonedToUtc("2026-12-15", 540, "America/Los_Angeles"))).toBe("2026-12-15T17:00:00.000Z");
    expect(iso(zonedToUtc("2026-12-15", 540, "Europe/Rome"))).toBe("2026-12-15T08:00:00.000Z");
  });
  it("handles the clock-change day", () => {
    // 8 Mar 2026: New York jumps from EST to EDT at 2 AM
    expect(iso(zonedToUtc("2026-03-08", 540, NY))).toBe("2026-03-08T13:00:00.000Z");
    expect(iso(zonedToUtc("2026-03-07", 540, NY))).toBe("2026-03-07T14:00:00.000Z");
  });
  it("knows the day in a zone", () => {
    expect(dayIn(Date.parse("2026-12-15T03:00:00Z"), NY)).toEqual({ day: "2026-12-14", dow: 1 });
  });
});

describe("free times", () => {
  it("offers 9-5 Mon-Fri on the quarter hour, a whole meeting long", () => {
    const s = freeSlots(base, [], MON_8AM);
    const monday = s.filter((t) => dayIn(t, NY).day === "2026-12-14");
    expect(iso(monday[0])).toBe("2026-12-14T14:00:00.000Z"); // 9:00
    expect(iso(monday[monday.length - 1])).toBe("2026-12-14T21:30:00.000Z"); // 4:30, ends at 5
    expect(monday.length).toBe(31);
    // no weekend
    expect(s.some((t) => [0, 6].includes(dayIn(t, NY).dow))).toBe(false);
  });

  it("leaves out busy times plus the gap around them", () => {
    const busy = [{ start: Date.parse("2026-12-14T15:00:00Z"), end: Date.parse("2026-12-14T16:00:00Z") }]; // 10-11
    const s = freeSlots({ ...base, buffer_min: 15 }, busy, MON_8AM).filter((t) => dayIn(t, NY).day === "2026-12-14").map(iso);
    expect(s).toContain("2026-12-14T14:00:00.000Z"); // 9:00-9:30 fine
    expect(s).not.toContain("2026-12-14T14:30:00.000Z"); // 9:30-10:00 runs into the 15-min gap
    expect(s).not.toContain("2026-12-14T15:30:00.000Z");
    expect(s).not.toContain("2026-12-14T16:00:00.000Z"); // 11:00 inside the gap after
    expect(s).toContain("2026-12-14T16:15:00.000Z");
  });

  it("respects minimum notice and how far ahead", () => {
    const s = freeSlots({ ...base, notice_hours: 4, days_ahead: 1 }, [], MON_8AM);
    expect(Math.min(...s)).toBeGreaterThanOrEqual(MON_8AM + 4 * 3600000);
    expect(Math.max(...s)).toBeLessThanOrEqual(MON_8AM + 86400000);
  });

  it("uses the rep's own time zone", () => {
    const s = freeSlots({ ...base, time_zone: "America/Los_Angeles" }, [], MON_8AM);
    expect(iso(s[0])).toBe("2026-12-14T17:00:00.000Z"); // 9 AM Pacific
  });

  it("ignores all-day events as busy", () => {
    expect(busyFrom([{ start: "2026-12-14", end: "2026-12-15", allDay: true }, { start: "2026-12-14T15:00:00Z", end: "2026-12-14T16:00:00Z", allDay: false }])).toHaveLength(1);
  });
});

describe("settings", () => {
  it("accepts good settings and rejects bad ones", () => {
    expect(cleanSettings({ ...BOOKING_DEFAULTS, slug: "joseph-saracino" }).ok).toBe(true);
    expect(cleanSettings({ ...BOOKING_DEFAULTS, slug: "Bad Name" })).toEqual({ ok: false, error: "slug" });
    expect(cleanSettings({ ...BOOKING_DEFAULTS, slug: "ok-name", start_min: 1020, end_min: 540 })).toEqual({ ok: false, error: "hours" });
    expect(cleanSettings({ ...BOOKING_DEFAULTS, slug: "ok-name", days: [] })).toEqual({ ok: false, error: "days" });
    expect(cleanSettings({ ...BOOKING_DEFAULTS, slug: "ok-name", time_zone: "Mars/Base" })).toEqual({ ok: false, error: "zone" });
  });
  it("snaps odd values to the allowed lists", () => {
    const r = cleanSettings({ ...BOOKING_DEFAULTS, slug: "ok-name", meeting_min: 37, buffer_min: 999 });
    expect(r.ok && r.value.meeting_min).toBe(30);
    expect(r.ok && r.value.buffer_min).toBe(0);
  });
  it("reads times", () => {
    expect(parseHm("9:00")).toBe(540);
    expect(parseHm("17:30")).toBe(1050);
    expect(parseHm("25:00")).toBeNull();
  });
});

describe("page language", () => {
  it("follows ?lang, then the browser", () => {
    expect(bookingLang("it", "en-US")).toBe("it");
    expect(bookingLang(undefined, "it-IT,it;q=0.9,en;q=0.8")).toBe("it");
    expect(bookingLang(undefined, "en-US,en;q=0.9")).toBe("en");
    expect(bookingLang(undefined, null)).toBe("en");
  });
});
