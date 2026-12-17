import { describe, expect, it } from "vitest";
import { passedBy } from "@/lib/assignment";

const names = new Map([["d", "David Mingozzi"], ["j", "Joseph Saracino"]]);

describe("passedBy", () => {
  it("names the colleague who handed it over, and when", () => {
    expect(passedBy({ assigned_to: "j", assigned_by: "d", assigned_at: "2026-12-11T15:00:00Z" }, { names })).toEqual({ name: "David Mingozzi", at: "2026-12-11T15:00:00Z" });
  });
  it("is empty for territory-rule records and old hand picks with no stamp", () => {
    expect(passedBy({}, { names })).toBeNull();
    expect(passedBy({ assigned_to: "j" }, { names })).toBeNull();
    expect(passedBy(null, { names })).toBeNull();
  });
});
