import { describe, expect, it } from "vitest";
import { earliestShip, isSliced, method, orderChecks, warningNote } from "@/lib/order-checks";
import type { CleanOrder, OrderLine, OrderRow } from "@/lib/orders";

const today = "2026-12-14"; // a Monday
const L = (sku: string, qty: number, extra: Partial<OrderLine> = {}): OrderLine => ({ sku, description: sku, qty, unit: "case", unit_price: 10, amount: qty * 10, ...extra });
const order = (lines: OrderLine[], extra: Partial<CleanOrder> = {}): CleanOrder => ({
  company_id: "c1", contact_id: null, deal_id: null, po_number: "PO1", delivery_date: "2027-01-15", ship_to: null, bill_to: null, payment_terms: null, notes: null,
  lines, total: lines.reduce((a, l) => a + (l.amount ?? 0), 0), total_cases: lines.reduce((a, l) => a + l.qty, 0), total_lbs: null, lbs_partial: false, estimated: false, ...extra,
});
const past = (date: string, lines: OrderLine[], total?: number): OrderRow => ({ id: date, kind: "invoice", order_date: date, reference: null, po_number: null, ship_to: null, delivery_date: null, status: "invoiced", notes: null, total: total ?? lines.reduce((a, l) => a + (l.amount ?? 0), 0), sent_to: null, source: "import", lines });
const ctx = (history: OrderRow[] = [], extra: Partial<{ priceList: string | null; customerCode: string | null }> = {}) => ({ today, priceList: "DISTRIBUTOR FOB", customerCode: "CE9090", history, ...extra });
const kinds = (o: CleanOrder, c = ctx()) => orderChecks(o, c).map((w) => w.kind);

describe("lead time (order desk rule)", () => {
  it("plans on the next Friday and ships 10 days later", () => {
    expect(earliestShip("2026-12-14")).toBe("2026-12-28"); // Mon -> Fri 18 + 10
    expect(earliestShip("2026-12-18")).toBe("2027-01-04"); // a Friday plans the next Friday
  });
  it("knows pre-sliced codes and DEL/FOB", () => {
    expect(isSliced("PRS034")).toBe(true);
    expect(isSliced("SND027")).toBe(true);
    expect(isSliced("PR0008")).toBe(false);
    expect(method("DISTRIBUTOR DEL")).toBe("DEL");
    expect(method("Retail FOB")).toBe("FOB");
    expect(method("KEHE sheet")).toBe(null);
  });
  it("warns when a pre-sliced order is wanted too soon, and not for bulk", () => {
    expect(kinds(order([L("PRS034", 30)], { delivery_date: "2026-12-22" }))).toContain("lead_time");
    expect(kinds(order([L("PRS034", 30)], { delivery_date: "2026-12-28" }))).not.toContain("lead_time");
    expect(kinds(order([L("PR0008", 5)], { delivery_date: "2026-12-16" }))).not.toContain("lead_time");
  });
  it("adds truck days for delivered accounts", () => {
    const o = order([L("PRS034", 30)], { delivery_date: "2026-12-29" });
    expect(kinds(o, ctx([], { priceList: "DISTRIBUTOR DEL" }))).toContain("lead_time");
    expect(kinds(o, ctx([], { priceList: "DISTRIBUTOR FOB" }))).not.toContain("lead_time");
  });
});

describe("other checks", () => {
  it("is quiet on a normal order", () => {
    const h = [1, 2, 3, 4, 5].map((i) => past(`2026-0${i}-10`, [L("PRS034", 40)]));
    expect(orderChecks(order([L("PRS034", 40)]), ctx(h))).toEqual([]);
  });
  it("flags the 20-case minimum on pre-sliced lines only", () => {
    const w = orderChecks(order([L("PRS034", 12), L("PR0008", 2)]), ctx());
    expect(w.filter((x) => x.kind === "minimum").map((x) => x.line)).toEqual([1]);
  });
  it("flags a quantity over 3x the most ever ordered", () => {
    const h = [past("2026-05-01", [L("PRS034", 20)]), past("2026-06-01", [L("PRS034", 30)])];
    expect(kinds(order([L("PRS034", 90)]), ctx(h))).not.toContain("qty_high");
    expect(kinds(order([L("PRS034", 91)]), ctx(h))).toContain("qty_high");
  });
  it("flags an order over 2x the usual value once there are 5 orders", () => {
    const h = [1, 2, 3, 4, 5].map((i) => past(`2026-0${i}-10`, [L("PRS034", 40)], 400));
    expect(kinds(order([L("PRS034", 80)]), ctx(h))).not.toContain("value_high");
    expect(kinds(order([L("PRS034", 81)]), ctx(h))).toContain("value_high");
    expect(kinds(order([L("PRS034", 81)]), ctx(h.slice(0, 4)))).not.toContain("value_high");
  });
  it("flags an item new for an account with history", () => {
    const h = [1, 2, 3, 4, 5].map((i) => past(`2026-0${i}-10`, [L("PRS034", 40)]));
    expect(orderChecks(order([L("PRS034", 40), L("SNS027", 20)]), ctx(h)).find((w) => w.kind === "new_item")?.line).toBe(2);
  });
  it("flags codes not on customer service's active list", () => {
    expect(kinds(order([L("ZZZ999", 25)]))).toContain("not_active");
  });
  it("flags missing PO, date and customer code", () => {
    const k = kinds(order([L("PR0008", 2)], { po_number: null, delivery_date: null }), ctx([], { customerCode: null }));
    expect(k).toEqual(expect.arrayContaining(["no_po", "no_date", "no_code"]));
  });
  it("ignores cancelled and draft orders in the history", () => {
    const h = [past("2026-05-01", [L("PRS034", 20)]), { ...past("2026-06-01", [L("PRS034", 500)]), status: "cancelled" }];
    expect(kinds(order([L("PRS034", 100)]), ctx(h))).toContain("qty_high");
  });
  it("writes a note for customer service", () => {
    expect(warningNote([])).toBe(null);
    expect(warningNote(orderChecks(order([L("PRS034", 12)]), ctx()))).toMatch(/^Account Executive checked these warnings before sending:\n- Line 1 PRS034: 12 cases is under the 20-case minimum/);
  });
});
