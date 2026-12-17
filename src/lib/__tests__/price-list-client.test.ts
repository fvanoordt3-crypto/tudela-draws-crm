import { describe, expect, it } from "vitest";
import { clientLabel, mergeClientHits, readPendingPriceList, type ClientHit } from "@/lib/price-list-client";

const person = (name: string, company: string | null = null): ClientHit => ({ kind: "contact", id: name, name, company, email: null, place: null });
const account = (name: string): ClientHit => ({ kind: "company", id: name, name, company: null, email: null, place: null });

describe("price list client", () => {
  it("labels a person with their company, an account by name", () => {
    expect(clientLabel(person("Lucia Hoffmann", "Acme Foods"))).toBe("Lucia Hoffmann, Acme Foods");
    expect(clientLabel(person("Lucia Hoffmann"))).toBe("Lucia Hoffmann");
    expect(clientLabel(person("Acme", "acme"))).toBe("Acme");
    expect(clientLabel(account("Acme Foods"))).toBe("Acme Foods");
  });
  it("puts people first, closest match first, and keeps room for accounts", () => {
    const ppl = [person("Maria Lucia"), person("Lucia Hoffmann"), ...Array.from({ length: 8 }, (_, i) => person(`Zed Lucia ${i}`))];
    const out = mergeClientHits(ppl, [account("Lucia's Deli")], "lucia");
    expect(out[0].name).toBe("Lucia Hoffmann");
    expect(out).toHaveLength(8);
    expect(out.at(-1)?.kind).toBe("company");
  });
  it("hands over a fresh price list only to the right contact", () => {
    const raw = JSON.stringify({ contactId: "c1", attachment: { name: "a.pdf", path: "u/1/a.pdf" }, at: 1000 });
    expect(readPendingPriceList(raw, "c1", 2000)?.attachment.name).toBe("a.pdf");
    expect(readPendingPriceList(raw, "c2", 2000)).toBeNull();
    expect(readPendingPriceList(raw, "c1", 1000 + 11 * 60_000)).toBeNull();
    expect(readPendingPriceList("{bad", "c1")).toBeNull();
    expect(readPendingPriceList(null, "c1")).toBeNull();
  });
});
