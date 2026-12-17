import { describe, expect, it } from "vitest";
import { cleanZone, zonedIso, zoneHm, zoneName, zoneYmd } from "@/lib/time-zones";
import { localDate, localDayStart } from "@/lib/dates";
import { whenToIso } from "@/lib/when";

describe("each AE's own time zone", () => {
  it("reads a picked time on the AE's clock", () => {
    // 10:00 in Houston (CST, UTC-6) and Los Angeles (PST, UTC-8) in December
    expect(zonedIso("2026-12-17", "10:00", "America/Chicago")).toBe("2026-12-17T16:00:00.000Z");
    expect(zonedIso("2026-12-17", "10:00", "America/Los_Angeles")).toBe("2026-12-17T18:00:00.000Z");
    expect(zonedIso("2026-07-01", "09:00", "America/Phoenix")).toBe("2026-07-01T16:00:00.000Z"); // no DST in Arizona
    expect(zonedIso("2026-12-17", "09:00", "Pacific/Honolulu")).toBe("2026-12-17T19:00:00.000Z");
  });
  it("handles clock-change days", () => {
    expect(zonedIso("2026-03-08", "09:00", "America/New_York")).toBe("2026-03-08T13:00:00.000Z"); // EDT starts that morning
    expect(zonedIso("2026-11-01", "09:00", "America/Chicago")).toBe("2026-11-01T15:00:00.000Z"); // back to CST
  });
  it("shows a moment on the AE's clock", () => {
    const d = new Date("2026-12-17T03:30:00Z");
    expect(zoneYmd(d, "America/New_York")).toBe("2026-12-16");
    expect(zoneHm(d, "America/New_York")).toBe("22:30");
    expect(zoneYmd(d, "Europe/Rome")).toBe("2026-12-17");
    expect(zoneHm(d, "Europe/Rome")).toBe("04:30");
  });
  it("puts today and midnight in the AE's zone", () => {
    const lateEvening = new Date("2026-12-17T05:30:00Z"); // 11:30 PM in Houston, 12:30 AM in New York
    expect(localDate(lateEvening, "America/Chicago")).toBe("2026-12-16");
    expect(localDate(lateEvening)).toBe("2026-12-17"); // office default stays Eastern
    expect(localDayStart("2026-12-17", "America/Los_Angeles")).toBe("2026-12-17T08:00:00.000Z");
    expect(localDayStart("2026-12-17")).toBe("2026-12-17T05:00:00.000Z");
    expect(whenToIso("2026-12-17", "09:00", "America/Denver")).toBe("2026-12-17T16:00:00.000Z");
  });
  it("keeps only real zones", () => {
    expect(cleanZone("America/Mexico_City")).toBe("America/Mexico_City");
    expect(cleanZone("Mars/Base")).toBeNull();
    expect(cleanZone("")).toBeNull();
    expect(cleanZone(42)).toBeNull();
    expect(zoneName("America/Chicago", "en")).toMatch(/Central/);
    expect(zoneName("America/Bogota", "en")).toBe("Bogota");
  });
});
