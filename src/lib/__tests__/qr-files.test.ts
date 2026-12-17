import { describe, expect, it } from "vitest";
import { parseQr } from "@/lib/qr-payload";
import { readPassJson } from "@/lib/wallet-pass";

describe("profile links from job and social sites", () => {
  it("keeps an Indeed profile link, names the site, guesses nothing", () => {
    const r = parseQr("https://profile.indeed.com/p/annar-x1y2z3");
    expect(r.kind).toBe("profile");
    expect(r.service).toBe("Indeed");
    expect(r.suggest).toEqual({});
  });
  it("offers the name from a Xing link as a suggestion", () => {
    const r = parseQr("https://www.xing.com/profile/Anna_Rossi2");
    expect(r.kind).toBe("profile");
    expect(r.suggest).toMatchObject({ first_name: "Anna", last_name: "Rossi" });
  });
  it("LinkedIn app share links still read as LinkedIn", () => {
    const r = parseQr("https://www.linkedin.com/in/maria-gonzalez-7b2a1c3?utm_source=share&utm_campaign=share_via&utm_content=profile&utm_medium=ios_app");
    expect(r.kind).toBe("linkedin");
    expect(r.linkedin).toBe("https://www.linkedin.com/in/maria-gonzalez-7b2a1c3");
  });
  it("a site's home page is still only a website suggestion", () => {
    expect(parseQr("https://www.instagram.com/").kind).toBe("link");
  });
});

describe("wallet business cards (.pkpass)", () => {
  const pass = { organizationName: "Sunrise Foods", generic: { primaryFields: [{ key: "name", label: "Name", value: "Carlos Mendoza" }], secondaryFields: [{ key: "t", label: "Title", value: "Purchasing Director" }, { key: "c", label: "Company", value: "Sunrise Foods" }], backFields: [{ key: "e", label: "Email", value: "carlos@sunrisefoods.com" }, { key: "p", label: "Phone", value: "(305) 555-0142" }] } };
  it("reads the details as card text, which fills the form", () => {
    const { code, text } = readPassJson(pass);
    expect(code).toBeNull();
    const r = parseQr(text);
    expect(r.kind).toBe("text");
    expect(r.fields).toMatchObject({ first_name: "Carlos", last_name: "Mendoza", email: "carlos@sunrisefoods.com" });
    expect(r.fields.company).toBe("Sunrise Foods");
  });
  it("uses the pass's QR code when it holds a contact card", () => {
    const { code } = readPassJson({ barcodes: [{ message: "BEGIN:VCARD\nVERSION:3.0\nFN:Ana Ruiz\nEND:VCARD" }] });
    expect(code).toMatch(/^BEGIN:VCARD/);
  });
});

describe("a homemade PDF card (text, no QR)", () => {
  it("reads like a printed card", () => {
    const r = parseQr("Giulia Bianchi\nExport Manager\nCaseificio Valle Verde\nS.r.l.\ngiulia.bianchi@valleverde.it\n+39 0521 234 567\nwww.valleverde.it");
    expect(r.kind).toBe("text");
    expect(r.fields).toMatchObject({ first_name: "Giulia", last_name: "Bianchi", email: "giulia.bianchi@valleverde.it" });
    console.log(JSON.stringify({ company: r.fields.company, title: r.fields.job_title, phone: r.fields.phone, flags: r.fields.flags }));
  });
});
