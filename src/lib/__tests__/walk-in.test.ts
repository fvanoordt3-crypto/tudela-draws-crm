import { describe, expect, it } from "vitest";
import { buildWalkIn, touchText } from "@/lib/walk-in";

const act = (id: string, type: string, at: string, extra: Record<string, unknown> = {}) => ({ id, type, occurred_at: at, outcome: null, subject: null, body: null, note: null, contacts: { full_name: "Ann" }, profiles: { full_name: "David" }, ...extra });

describe("before you walk in", () => {
  const now = "2026-12-14T15:00:00.000Z";
  it("keeps the last 3 real touches, newest first, without notes or future bookings", () => {
    const b = buildWalkIn({
      company: { id: "c1", name: "Eataly", account_type: "customer", profiles: [{ full_name: "Joe" }] },
      people: [], deals: [], files: [], guestIds: [], now,
      acts: [
        act("a1", "call", "2026-12-01T10:00:00Z", { outcome: "reached", body: "Liked the pesto" }),
        act("a2", "note", "2026-12-13T10:00:00Z", { body: "internal" }),
        act("a3", "visit", "2026-12-10T10:00:00Z"),
        act("a4", "meeting", "2026-12-20T10:00:00Z"),
        act("a5", "email", "2026-12-12T10:00:00Z", { subject: "inv:abc", body: "Invite sent" }),
        act("a6", "sample", "2026-11-20T10:00:00Z", { body: "Pesto 6x, Burrata 2x" }),
      ],
    });
    expect(b.touches.map((t) => t.id)).toEqual(["a5", "a3", "a1"]);
    expect(b.touches[0].text).toBe("Invite sent");
    expect(b.touches[2]).toMatchObject({ outcome: "reached", by: "David", who: "Ann", text: "Liked the pesto" });
    expect(b.samples).toEqual([{ id: "a6", at: "2026-11-20T10:00:00Z", text: "Pesto 6x, Burrata 2x", who: "Ann" }]);
    expect(b.company).toEqual({ id: "c1", name: "Eataly", accountType: "customer", owner: "Joe" });
  });

  it("lists a sample once, under samples, not also as a touch", () => {
    const b = buildWalkIn({
      company: null, people: [], deals: [], files: [], guestIds: [], now,
      acts: [
        act("s1", "sample", "2026-12-14T10:00:00Z", { body: "SNS022 × 1" }),
        act("e1", "email", "2026-12-13T10:00:00Z", { body: "Invite sent" }),
      ],
    });
    expect(b.touches.map((t) => t.id)).toEqual(["e1"]);
    expect(b.samples.map((x) => x.id)).toEqual(["s1"]);
  });

  it("puts today's guests first, then who decides, then who buys", () => {
    const b = buildWalkIn({
      company: null, acts: [], deals: [], files: [], guestIds: ["p3"], now,
      people: [
        { id: "p1", full_name: "Buyer Bo", buying_role: "buyer", last_contacted_at: "2026-12-01" },
        { id: "p2", full_name: "Boss Al", buying_role: "decision_maker", mobile: "+1 555 0100" },
        { id: "p3", full_name: "Guest Gia", buying_role: "user" },
      ],
    });
    expect(b.people.map((p) => p.id)).toEqual(["p3", "p2", "p1"]);
    expect(b.people[0].guest).toBe(true);
    expect(b.people[1].phone).toBe("+1 555 0100");
  });

  it("lists open deals only and caps files at 4", () => {
    const b = buildWalkIn({
      company: null, acts: [], people: [], guestIds: [], now,
      deals: [{ id: "d1", name: "PL pasta", stage: "proposal", value: "12000", next_step: "Send price list" }, { id: "d2", name: "Old", stage: "won", value: 5 }, { id: "d3", name: "Gone", stage: "lost", value: 5 }],
      files: [1, 2, 3, 4, 5].map((n) => ({ id: `f${n}`, name: `f${n}.pdf`, kind: "quote", path: `accounts/c/u/${n}`, created_at: "2026-12-01" })),
    });
    expect(b.deals).toEqual([{ id: "d1", name: "PL pasta", stage: "proposal", value: 12000, nextStep: "Send price list" }]);
    expect(b.files).toHaveLength(4);
  });

  it("never shows CRM codes and trims long text", () => {
    expect(touchText({ subject: "cal:xyz", body: null })).toBeNull();
    expect(touchText({ subject: "Price list", body: "x" })).toBe("Price list");
    expect(touchText({ note: "  my   note ", body: "b" })).toBe("my note");
    expect(touchText({ body: "a".repeat(200) })!.length).toBe(138);
  });
});
