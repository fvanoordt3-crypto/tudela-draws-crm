import { describe, expect, it } from "vitest";
import { googleRouteUrl, stopQuery } from "@/lib/route";

const s = (p: Partial<Parameters<typeof stopQuery>[0]>) => ({ label: "x", address: null, company: null, city: null, state: null, ...p });

describe("route", () => {
  it("prefers the street address, then business name and town", () => {
    expect(stopQuery(s({ address: "12 Main St", city: "Houston", state: "TX" }))).toBe("12 Main St, Houston, TX");
    expect(stopQuery(s({ company: "Gulf Coast Gourmet", city: "Houston", state: "TX" }))).toBe("Gulf Coast Gourmet, Houston, TX");
    expect(stopQuery(s({}))).toBeNull();
  });

  it("builds a Google Maps link with waypoints and the last stop as destination", () => {
    const url = googleRouteUrl([s({ company: "A", city: "Austin", state: "TX" }), s({ company: "B", city: "Dallas", state: "TX" })])!;
    const u = new URL(url);
    expect(u.hostname).toBe("www.google.com");
    expect(u.searchParams.get("destination")).toBe("B, Dallas, TX");
    expect(u.searchParams.get("waypoints")).toBe("A, Austin, TX");
    expect(googleRouteUrl([s({})])).toBeNull();
  });
});

import { censusUrl, driveMinutes, nearestOrder, parseCensus, planDay } from "@/lib/route";

describe("day fit", () => {
  const santaMonica = { lat: 34.0195, lon: -118.4912 };
  const pasadena = { lat: 34.1478, lon: -118.1445 };
  const longBeach = { lat: 33.7701, lon: -118.1937 };
  const venice = { lat: 33.985, lon: -118.4695 };

  it("estimates city drives slower than highway drives", () => {
    expect(driveMinutes(0)).toBe(0);
    const across = driveMinutes(35); // Santa Monica to Pasadena, straight line
    expect(across).toBeGreaterThan(55);
    expect(across).toBeLessThan(90);
    expect(driveMinutes(300) / 300).toBeLessThan(driveMinutes(10) / 10);
  });

  it("flags a day of criss-crossing LA that does not fit", () => {
    const zigzag = planDay([santaMonica, pasadena, venice, longBeach, santaMonica, pasadena], 60);
    expect(zigzag.fits).toBe(false);
    const easy = planDay([santaMonica, venice], 45);
    expect(easy.fits).toBe(true);
    expect(easy.legs).toHaveLength(1);
    expect(planDay([santaMonica, null, pasadena], 30).driveMin).toBe(0);
  });

  it("orders stops by nearest next", () => {
    const s = (name: string, point: { lat: number; lon: number }) => ({ name, point });
    const order = nearestOrder([s("SM", santaMonica), s("PAS", pasadena), s("VEN", venice), s("LB", longBeach)]).map((x) => x.name);
    expect(order[0]).toBe("SM");
    expect(order[1]).toBe("VEN");
  });

  it("reads the Census geocoder answer", () => {
    expect(censusUrl("12 Main St, Houston, TX")).toContain("onelineaddress?address=12+Main+St%2C+Houston%2C+TX");
    expect(parseCensus({ result: { addressMatches: [{ coordinates: { x: -95.36, y: 29.76 } }] } })).toEqual({ lat: 29.76, lon: -95.36 });
    expect(parseCensus({ result: { addressMatches: [] } })).toBeNull();
    expect(parseCensus(null)).toBeNull();
  });
});
