import { describe, expect, it } from "vitest";
import { mapProductHeaders, parseMoney, rowsToProducts } from "@/lib/catalog";

describe("catalog import", () => {
  it("maps common price list headers", () => {
    expect(mapProductHeaders(["Item #", "Product Name", "Case Pack", "Distributor Price", "SRP", "UPC", "Shelf Life"]))
      .toEqual(["sku", "name", "pack_size", "price", "retail_price", "upc", "shelf_life"]);
  });
  it("uses Description as the name when there is no name column", () => {
    expect(mapProductHeaders(["Code", "Description", "Price"])).toEqual(["sku", "name", "price"]);
  });
  it("reads money in US and Italian formats", () => {
    expect(parseMoney("$1,234.50")).toBe(1234.5);
    expect(parseMoney("12,90")).toBe(12.9);
    expect(parseMoney(7)).toBe(7);
    expect(parseMoney("")).toBeNull();
    expect(parseMoney("n/a")).toBeNull();
  });
  it("turns rows into products and skips blank rows", () => {
    const p = rowsToProducts(["SKU", "Product", "Price"], [["SAL-01", "Salamino Piccante", "$89.00"], ["", "", ""]]);
    expect(p).toHaveLength(1);
    expect(p[0]).toMatchObject({ sku: "SAL-01", name: "Salamino Piccante", price: 89 });
  });
});

describe("four FOB prices", () => {
  it("maps the team's price list headers", async () => {
    const { mapProductHeaders } = await import("@/lib/catalog");
    expect(mapProductHeaders(["Item", "Product", "Distributor FOB", "Distributor Delivered", "Retail FOB", "Retail Delivered", "SRP"]))
      .toEqual(["sku", "name", "price", "dist_delivered", "retail_fob", "retail_delivered", "retail_price"]);
    expect(mapProductHeaders(["Product", "Dist. FOB", "Dist. Deliver", "Retail FOB price", "Retail deliver price"]))
      .toEqual(["name", "price", "dist_delivered", "retail_fob", "retail_delivered"]);
  });
});
