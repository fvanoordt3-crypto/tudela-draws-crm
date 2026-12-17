import { describe, expect, it } from "vitest";
import { parseChannel, parseDate, parseMoney, saleFromStoreOrder, salesFromSheet } from "@/lib/sales-import";

describe("sales import", () => {
  it("reads a WhatsApp / IG sales log in Spanish", () => {
    const h = ["Fecha", "Cliente", "Celular", "Instagram", "Producto", "Cantidad", "Total S/", "Canal", "Vendedor", "Departamento"];
    const r = salesFromSheet(h, [["03/12/2026", "Ana Pérez", "987 654 321", "@ana.surf", "Toalla felpa Golden Panic", 2, "S/ 129", "IG", "Bruno", "Piura"]], "ventas.xlsx");
    expect(r.missing).toEqual([]);
    expect(r.sales[0]).toMatchObject({ date: "2026-12-03", name: "Ana Pérez", instagram: "ana.surf", items: "2 Toalla felpa Golden Panic", total: 129, channel: "instagram", seller: "Bruno", dept: "PI" });
  });
  it("joins the lines of one Shopify order", () => {
    const h = ["Name", "Email", "Created at", "Lineitem quantity", "Lineitem name", "Lineitem price", "Total", "Billing Name", "Billing Phone"];
    const rows = [["#1001", "a@b.pe", "2026-12-01 10:00:00 -0500", 1, "Polo Trippy Sun", 69, 118, "Luis Paz", "+51 999 888 777"], ["#1001", "", "", 1, "Gorra Trippy Sun", 49, "", "", ""]];
    const r = salesFromSheet(h, rows, "orders_export_shopify.csv");
    expect(r.sales).toHaveLength(1);
    expect(r.sales[0]).toMatchObject({ ref: "1001", items: "Polo Trippy Sun, Gorra Trippy Sun", total: 118, channel: "web", name: "Luis Paz", date: "2026-12-01" });
  });
  it("parses money, dates and channels", () => {
    expect(parseMoney("S/ 1,234.50")).toBe(1234.5);
    expect(parseMoney("1.234,50")).toBe(1234.5);
    expect(parseMoney("69,90")).toBe(69.9);
    expect(parseDate(46000)).toBe("2025-12-09");
    expect(parseDate("7-1-27")).toBe("2027-01-07");
    expect(parseChannel("wsp")).toBe("whatsapp");
    expect(parseChannel("", "Feria Jockey dic.xlsx")).toBe("popup");
  });
  it("reads a store order webhook", () => {
    const s = saleFromStoreOrder({ name: "#1002", created_at: "2026-12-10T12:00:00-05:00", email: "X@Y.PE", total_price: "148.00", customer: { first_name: "Sol", last_name: "Rey" }, line_items: [{ name: "Toalla delgada INTI", quantity: 2 }], shipping_address: { city: "Trujillo", province: "La Libertad" } });
    expect(s).toMatchObject({ ref: "1002", date: "2026-12-10", email: "x@y.pe", total: 148, items: "2 Toalla delgada INTI", dept: "LL", name: "Sol Rey" });
  });
});
