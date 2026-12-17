import { describe, expect, it } from "vitest";
import { findIssues, countIssues, type HealthContact } from "../data-health";

const NOW = new Date("2026-12-16T12:00:00Z");
let n = 0;
const c = (p: Partial<HealthContact> = {}): HealthContact => ({
  id: `c${++n}`, first_name: "Mario", last_name: "Rossi", full_name: "Mario Rossi", email: `m${n}@acme.com`, email_status: "valid",
  phone: null, mobile: null, company_id: "co1", company_name: "Acme Foods", province: "NY", status: "lead",
  next_step_at: "2026-12-20", last_contacted_at: "2026-12-01T00:00:00Z", created_at: "2026-12-10T00:00:00Z", tags: [], ...p,
});

describe("data health", () => {
  it("a complete record has no issues", () => {
    expect(findIssues([c()], NOW).size).toBe(0);
  });
  it("flags a quick add with gaps", () => {
    const x = c({ last_name: "", full_name: "mario", email: null, company_id: null, company_name: null, province: null, next_step_at: null });
    const got = findIssues([x], NOW).get(x.id)!.issues;
    expect(got).toEqual(expect.arrayContaining(["unreachable", "name", "no_company", "no_state", "no_next_step"]));
  });
  it("flags typo and bounced emails and short phones", () => {
    const a = c({ email: "mario@acme", phone: "+1 555 1234" });
    const b = c({ first_name: "Luca", full_name: "Luca Rossi", email_status: "bounced", mobile: "212 555 1234" });
    const f = findIssues([a, b], NOW);
    expect(f.get(a.id)!.issues).toEqual(expect.arrayContaining(["bad_email", "bad_phone", "unreachable"]));
    expect(f.get(b.id)!.issues).toEqual(["bad_email"]);
  });
  it("flags card scans to check and people never contacted", () => {
    const x = c({ tags: ["check-card"], last_contacted_at: null, created_at: "2026-11-01T00:00:00Z" });
    expect(findIssues([x], NOW).get(x.id)!.issues).toEqual(["card_check", "never_contacted"]);
  });
  it("foreign contacts don't need a US state", () => {
    expect(findIssues([c({ province: null, custom: { country: "IT" } })], NOW).size).toBe(0);
  });
  it("finds duplicates by email and by name at the same company", () => {
    const a = c({ email: "same@acme.com" });
    const b = c({ email: "SAME@acme.com", first_name: "M.", full_name: "M. Rossi" });
    const d1 = c({ first_name: "Giovanni", last_name: "Bianchi", full_name: "Giovanni Bianchi", email: null, phone: "2125550000" });
    const d2 = c({ first_name: "Giovanni", last_name: "Bianchi", full_name: "Giovanni Bianchi", email: "gb@acme.com" });
    const f = findIssues([a, b, d1, d2], NOW);
    expect(f.get(a.id)!.issues).toContain("duplicate");
    expect(f.get(b.id)!.twin?.id).toBe(a.id);
    expect(f.get(d2.id)!.issues).toContain("duplicate");
    expect(countIssues(f).duplicate).toBe(4);
  });
});
