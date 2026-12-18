import { describe, expect, it } from "vitest";
import { feeFor, zoneOf, zonesWith } from "@/lib/delivery";
import { csvUrl, matchStock, parseCsv, readStock } from "@/lib/stock-sheet";

describe("delivery by zone", () => {
  it("finds the zone by district and charges its %", () => {
    expect(zoneOf("Miraflores")?.key).toBe("z1");
    expect(zoneOf("Punta Hermosa")?.key).toBe("z4");
    expect(zoneOf("Trujillo")).toBeNull();
    expect(feeFor(200, zoneOf("San Borja"))).toBe(10);
  });
  it("uses the saved %", () => {
    expect(zonesWith("4,8,10,20")[3].pct).toBe(20);
    expect(zonesWith(null)[0].pct).toBe(5);
  });
});

describe("stock sheet", () => {
  it("turns a Sheets link into its CSV link", () => {
    expect(csvUrl("https://docs.google.com/spreadsheets/d/abc_1/edit#gid=42")).toBe("https://docs.google.com/spreadsheets/d/abc_1/export?format=csv&gid=42");
  });
  it("reads code and units and matches products", () => {
    const rows = parseCsv('Inventario dic,,\nCódigo,Producto,Cantidad\nGOR-TC-BE,"Gorra, beige",12\n,Polo Sunset Bowls,3\nXX-1,Otro,1\n');
    const sheet = readStock(rows);
    expect(sheet).toHaveLength(3);
    const { found, unknown } = matchStock([{ id: "a", sku: "GOR-TC-BE", name: "Gorra Trippy Crab beige" }, { id: "b", sku: "POL-SB", name: "Polo Sunset Bowls" }], sheet);
    expect(found.get("a")).toBe(12);
    expect(found.get("b")).toBe(3);
    expect(unknown).toEqual(["XX-1"]);
  });
});
