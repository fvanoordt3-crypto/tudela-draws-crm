import { describe, expect, it } from "vitest";
import { fromApollo, stateCode } from "../apollo";

describe("fromApollo", () => {
  it("maps Apollo's person to form fields", () => {
    const p = fromApollo({ person: { first_name: "Franco", last_name: "Venord", title: "Owner", email: "Franco@Shop.com", linkedin_url: "http://www.linkedin.com/in/fv", city: "Austin", state: "Texas", country: "United States", match_confidence: "high", organization: { name: "Shop", website_url: "http://shop.com", phone: "+1 512-555-0100" } } });
    expect(p).toMatchObject({ first_name: "Franco", job_title: "Owner", email: "franco@shop.com", company: "Shop", state: "TX", country: "US", company_phone: "+1 512-555-0100", confidence: "high" });
  });
  it("drops locked or placeholder emails", () => {
    expect(fromApollo({ person: { email: "email_not_unlocked@domain.com" } })?.email).toBe("");
  });
  it("returns null when nobody matched", () => {
    expect(fromApollo({ person: null })).toBeNull();
    expect(fromApollo({})).toBeNull();
  });
  it("no US state for people abroad", () => {
    expect(fromApollo({ person: { state: "Lombardy", country: "Italy" } })).toMatchObject({ state: "", country: "IT" });
  });
});

describe("stateCode", () => {
  it("accepts names and codes", () => {
    expect(stateCode("New York")).toBe("NY");
    expect(stateCode("FL")).toBe("FL");
    expect(stateCode("")).toBe("");
  });
});
