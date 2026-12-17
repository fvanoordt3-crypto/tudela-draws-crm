import { describe, expect, it } from "vitest";
import { dayRouteStops, type DayVisit } from "../plan-day";
import { googleRouteUrl } from "../route";

const v = (o: Partial<DayVisit>): DayVisit => ({ title: "Visit: X", due_at: null, name: null, address: null, city: null, state: null, ...o });

describe("drive this route", () => {
  it("orders the day's visits by time and builds one Google Maps link", () => {
    const stops = dayRouteStops([
      v({ title: "Visit: B", due_at: "2026-12-15T15:00:00Z", name: "B Market", address: "2 Elm St", city: "Austin", state: "TX" }),
      v({ title: "Visit: A", due_at: "2026-12-15T14:00:00Z", name: "A Deli", address: "1 Main St", city: "Austin", state: "TX" }),
    ]);
    expect(stops.map((s) => s.label)).toEqual(["A Deli", "B Market"]);
    const url = new URL(googleRouteUrl(stops)!);
    expect(url.pathname).toBe("/maps/dir/");
    expect(url.searchParams.get("waypoints")).toBe("1 Main St, Austin, TX");
    expect(url.searchParams.get("destination")).toBe("2 Elm St, Austin, TX");
    expect(url.searchParams.get("travelmode")).toBe("driving");
    expect(url.searchParams.has("origin")).toBe(false); // Maps starts from where the phone is
  });
  it("uses the meeting place from Plan a day; a bare name keeps the town", () => {
    const [a, b] = dayRouteStops([
      v({ title: "Visit: A Deli · at Starbucks", due_at: "1", name: "A Deli", address: "1 Main St", city: "Austin", state: "TX" }),
      v({ title: "Visita: B · presso 5 Oak Ave, Dallas, TX", due_at: "2", name: "B", city: "Austin", state: "TX" }),
    ]);
    expect(a).toMatchObject({ address: "Starbucks", city: "Austin", state: "TX" });
    expect(b).toMatchObject({ address: "5 Oak Ave, Dallas, TX", city: null, state: null });
  });
  it("counts the same place twice in a row once, and skips visits with nowhere to go", () => {
    const stops = dayRouteStops([
      v({ due_at: "1", name: "A", address: "1 Main St", city: "Austin", state: "TX" }),
      v({ due_at: "2", name: "A", address: "1 Main St", city: "Austin", state: "TX" }),
      v({ due_at: "3", name: "Nowhere" }),
    ]);
    expect(stops.length).toBe(2);
    const url = new URL(googleRouteUrl(stops)!); // a name with no address or town can't be driven to: left out
    expect(url.searchParams.get("destination")).toBe("1 Main St, Austin, TX");
    expect(url.searchParams.has("waypoints")).toBe(false);
  });
});
