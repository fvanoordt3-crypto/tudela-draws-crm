import { describe, expect, it } from "vitest";
import { activePromo, linePricing, parsePromoNote, pickPrice } from "@/lib/promo";

const today = "2026-12-14";

describe("promotion prices (Renee, 14 Dec 2026)", () => {
  it("reads the price file's promo note", () => {
    expect(parsePromoNote("Promo $6.68/lb to 12/31/26")).toEqual({ price: 6.68, from: null, until: "2026-12-31" });
    expect(parsePromoNote("Promo $11.63/lb to 12/31/26 $9.00 for PO")?.price).toBe(11.63);
    expect(parsePromoNote("no promo")).toBeNull();
  });
  it("uses the note only for Distributor FOB until the promo columns exist", () => {
    const p = { price: "7.04", dist_delivered: "7.43", promo: "Promo $6.68/lb to 12/31/26", retail_unit: "lb", unit: "lb" };
    expect(activePromo(p, "price", today)?.price).toBe(6.68);
    expect(activePromo(p, "dist_delivered", today)).toBeNull();
    expect(activePromo(p, "price", "2027-01-01")).toBeNull();
  });
  it("uses the catalog's promo columns and dates once they exist", () => {
    const p = { price: 10, retail_fob: 12, promo: "Promo $9 to 12/31/26", promo_price: null, promo_dist_delivered: null, promo_retail_fob: 11, promo_retail_delivered: null, promo_start: "2026-12-01", promo_end: "2026-12-24" };
    expect(activePromo(p, "price", today)).toBeNull(); // columns win over the note
    expect(activePromo(p, "retail_fob", today)).toEqual({ price: 11, from: "2026-12-01", until: "2026-12-24" });
    expect(activePromo(p, "retail_fob", "2026-11-30")).toBeNull();
    expect(activePromo(p, "retail_fob", "2026-12-25")).toBeNull();
    expect(activePromo({ ...p, promo_retail_fob: 12.5 }, "retail_fob", today)).toBeNull(); // not below regular
  });
  it("gives Regular unless Promotion is picked and running", () => {
    const pr = linePricing({ price: "68.40", retail_unit: "case", unit: "lb", case_net_lb: "3.750", name: "Antipasto", promo: "Promo $60 to 12/31/26" }, "price", today);
    expect(pr).toMatchObject({ regular: 68.4, price_unit: "case", case_lb: 3.75 });
    expect(pickPrice(pr, "promo")).toEqual({ price: 60, type: "promo" });
    expect(pickPrice(pr, "regular")).toEqual({ price: 68.4, type: "regular" });
    expect(pickPrice({ ...pr, promo: null }, "promo")).toEqual({ price: 68.4, type: "regular" });
  });
  it("prices bulk and catch-weight items per lb", () => {
    expect(linePricing({ price: 7.04, retail_unit: "lb", unit: "lb" }, "price", today).price_unit).toBe("lb");
    expect(linePricing({ price: 18.3, retail_unit: "case", unit: "lb", name: "Guanciale STRIPS 16oz RW" }, "price", today).price_unit).toBe("lb");
  });
});
