import { describe, expect, it } from "vitest";
import { normalizeDomain, tidyWebsite } from "@/lib/normalize";

describe("tidyWebsite: no https:// needed, ever", () => {
  const cases: [string, string][] = [
    ["medicus.com.ar", "www.medicus.com.ar"],
    ["www.medicus.com.ar", "www.medicus.com.ar"],
    ["https://Medicus.com.ar/", "www.medicus.com.ar"],
    ["http://www.salumeriarossi.com/contatti?x=1", "www.salumeriarossi.com"],
    ["http//franco.com", "www.franco.com"],
    ["ww.franco.com", "www.franco.com"],
    ["wwww.franco.com", "www.franco.com"],
    ["www,franco,com", "www.franco.com"],
    ["  Franco.COM  ", "www.franco.com"],
    ["anna@salumeriarossi.com", "www.salumeriarossi.com"],
    ["www.w-foods.it", "www.w-foods.it"],
    ["franco", ""],
    ["", ""],
    ["not a site", ""],
  ];
  it.each(cases)("%s -> %s", (raw, want) => expect(tidyWebsite(raw)).toBe(want));
  it("domain for duplicate checks stays bare", () => {
    expect(normalizeDomain("https://www.medicus.com.ar/")).toBe("medicus.com.ar");
    expect(normalizeDomain("ww.medicus.com.ar")).toBe("medicus.com.ar");
  });
});
