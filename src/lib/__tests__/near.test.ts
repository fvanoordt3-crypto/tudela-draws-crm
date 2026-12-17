import { describe, expect, it } from "vitest";
import { directionsUrl, distLabel, findTown, nearestTown, placeAccount, sortByDistance, type NearAccount } from "@/lib/near";
import type { Places } from "@/lib/territory-map";

const places: Places = {
  cities: { "TX|houston": [29.76, -95.37], "TX|katy": [29.79, -95.82], "TX|dallas": [32.78, -96.8], "FL|miami": [25.77, -80.19] },
  states: { TX: [31.0, -99.0], FL: [28.0, -82.0], NJ: [40.1, -74.5] },
};
const acc = (p: Partial<NearAccount>): NearAccount => ({ id: p.name ?? "x", name: "x", account_type: "prospect", tier: null, address: null, city: null, province: null, geo: null, ...p });
const houston = { lat: 29.76, lon: -95.37 };

describe("near me", () => {
  it("uses the saved street point first, then the town, then a contact's town, then the state", () => {
    expect(placeAccount(places, acc({ geo: { lat: 1, lon: 2 }, city: "Katy", province: "TX" }))?.precision).toBe("exact");
    expect(placeAccount(places, acc({ city: "Katy", province: "tx" }))?.precision).toBe("town");
    const viaContact = placeAccount(places, acc({ city: "Nowhere", contactCity: "Dallas", province: "TX" }));
    expect(viaContact?.precision).toBe("town");
    expect(viaContact?.town).toBe("Dallas");
    expect(placeAccount(places, acc({ province: "NJ" }))?.precision).toBe("state");
    expect(placeAccount(places, acc({ city: "Miami" }))).toBeNull(); // no state: can't tell which Miami
  });

  it("a failed lookup (no lat) falls back to the town", () => {
    expect(placeAccount(places, acc({ geo: { q: "1 Main St" }, city: "Katy", province: "TX" }))?.precision).toBe("town");
  });

  it("sorts nearest first and puts state-only accounts last with no distance", () => {
    const out = sortByDistance(places, [
      acc({ name: "Dallas Deli", city: "Dallas", province: "TX" }),
      acc({ name: "Somewhere TX", province: "TX" }),
      acc({ name: "Katy Market", city: "Katy", province: "TX" }),
      acc({ name: "Houston Foods", city: "Houston", province: "TX" }),
    ], houston);
    expect(out.map((p) => p.account.name)).toEqual(["Houston Foods", "Katy Market", "Dallas Deli", "Somewhere TX"]);
    expect(out[0].km).toBeLessThan(1);
    expect(out[3].km).toBeNull();
  });

  it("names the town the rep is in", () => {
    expect(nearestTown(places, { lat: 29.8, lon: -95.8 })).toMatchObject({ town: "Katy", state: "TX" });
    expect(nearestTown(places, { lat: 45, lon: 10 })).toBeNull(); // Italy: no US town close by
  });

  it("finds a typed town", () => {
    expect(findTown(places, "katy tx")?.label).toBe("Katy, TX");
    expect(findTown(places, "Houston, TX")?.point).toEqual({ lat: 29.76, lon: -95.37 });
    expect(findTown(places, "Houston")).toBeNull();
    expect(findTown(places, "Atlantis, TX")).toBeNull();
  });

  it("labels distance in miles and builds a free directions link", () => {
    expect(distLabel(0.5)).toBe("0.3 mi");
    expect(distLabel(100)).toBe("62 mi");
    expect(directionsUrl({ name: "Katy Market", address: null, city: "Katy", province: "TX" })).toContain("destination=Katy+Market%2C+Katy%2C+TX");
    expect(directionsUrl({ name: "X", address: "1 Main St", city: "Katy", province: "TX" })).toContain("destination=1+Main+St%2C+Katy%2C+TX");
  });
});
