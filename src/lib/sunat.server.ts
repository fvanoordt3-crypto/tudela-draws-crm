import "server-only";
import { SignedXml } from "xml-crypto";
import JSZip from "jszip";

/**
 * Signing and sending to SUNAT (SEE - Del contribuyente), with Tudela's own certificate.
 * - sign(): XMLDSig enveloped signature (RSA-SHA256, C14N), placed in ext:ExtensionContent, Id "SignTD".
 * - sendSummary(): zips the signed Resumen diario and sends it (SOAP sendSummary) -> ticket.
 * - getStatus(): asks SUNAT how a ticket went -> accepted / rejected / still working, with the CDR.
 * Test environment (beta): user RUC + MODDATOS, password "moddatos"; any self-signed certificate.
 */

export const SUNAT_URL = {
  beta: "https://e-beta.sunat.gob.pe/ol-ti-itcpfegem-beta/billService",
  prod: "https://e-factura.sunat.gob.pe/ol-ti-itcpfegem/billService",
} as const;
export type Env = keyof typeof SUNAT_URL;

const C14N = "http://www.w3.org/TR/2001/REC-xml-c14n-20010315";

/** Sign a UBL document. Returns the signed XML and the digest (printed on the boleta as "hash"). */
export function sign(xml: string, keyPem: string, certPem: string): { xml: string; hash: string } {
  const sig = new SignedXml({
    privateKey: keyPem,
    publicCert: certPem,
    signatureAlgorithm: "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256",
    canonicalizationAlgorithm: C14N,
  });
  sig.addReference({
    xpath: "/*",
    transforms: ["http://www.w3.org/2000/09/xmldsig#enveloped-signature"],
    digestAlgorithm: "http://www.w3.org/2001/04/xmlenc#sha256",
    isEmptyUri: true,
  });
  sig.computeSignature(xml, {
    prefix: "ds",
    attrs: { Id: "SignTD" },
    location: { reference: "//*[local-name()='ExtensionContent']", action: "append" },
  });
  const signed = sig.getSignedXml();
  const hash = signed.match(/<ds:DigestValue>([^<]+)<\/ds:DigestValue>/)?.[1] ?? "";
  return { xml: signed, hash };
}

export async function zipBase64(fileName: string, xml: string): Promise<string> {
  const zip = new JSZip();
  zip.file(`${fileName}.xml`, xml);
  return zip.generateAsync({ type: "base64", compression: "DEFLATE" });
}

const envelope = (user: string, password: string, body: string) => `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ser="http://service.sunat.gob.pe" xmlns:wsse="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd"><soapenv:Header><wsse:Security><wsse:UsernameToken><wsse:Username>${user}</wsse:Username><wsse:Password>${password}</wsse:Password></wsse:UsernameToken></wsse:Security></soapenv:Header><soapenv:Body>${body}</soapenv:Body></soapenv:Envelope>`;

export type Credentials = { env: Env; ruc: string; sol_user?: string | null; sol_password?: string | null };
const login = (c: Credentials) => c.env === "beta"
  ? { user: `${c.ruc}MODDATOS`, password: "moddatos" }
  : { user: `${c.ruc}${c.sol_user ?? ""}`, password: c.sol_password ?? "" };

const tag = (xml: string, name: string) => xml.match(new RegExp(`<(?:\\w+:)?${name}[^>]*>([\\s\\S]*?)</(?:\\w+:)?${name}>`))?.[1]?.trim() ?? null;

async function call(c: Credentials, action: string, body: string, f: typeof fetch) {
  const { user, password } = login(c);
  const res = await f(SUNAT_URL[c.env], {
    method: "POST",
    headers: { "Content-Type": "text/xml; charset=utf-8", SOAPAction: `urn:${action}` },
    body: envelope(user, password, body),
  });
  const text = await res.text();
  const fault = tag(text, "faultstring");
  return { ok: res.ok && !fault, text, fault };
}

/** Send a signed daily summary. Returns SUNAT's ticket, or the reason it was refused. */
export async function sendSummary(c: Credentials, fileName: string, signedXml: string, f: typeof fetch = fetch): Promise<{ ticket?: string; error?: string }> {
  const content = await zipBase64(fileName, signedXml);
  const r = await call(c, "sendSummary", `<ser:sendSummary><fileName>${fileName}.zip</fileName><contentFile>${content}</contentFile></ser:sendSummary>`, f);
  const ticket = tag(r.text, "ticket");
  if (ticket) return { ticket };
  return { error: r.fault ?? "SUNAT no devolvió ticket." };
}

/** Ask how a summary went. statusCode 0 = done (see the CDR), 98 = still working, 99 = done with errors. */
export async function getStatus(c: Credentials, ticket: string, f: typeof fetch = fetch): Promise<{ code?: string; cdr?: string; message?: string; accepted?: boolean; error?: string }> {
  const r = await call(c, "getStatus", `<ser:getStatus><ticket>${ticket}</ticket></ser:getStatus>`, f);
  if (r.fault) return { error: r.fault };
  const code = tag(r.text, "statusCode") ?? undefined;
  const cdr = tag(r.text, "content") ?? undefined;
  let message: string | undefined;
  let accepted: boolean | undefined;
  if (cdr) {
    try {
      const zip = await JSZip.loadAsync(cdr, { base64: true });
      const file = Object.values(zip.files).find((x) => x.name.toLowerCase().endsWith(".xml"));
      const xml = file ? await file.async("string") : "";
      const responseCode = tag(xml, "ResponseCode");
      message = tag(xml, "Description") ?? undefined;
      accepted = responseCode === "0" || (responseCode != null && Number(responseCode) >= 4000); // 4000+ = accepted with observations
    } catch { message = "No se pudo leer la constancia (CDR)."; }
  }
  return { code, cdr, message, accepted };
}
