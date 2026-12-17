import { describe, expect, it } from "vitest";
import { CAMPAIGN_TEMPLATES, templateChoices } from "../campaign-templates";

describe("templateChoices (Email tab and contact email share one list)", () => {
  it("has every ready-made B2B template plus the team's saved ones, in the rep's language", () => {
    const list = templateChoices("it", [{ id: "m1", name: "Mio", subject: "Ciao {first}", body: "Testo" }]);
    const b2b = CAMPAIGN_TEMPLATES.filter((t) => t.category !== "consumer");
    expect(list).toHaveLength(b2b.length + 1);
    expect(list[0].name).toBe(b2b[0].it.name);
    expect(list.at(-1)).toEqual({ id: "m1", category: "general", name: "Mio", subject: "Ciao {first}", body: "Testo" });
  });
  it("leaves consumer (e-commerce) templates out unless asked", () => {
    expect(templateChoices("en", []).some((t) => t.category === "consumer")).toBe(false);
    expect(templateChoices("en", [], { consumer: true }).length).toBe(CAMPAIGN_TEMPLATES.length);
  });
});
