import { describe, expect, it } from "vitest";
import { cleanSegment, isPicked, togglePick } from "../campaign-segment";

const A = "11111111-1111-1111-1111-111111111111";
const B = "22222222-2222-2222-2222-222222222222";

describe("campaign recipients", () => {
  it("filter mode: everyone matched is ticked, unticking excludes, ticking an outsider includes", () => {
    let s = cleanSegment({});
    expect(isPicked(s, A, true)).toBe(true);
    s = togglePick(s, A, true, false);
    expect(s.exclude).toEqual([A]);
    expect(isPicked(s, A, true)).toBe(false);
    s = togglePick(s, A, true, true);
    expect(s.exclude).toEqual([]);
    s = togglePick(s, B, false, true);
    expect(s.include).toEqual([B]);
    expect(isPicked(s, B, false)).toBe(true);
  });
  it("pick-only mode: only people ticked by hand", () => {
    let s = cleanSegment({ pickOnly: true });
    expect(isPicked(s, A, true)).toBe(false);
    s = togglePick(s, A, true, true);
    expect(isPicked(s, A, true)).toBe(true);
    s = togglePick(s, A, true, false);
    expect(s.include).toEqual([]);
  });
  it("cleans bad ids and keeps the new filters", () => {
    const s = cleanSegment({ include: ["x", A, A], assigned: "bogus", country: "abroad", buyingRole: ["decision_maker"] });
    expect(s.include).toEqual([A]);
    expect(s.assigned).toBe("");
    expect(s.country).toBe("abroad");
    expect(s.buyingRole).toEqual(["decision_maker"]);
    expect(s.owner).toBe("all");
  });
});
