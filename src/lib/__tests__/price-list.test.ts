import { describe, expect, it } from "vitest";
import { priceRuleFor } from "../price-list";

describe("priceRuleFor", () => {
  it.each([
    ["DISTRIBUTOR FOB", "price", false],
    ["DISTIBUTOR FOB", "price", false], // typo in the roster
    ["DISTRIBUTOR DELIVERED", "dist_delivered", false],
    ["DISTRIBUTOR DEL", "dist_delivered", false],
    ["RETAIL DELIVERED", "retail_delivered", false],
    ["RETAIL FOB", "retail_fob", false],
    ["FOB (DOMESTIC)", "price", false],
    ["SPECIAL", null, true],
    ["SPECIAL FOB", "price", true],
    ["SPECIAL - DEL", "dist_delivered", true],
    ["SPECIAL (DELIVERED)", "dist_delivered", true],
    ["SPECIAL DIST FOB", "price", true],
    ["SPECIAL DIST DEL", "dist_delivered", true],
    ["DISTRIBUTOR FOB-Special", "price", true],
    ["SPECIAL-NO HISTORY", null, true],
    ["CHECK WITH MICHELE", null, false],
    ["ACCOUNT IS NOT SET UP", null, false],
    ["", null, false],
    [null, null, false],
  ])("%s", (input, column, special) => {
    expect(priceRuleFor(input)).toEqual({ column, special });
  });
});
