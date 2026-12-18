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
  it("reads Tudela's customer Excel (BD CLIENTES): status, origin, cost, DNI, district", () => {
    const h = ["Cliente", "Status", "Tipo", "Codigo Promocional", "Sexo", "Edad", "Documento de Identidad", "DNI", "Telefono", "Correo", "Origen", "Fecha de ingreso lead", "Distrito", "Realizar entrega en:", "Tipo de producto", "Diseño", "# de productos", "Precio Total", "Precio Unitario", "Fecha de pago", "Banco Transferencia", "EGRESO", "CANTIDAD", "TOTAL", "UTILIDAD"];
    const row = (o: Record<string, unknown>) => h.map((k) => o[k] ?? "");
    const r = salesFromSheet(h, [
      row({ Cliente: "Ana  Pérez", Status: "Concretado", Tipo: "Persona", DNI: 1234567, Telefono: 987654321, Origen: "AD IG", "Fecha de pago": "15/02/25", Distrito: "Surco", "Tipo de producto": "Toalla de Microfibra Grande", "Diseño": "Mirror Waves", "# de productos": 1, "Precio Total": 160, "Precio Unitario": 160, "Banco Transferencia": "Yape", EGRESO: 80, CANTIDAD: 1, TOTAL: 80 }),
      row({ Cliente: "Ana  Pérez", Status: "Concretado", Telefono: 987654321, Origen: "AD IG", Distrito: "Surco", "Tipo de producto": "Toalla de Microfibra Grande", "Diseño": "Mirror Waves", "# de productos": 1, "Precio Total": 160, EGRESO: 80, CANTIDAD: 1 }),
      row({ Cliente: "Surf Shop SAC", Status: "Pendiente Envío", Tipo: "Empresa", Origen: "WSP REFERIDOS", "Fecha de pago": "2025-03-01", Distrito: "Arequipa", "Tipo de producto": "Polo", "# de productos": 2, "Precio Total": 138, EGRESO: 34, CANTIDAD: 2 }),
    ], "BASE DE DATOS.xlsx");
    expect(r.sales).toHaveLength(3);
    expect(r.sales[0]).toMatchObject({ name: "Ana Pérez", date: "2025-02-15", status: "done", origin: "Anuncio Instagram", channel: "instagram", cost: 80, total: 160, dni: "01234567", dept: "LI", items: "Toalla de Microfibra Grande Mirror Waves", payment: "Yape", kind: "person" });
    // No date: takes the row above, and the identical second towel stays a separate sale.
    expect(r.sales[1]).toMatchObject({ date: "2025-02-15", nth: 2 });
    expect(r.sales[2]).toMatchObject({ status: "to_ship", origin: "WhatsApp referidos", cost: 68, qty: 2, dept: "AR", kind: "business", items: "2 Polo" });
    expect(r.issues.some((i) => i.row === 3 && /sin fecha/.test(i.text))).toBe(true);
  });
});

describe("deptOf: cities outside Lima", () => {
  it("knows the beach towns and cities customers write", async () => {
    const { deptOf } = await import("../sales-import");
    expect(deptOf("Trujillo")).toBe("LL");
    expect(deptOf("Máncora")).toBe("PI");
    expect(deptOf("Punta Hermosa")).toBe("LI");
    expect(deptOf("Berlin")).toBe("");
  });
});
