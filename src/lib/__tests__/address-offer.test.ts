import { describe, expect, it } from "vitest";
import { companyAddr, offerReason, parseStreetAddress, sameStreetAddress } from "@/lib/address-offer";

describe("parseStreetAddress", () => {
  it("reads a typed or picked US street address", () => {
    expect(parseStreetAddress("12 Main St, Vineland, NJ 08360")).toEqual({ street: "12 Main St", city: "Vineland", state: "NJ", zip: "08360" });
    expect(parseStreetAddress("Joe's Deli, 12 Main St, Vineland, New Jersey 08360, USA")).toEqual({ street: "12 Main St", city: "Vineland", state: "NJ", zip: "08360" });
    expect(parseStreetAddress("400 Oak Ave, Houston, TX")).toEqual({ street: "400 Oak Ave", city: "Houston", state: "TX", zip: "" });
    expect(parseStreetAddress("400 Oak Ave, Houston, TX, 77002")?.zip).toBe("77002");
  });
  it("ignores places that are not a street address", () => {
    for (const t of ["Starbucks", "Houston, TX", "https://meet.google.com/abc", "Starbucks, Houston, TX", "", "12 Main St, Vineland, Ontario"]) expect(parseStreetAddress(t)).toBeNull();
  });
});

describe("offerReason", () => {
  const typed = parseStreetAddress("12 Main Street, Vineland, NJ 08360");
  it("asks when the account has no address", () => expect(offerReason(null, typed)).toBe("missing"));
  it("does not ask for the same place written differently", () => {
    expect(offerReason({ street: "12 Main St.", city: "vineland", state: "nj", zip: "" }, typed)).toBeNull();
    expect(sameStreetAddress({ street: "1 N Oak Avenue", city: "X", state: "TX", zip: "77002" }, { street: "1 North Oak Ave", city: "X", state: "TX", zip: "77002-1234" })).toBe(true);
  });
  it("asks when it is different", () => expect(offerReason({ street: "9 Elm Rd", city: "Vineland", state: "NJ", zip: "08360" }, typed)).toBe("different"));
  it("never asks for nothing", () => expect(offerReason(null, null)).toBeNull());
});

describe("companyAddr", () => {
  it("splits the stored address and ZIP", () => {
    expect(companyAddr({ address: "12 Main St, 08360", city: "Vineland", province: "nj", custom: null })).toEqual({ street: "12 Main St", city: "Vineland", state: "NJ", zip: "08360" });
    expect(companyAddr({ address: "12 Main St", city: "Vineland", province: "NJ", custom: { zip: "08361" } }).zip).toBe("08361");
  });
});
