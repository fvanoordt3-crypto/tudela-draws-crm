import { describe, expect, it, vi } from "vitest";
import forge from "node-forge";
import { SignedXml } from "xml-crypto";
import { amounts, boletaProblems, boletaXml, inWords, qrText, summaryId, summaryXml } from "@/lib/boleta";

vi.mock("server-only", () => ({}));

const emitter = { ruc: "10456789012", business_name: "BRUNO TUDELA PRUEBA", trade_name: "Tudela Draws", address: "Calle Prueba 123", tax_mode: "gravado" as const };
const buyer = { name: "Cliente Prueba", doc_type: "1" as const, doc_number: "12345678" };

describe("boleta amounts", () => {
  it("takes IGV out of prices that include it", () => {
    const a = amounts([{ name: "Polo", qty: 2, unit_price: 69 }], "gravado");
    expect(a.total).toBe(138);
    expect(a.value).toBe(116.95);
    expect(a.igv).toBe(21.05);
  });
  it("exonerado has no IGV", () => {
    const a = amounts([{ name: "Toalla", qty: 1, unit_price: 79 }], "exonerado");
    expect(a).toMatchObject({ total: 79, value: 79, igv: 0 });
  });
  it("needs the DNI above S/ 700", () => {
    expect(boletaProblems({ buyer: { name: "X", doc_type: "0" }, lines: [{ name: "Mural", qty: 1, unit_price: 800 }] })).toHaveLength(1);
    expect(boletaProblems({ buyer, lines: [{ name: "Mural", qty: 1, unit_price: 800 }] })).toHaveLength(0);
    expect(boletaProblems({ buyer: { name: "X", doc_type: "1", doc_number: "123" }, lines: [{ name: "P", qty: 1, unit_price: 10 }] })[0]).toMatch(/8 dígitos/);
  });
});

describe("amount in words", () => {
  it.each([
    [129, "CIENTO VEINTINUEVE CON 00/100 SOLES"],
    [100, "CIEN CON 00/100 SOLES"],
    [1069.5, "MIL SESENTA Y NUEVE CON 50/100 SOLES"],
    [21000, "VEINTIUN MIL CON 00/100 SOLES"],
    [31000, "TREINTA Y UN MIL CON 00/100 SOLES"],
  ])("%s", (n, words) => expect(inWords(n)).toBe(words));
});

describe("UBL documents", () => {
  const b = { serie: "B001", numero: 7, issue_date: "2026-12-18", emitter, buyer, lines: [{ code: "POL-GP", name: "Polo Golden Panic M", qty: 2, unit_price: 69 }] };
  it("boleta has the SUNAT pieces", () => {
    const x = boletaXml(b);
    expect(x).toContain("<cbc:ID>B001-7</cbc:ID>");
    expect(x).toContain('<cbc:InvoiceTypeCode listID="0101">03</cbc:InvoiceTypeCode>');
    expect(x).toContain('<cbc:ID schemeID="6">10456789012</cbc:ID>');
    expect(x).toContain('<cbc:ID schemeID="1">12345678</cbc:ID>');
    expect(x).toContain('<cbc:PayableAmount currencyID="PEN">138.00</cbc:PayableAmount>');
    expect(x).toContain("CIENTO TREINTA Y OCHO CON 00/100 SOLES");
    expect(x).toContain("<ext:ExtensionContent/>");
  });
  it("anonymous buyer uses document 0 and a dash", () => {
    expect(boletaXml({ ...b, buyer: { name: "Cliente", doc_type: "0" } })).toContain('<cbc:ID schemeID="0">-</cbc:ID>');
  });
  it("daily summary lists the boletas", () => {
    const id = summaryId("2026-12-18", 1);
    expect(id).toBe("RC-20261218-1");
    const x = summaryXml({ emitter, id, reference_date: "2026-12-18", issue_date: "2026-12-18", lines: [{ serie: "B001", numero: 7, buyer, value: 116.95, igv: 21.05, total: 138 }] });
    expect(x).toContain("<cbc:ID>RC-20261218-1</cbc:ID>");
    expect(x).toContain("<cbc:ID>B001-7</cbc:ID>");
    expect(x).toContain('<sac:TotalAmount currencyID="PEN">138.00</sac:TotalAmount>');
  });
  it("QR text", () => {
    expect(qrText({ ruc: "10456789012", serie: "B001", numero: 7, igv: 21.05, total: 138, issue_date: "2026-12-18", doc_type: "1", doc_number: "12345678", hash: "abc" }))
      .toBe("10456789012|03|B001|7|21.05|138.00|2026-12-18|1|12345678|abc|");
  });
});

describe("signature", () => {
  it("signs a boleta that verifies with the certificate", async () => {
    const keys = forge.pki.rsa.generateKeyPair(1024);
    const cert = forge.pki.createCertificate();
    cert.publicKey = keys.publicKey;
    cert.serialNumber = "01";
    cert.validity.notBefore = new Date(); cert.validity.notAfter = new Date(Date.now() + 864e5);
    cert.setSubject([{ name: "commonName", value: "Prueba" }]); cert.setIssuer([{ name: "commonName", value: "Prueba" }]);
    cert.sign(keys.privateKey, forge.md.sha256.create());
    const certPem = forge.pki.certificateToPem(cert), keyPem = forge.pki.privateKeyToPem(keys.privateKey);
    const { sign } = await import("@/lib/sunat.server");
    const signed = sign(boletaXml({ serie: "B001", numero: 1, issue_date: "2026-12-18", emitter, buyer, lines: [{ name: "Polo", qty: 1, unit_price: 69 }] }), keyPem, certPem);
    expect(signed.xml).toContain('<ds:Signature Id="SignTD"');
    expect(signed.hash.length).toBeGreaterThan(20);
    const v = new SignedXml({ publicCert: certPem });
    v.loadSignature(signed.xml.match(/<ds:Signature[\s\S]*<\/ds:Signature>/)![0]);
    expect(v.checkSignature(signed.xml)).toBe(true);
  }, 30000);
});
