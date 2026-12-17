import { describe, expect, it } from "vitest";
import { moneyTyping } from "../money-typing";
import { previousPage, stepTrail } from "../nav-trail";
import { isPicked, togglePick, DEFAULT_SEGMENT } from "../campaign-segment";
import { personalEmail } from "../personal-email";
import { buildEmail } from "../campaign-email";

describe("deal value while typing", () => {
  it.each([["10000", "10,000"], ["1234567", "1,234,567"], ["1234.5", "1,234.5"], ["1234.567", "1,234.56"], ["$5,000", "5,000"], ["", ""], [".5", "0.5"], ["007", "7"], ["0", "0"], ["abc", ""]])("%s -> %s", (a, b) => {
    expect(moneyTyping(a)).toBe(b);
  });
  it("is stable when re-formatted", () => {
    expect(moneyTyping(moneyTyping("98765.4"))).toBe("98,765.4");
  });
});

describe("back link trail", () => {
  it("company -> contact: back goes to the company", () => {
    let t: string[] = [];
    for (const p of ["/", "/companies/a", "/contacts/x"]) t = stepTrail(t, p);
    expect(previousPage(t, "/contacts/x")).toBe("/companies/a");
  });
  it("going back drops the step, so back again goes further back", () => {
    let t: string[] = [];
    for (const p of ["/deals", "/companies/a", "/contacts/x", "/companies/a"]) t = stepTrail(t, p);
    expect(t).toEqual(["/deals", "/companies/a"]);
    expect(previousPage(t, "/companies/a")).toBe("/deals");
  });
  it("works before the visit is recorded (page effects run first)", () => {
    expect(previousPage(["/deals", "/companies"], "/companies/a")).toBe("/companies");
    expect(previousPage(["/deals", "/companies/a", "/contacts/x"], "/companies/a")).toBe("/deals");
    expect(previousPage(["/a", "/b", "/c"], "/a")).toBe("/c");
  });
  it("opened directly: no previous page", () => {
    expect(previousPage(stepTrail([], "/contacts/x"), "/contacts/x")).toBeNull();
  });
  it("a refresh of the same page changes nothing", () => {
    expect(stepTrail(["/a", "/b"], "/b")).toEqual(["/a", "/b"]);
  });
  it("keeps at most 30 pages", () => {
    let t: string[] = [];
    for (let i = 0; i < 50; i++) t = stepTrail(t, `/contacts/${i}`);
    expect(t).toHaveLength(30);
  });
});

describe("campaign: a person added by hand is included", () => {
  it("adding someone by search puts them in the hand-picked list", () => {
    const s = togglePick({ ...DEFAULT_SEGMENT, pickOnly: true }, "lucia", false, true);
    expect(s.include).toContain("lucia");
    expect(isPicked(s, "lucia", false)).toBe(true);
  });
});

describe("email preview", () => {
  it("one-to-one: paragraphs and attachment links, no marketing footer", () => {
    const { html } = personalEmail("Hi Lucía,\n\nPrice list attached.", [{ name: "Price list.pdf", url: "#", kind: "PDF" }]);
    expect(html).toContain("Hi Lucía,");
    expect(html).toContain("Price list.pdf");
    expect(html).not.toContain("Unsubscribe");
  });
  it("campaign: footer and unsubscribe are shown", () => {
    const { html } = buildEmail("Hi Maria", { unsubscribeUrl: "#", address: "", sender: "Franco" });
    expect(html).toContain("Unsubscribe");
    expect(html).toContain("Franco");
  });
  it("escapes what the rep types", () => {
    expect(personalEmail("<b>x</b>").html).toContain("&lt;b&gt;");
  });
});
