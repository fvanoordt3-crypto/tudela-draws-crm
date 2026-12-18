/**
 * Electronic boleta (SUNAT, Peru): amounts, the UBL 2.1 XML of each boleta and the UBL "Resumen diario"
 * that carries boletas to SUNAT. No signing or network here (see sunat.server.ts), so it is easy to test.
 *
 * Rules used (SUNAT "SEE - Del contribuyente"):
 * - Boleta = document type 03, series B001, number 1..99999999.
 * - Prices in the shop include IGV (18%) when tax_mode is "gravado": value = price / 1.18.
 *   "exonerado" (code 20) is for an emitter not charging IGV; ask the accountant which one applies.
 * - Boletas reach SUNAT inside a daily summary (RC-YYYYMMDD-n), sent the same day or within the legal term.
 * - A boleta over S/ 700 must name the buyer's document (DNI, CE, passport).
 */

export type TaxMode = "gravado" | "exonerado";
export type Emitter = {
  ruc: string; business_name: string; trade_name?: string | null; address?: string | null;
  ubigeo?: string | null; district?: string | null; tax_mode: TaxMode;
};
export type BoletaLine = { code?: string | null; name: string; qty: number; unit_price: number }; // unit_price incl. IGV
export type Buyer = { name: string; doc_type: "1" | "4" | "7" | "0"; doc_number?: string | null };
export type Boleta = {
  serie: string; numero: number; issue_date: string; issue_time?: string;
  emitter: Emitter; buyer: Buyer; lines: BoletaLine[];
};

export const IGV_RATE = 0.18;
export const DNI_REQUIRED_ABOVE = 700;
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const m2 = (n: number) => r2(n).toFixed(2);
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export const boletaId = (serie: string, numero: number) => `${serie}-${numero}`;

/** Amounts per line and in total. Rounded per line, as SUNAT validates. */
export function amounts(lines: BoletaLine[], mode: TaxMode) {
  const rows = lines.map((l) => {
    const total = r2(l.qty * l.unit_price);
    const value = mode === "gravado" ? r2(total / (1 + IGV_RATE)) : total;
    const igv = r2(total - value);
    const unitValue = mode === "gravado" ? l.unit_price / (1 + IGV_RATE) : l.unit_price;
    return { ...l, total, value, igv, unitValue };
  });
  const value = r2(rows.reduce((s, r) => s + r.value, 0));
  const igv = r2(rows.reduce((s, r) => s + r.igv, 0));
  const total = r2(rows.reduce((s, r) => s + r.total, 0));
  return { rows, value, igv, total };
}

/** Problems that stop a boleta from being issued (empty list = fine). */
export function boletaProblems(b: Pick<Boleta, "buyer" | "lines">, mode: TaxMode = "gravado"): string[] {
  const out: string[] = [];
  if (!b.lines.length) out.push("La boleta no tiene productos.");
  if (b.lines.some((l) => !(l.qty > 0) || !(l.unit_price >= 0))) out.push("Hay una línea con cantidad o precio no válido.");
  const { total } = amounts(b.lines, mode);
  const hasDoc = b.buyer.doc_type !== "0" && !!b.buyer.doc_number?.trim();
  if (total > DNI_REQUIRED_ABOVE && !hasDoc) out.push(`Más de S/ ${DNI_REQUIRED_ABOVE}: hace falta el DNI del cliente.`);
  if (b.buyer.doc_type === "1" && b.buyer.doc_number && !/^\d{8}$/.test(b.buyer.doc_number)) out.push("El DNI debe tener 8 dígitos.");
  return out;
}

// ---------- Amount in words (leyenda 1000), e.g. "CIENTO VEINTINUEVE CON 00/100 SOLES" ----------
const U = ["", "UNO", "DOS", "TRES", "CUATRO", "CINCO", "SEIS", "SIETE", "OCHO", "NUEVE", "DIEZ", "ONCE", "DOCE", "TRECE", "CATORCE", "QUINCE",
  "DIECISEIS", "DIECISIETE", "DIECIOCHO", "DIECINUEVE", "VEINTE", "VEINTIUNO", "VEINTIDOS", "VEINTITRES", "VEINTICUATRO", "VEINTICINCO",
  "VEINTISEIS", "VEINTISIETE", "VEINTIOCHO", "VEINTINUEVE"];
const T = ["", "", "", "TREINTA", "CUARENTA", "CINCUENTA", "SESENTA", "SETENTA", "OCHENTA", "NOVENTA"];
const H = ["", "CIENTO", "DOSCIENTOS", "TRESCIENTOS", "CUATROCIENTOS", "QUINIENTOS", "SEISCIENTOS", "SETECIENTOS", "OCHOCIENTOS", "NOVECIENTOS"];
function under1000(n: number): string {
  if (n === 0) return "";
  if (n === 100) return "CIEN";
  const h = Math.floor(n / 100), rest = n % 100;
  const tens = rest < 30 ? U[rest] : T[Math.floor(rest / 10)] + (rest % 10 ? " Y " + U[rest % 10] : "");
  return [H[h], tens].filter(Boolean).join(" ");
}
export function inWords(amount: number): string {
  const whole = Math.floor(r2(amount));
  const cents = Math.round((r2(amount) - whole) * 100);
  const millions = Math.floor(whole / 1_000_000), thousands = Math.floor((whole % 1_000_000) / 1000), units = whole % 1000;
  const parts: string[] = [];
  const apocope = (w: string) => w.replace(/UNO$/, "UN"); // "veintiún mil", "treinta y un mil"
  if (millions) parts.push(millions === 1 ? "UN MILLON" : `${apocope(under1000(millions))} MILLONES`);
  if (thousands) parts.push(thousands === 1 ? "MIL" : `${apocope(under1000(thousands))} MIL`);
  if (units) parts.push(under1000(units));
  const words = parts.join(" ") || "CERO";
  return `${words} CON ${String(cents).padStart(2, "0")}/100 SOLES`;
}

// ---------- UBL 2.1 boleta ----------
const NS_INVOICE = [
  'xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"',
  'xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"',
  'xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"',
  'xmlns:ds="http://www.w3.org/2000/09/xmldsig#"',
  'xmlns:ext="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2"',
].join(" ");

const taxScheme = (mode: TaxMode) => mode === "gravado"
  ? { id: "1000", name: "IGV", code: "VAT", reason: "10", percent: "18" }
  : { id: "9997", name: "EXO", code: "VAT", reason: "20", percent: "0" };

const signatureRef = (e: Emitter) => `<cac:Signature><cbc:ID>${esc(e.ruc)}</cbc:ID><cac:SignatoryParty><cac:PartyIdentification><cbc:ID>${esc(e.ruc)}</cbc:ID></cac:PartyIdentification><cac:PartyName><cbc:Name><![CDATA[${e.business_name}]]></cbc:Name></cac:PartyName></cac:SignatoryParty><cac:DigitalSignatureAttachment><cac:ExternalReference><cbc:URI>#SignTD</cbc:URI></cac:ExternalReference></cac:DigitalSignatureAttachment></cac:Signature>`;

/** The boleta as UBL 2.1 XML, unsigned (the signature goes in ext:ExtensionContent). */
export function boletaXml(b: Boleta): string {
  const { emitter: e, buyer } = b;
  const a = amounts(b.lines, e.tax_mode);
  const t = taxScheme(e.tax_mode);
  const docType = buyer.doc_type === "0" || !buyer.doc_number?.trim() ? "0" : buyer.doc_type;
  const docNum = docType === "0" ? "-" : buyer.doc_number!.trim();
  const sub = (value: number, igv: number) =>
    `<cac:TaxSubtotal><cbc:TaxableAmount currencyID="PEN">${m2(value)}</cbc:TaxableAmount><cbc:TaxAmount currencyID="PEN">${m2(igv)}</cbc:TaxAmount><cac:TaxCategory><cac:TaxScheme><cbc:ID>${t.id}</cbc:ID><cbc:Name>${t.name}</cbc:Name><cbc:TaxTypeCode>${t.code}</cbc:TaxTypeCode></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal>`;
  const lines = a.rows.map((r, i) => `<cac:InvoiceLine><cbc:ID>${i + 1}</cbc:ID><cbc:InvoicedQuantity unitCode="NIU">${r.qty}</cbc:InvoicedQuantity><cbc:LineExtensionAmount currencyID="PEN">${m2(r.value)}</cbc:LineExtensionAmount><cac:PricingReference><cac:AlternativeConditionPrice><cbc:PriceAmount currencyID="PEN">${m2(r.unit_price)}</cbc:PriceAmount><cbc:PriceTypeCode>01</cbc:PriceTypeCode></cac:AlternativeConditionPrice></cac:PricingReference><cac:TaxTotal><cbc:TaxAmount currencyID="PEN">${m2(r.igv)}</cbc:TaxAmount><cac:TaxSubtotal><cbc:TaxableAmount currencyID="PEN">${m2(r.value)}</cbc:TaxableAmount><cbc:TaxAmount currencyID="PEN">${m2(r.igv)}</cbc:TaxAmount><cac:TaxCategory><cbc:Percent>${t.percent}</cbc:Percent><cbc:TaxExemptionReasonCode>${t.reason}</cbc:TaxExemptionReasonCode><cac:TaxScheme><cbc:ID>${t.id}</cbc:ID><cbc:Name>${t.name}</cbc:Name><cbc:TaxTypeCode>${t.code}</cbc:TaxTypeCode></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal></cac:TaxTotal><cac:Item><cbc:Description><![CDATA[${r.name}]]></cbc:Description>${r.code ? `<cac:SellersItemIdentification><cbc:ID>${esc(r.code)}</cbc:ID></cac:SellersItemIdentification>` : ""}</cac:Item><cac:Price><cbc:PriceAmount currencyID="PEN">${r.unitValue.toFixed(6)}</cbc:PriceAmount></cac:Price></cac:InvoiceLine>`).join("");
  return `<?xml version="1.0" encoding="UTF-8"?>
<Invoice ${NS_INVOICE}><ext:UBLExtensions><ext:UBLExtension><ext:ExtensionContent/></ext:UBLExtension></ext:UBLExtensions><cbc:UBLVersionID>2.1</cbc:UBLVersionID><cbc:CustomizationID>2.0</cbc:CustomizationID><cbc:ID>${boletaId(b.serie, b.numero)}</cbc:ID><cbc:IssueDate>${b.issue_date}</cbc:IssueDate><cbc:IssueTime>${b.issue_time ?? "00:00:00"}</cbc:IssueTime><cbc:InvoiceTypeCode listID="0101">03</cbc:InvoiceTypeCode><cbc:Note languageLocaleID="1000"><![CDATA[${inWords(a.total)}]]></cbc:Note><cbc:DocumentCurrencyCode>PEN</cbc:DocumentCurrencyCode>${signatureRef(e)}<cac:AccountingSupplierParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="6">${esc(e.ruc)}</cbc:ID></cac:PartyIdentification>${e.trade_name ? `<cac:PartyName><cbc:Name><![CDATA[${e.trade_name}]]></cbc:Name></cac:PartyName>` : ""}<cac:PartyLegalEntity><cbc:RegistrationName><![CDATA[${e.business_name}]]></cbc:RegistrationName><cac:RegistrationAddress><cbc:ID>${esc(e.ubigeo || "150122")}</cbc:ID><cbc:AddressTypeCode>0000</cbc:AddressTypeCode><cbc:District>${esc(e.district || "MIRAFLORES")}</cbc:District><cac:AddressLine><cbc:Line><![CDATA[${e.address || "-"}]]></cbc:Line></cac:AddressLine><cac:Country><cbc:IdentificationCode>PE</cbc:IdentificationCode></cac:Country></cac:RegistrationAddress></cac:PartyLegalEntity></cac:Party></cac:AccountingSupplierParty><cac:AccountingCustomerParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="${docType}">${esc(docNum)}</cbc:ID></cac:PartyIdentification><cac:PartyLegalEntity><cbc:RegistrationName><![CDATA[${buyer.name}]]></cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingCustomerParty><cac:TaxTotal><cbc:TaxAmount currencyID="PEN">${m2(a.igv)}</cbc:TaxAmount>${sub(a.value, a.igv)}</cac:TaxTotal><cac:LegalMonetaryTotal><cbc:LineExtensionAmount currencyID="PEN">${m2(a.value)}</cbc:LineExtensionAmount><cbc:TaxInclusiveAmount currencyID="PEN">${m2(a.total)}</cbc:TaxInclusiveAmount><cbc:PayableAmount currencyID="PEN">${m2(a.total)}</cbc:PayableAmount></cac:LegalMonetaryTotal>${lines}</Invoice>`;
}

// ---------- Resumen diario (UBL 2.0, SummaryDocuments-1) ----------
export type SummaryLine = { serie: string; numero: number; buyer: Buyer; value: number; igv: number; total: number };

export const summaryId = (date: string, n: number) => `RC-${date.replace(/-/g, "")}-${n}`;
export const sunatFileName = (ruc: string, id: string) => `${ruc}-${id}`; // RUC-RC-YYYYMMDD-n / RUC-03-B001-1

export function summaryXml(o: { emitter: Emitter; id: string; reference_date: string; issue_date: string; lines: SummaryLine[] }): string {
  const e = o.emitter;
  const t = taxScheme(e.tax_mode);
  const paid = e.tax_mode === "gravado" ? "01" : "02"; // 01 gravadas, 02 exoneradas
  const lines = o.lines.map((l, i) => {
    const docType = l.buyer.doc_type === "0" || !l.buyer.doc_number?.trim() ? "0" : l.buyer.doc_type;
    const docNum = docType === "0" ? "-" : l.buyer.doc_number!.trim();
    return `<sac:SummaryDocumentsLine><cbc:LineID>${i + 1}</cbc:LineID><cbc:DocumentTypeCode>03</cbc:DocumentTypeCode><cbc:ID>${boletaId(l.serie, l.numero)}</cbc:ID><cac:AccountingCustomerParty><cbc:CustomerAssignedAccountID>${esc(docNum)}</cbc:CustomerAssignedAccountID><cbc:AdditionalAccountID>${docType}</cbc:AdditionalAccountID></cac:AccountingCustomerParty><cac:Status><cbc:ConditionCode>1</cbc:ConditionCode></cac:Status><sac:TotalAmount currencyID="PEN">${m2(l.total)}</sac:TotalAmount><sac:BillingPayment><cbc:PaidAmount currencyID="PEN">${m2(l.value)}</cbc:PaidAmount><cbc:InstructionID>${paid}</cbc:InstructionID></sac:BillingPayment><cac:TaxTotal><cbc:TaxAmount currencyID="PEN">${m2(l.igv)}</cbc:TaxAmount><cac:TaxSubtotal><cbc:TaxAmount currencyID="PEN">${m2(l.igv)}</cbc:TaxAmount><cac:TaxCategory><cac:TaxScheme><cbc:ID>${t.id}</cbc:ID><cbc:Name>${t.name}</cbc:Name><cbc:TaxTypeCode>${t.code}</cbc:TaxTypeCode></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal></cac:TaxTotal></sac:SummaryDocumentsLine>`;
  }).join("");
  return `<?xml version="1.0" encoding="UTF-8"?>
<SummaryDocuments xmlns="urn:sunat:names:specification:ubl:peru:schema:xsd:SummaryDocuments-1" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2" xmlns:ds="http://www.w3.org/2000/09/xmldsig#" xmlns:ext="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2" xmlns:sac="urn:sunat:names:specification:ubl:peru:schema:xsd:SunatAggregateComponents-1"><ext:UBLExtensions><ext:UBLExtension><ext:ExtensionContent/></ext:UBLExtension></ext:UBLExtensions><cbc:UBLVersionID>2.0</cbc:UBLVersionID><cbc:CustomizationID>1.1</cbc:CustomizationID><cbc:ID>${o.id}</cbc:ID><cbc:ReferenceDate>${o.reference_date}</cbc:ReferenceDate><cbc:IssueDate>${o.issue_date}</cbc:IssueDate>${signatureRef(e)}<cac:AccountingSupplierParty><cbc:CustomerAssignedAccountID>${esc(e.ruc)}</cbc:CustomerAssignedAccountID><cbc:AdditionalAccountID>6</cbc:AdditionalAccountID><cac:Party><cac:PartyLegalEntity><cbc:RegistrationName><![CDATA[${e.business_name}]]></cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingSupplierParty>${lines}</SummaryDocuments>`;
}

/** The text of the QR printed on the boleta (SUNAT format, fields separated by |). */
export function qrText(o: { ruc: string; serie: string; numero: number; igv: number; total: number; issue_date: string; doc_type: string; doc_number?: string | null; hash?: string | null }) {
  return [o.ruc, "03", o.serie, o.numero, m2(o.igv), m2(o.total), o.issue_date, o.doc_type || "0", o.doc_number || "-", o.hash || ""].join("|") + "|";
}

/** Today in Lima as YYYY-MM-DD and HH:MM:SS. */
export function limaNow(d = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).formatToParts(d);
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return { date: `${g("year")}-${g("month")}-${g("day")}`, time: `${g("hour") === "24" ? "00" : g("hour")}:${g("minute")}:${g("second")}` };
}
