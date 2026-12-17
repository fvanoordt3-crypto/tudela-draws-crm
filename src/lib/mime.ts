// Builds a standard email (MIME) that Gmail and Outlook both accept, with a plain-text and an
// HTML version and the unsubscribe headers. Pure code, no network: tested in mime.test.ts.

export interface MimeMail {
  from: { name: string; email: string };
  to: string;
  /** copy to (comma-separated addresses), e.g. the sales manager on a sample request */
  cc?: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
  unsubscribeUrl?: string;
  oneClickUrl?: string;
  date?: Date;
  boundary?: string;
  /** real file attachments (small files only, e.g. the Excel sales order) */
  attachments?: { filename: string; mime: string; data: Uint8Array }[];
}

/** base64 of raw bytes. */
export function b64bytes(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

const clean = (s: string) => s.replace(/[\r\n]+/g, " ").trim();
const isAscii = (s: string) => /^[\x20-\x7e]*$/.test(s);

/** UTF-8 safe base64 (works in browsers, Workers and Node). */
export function b64(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export const b64url = (s: string) => b64(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** Encodes a header value (subject, name) only when it has accents or other non-ASCII letters. */
export function encodeHeader(s: string): string {
  const v = clean(s);
  return isAscii(v) ? v : `=?UTF-8?B?${b64(v)}?=`;
}

function address(name: string, email: string): string {
  const n = clean(name).replace(/["\\<>]/g, "");
  const e = clean(email).replace(/[<>\s]/g, "");
  if (!n) return e;
  return isAscii(n) ? `"${n}" <${e}>` : `${encodeHeader(n)} <${e}>`;
}

const wrap76 = (s: string) => s.replace(/.{1,76}/g, "$&\r\n").trimEnd();

export function buildMime(m: MimeMail): string {
  const boundary = m.boundary ?? `mc_${crypto.randomUUID().replace(/-/g, "")}`;
  const headers = [
    `From: ${address(m.from.name, m.from.email)}`,
    `To: ${address("", m.to)}`,
    ...(m.cc && clean(m.cc) ? [`Cc: ${clean(m.cc).split(/\s*,\s*/).filter(Boolean).map((e) => address("", e)).join(", ")}`] : []),
    `Subject: ${encodeHeader(m.subject)}`,
    `Date: ${(m.date ?? new Date()).toUTCString().replace("GMT", "+0000")}`,
    "MIME-Version: 1.0",
  ];
  if (m.replyTo && clean(m.replyTo).toLowerCase() !== clean(m.from.email).toLowerCase()) headers.push(`Reply-To: ${address("", m.replyTo)}`);
  if (m.unsubscribeUrl) {
    headers.push(`List-Unsubscribe: ${m.oneClickUrl ? `<${clean(m.oneClickUrl)}>, ` : ""}<${clean(m.unsubscribeUrl)}>`);
    if (m.oneClickUrl) headers.push("List-Unsubscribe-Post: List-Unsubscribe=One-Click");
  }
  const part = (type: string, body: string) => [
    `--${boundary}`,
    `Content-Type: ${type}; charset="UTF-8"`,
    "Content-Transfer-Encoding: base64",
    "",
    wrap76(b64(body)),
  ].join("\r\n");
  const alternative = [part("text/plain", m.text), part("text/html", m.html), `--${boundary}--`];
  if (!m.attachments?.length) {
    headers.push(`Content-Type: multipart/alternative; boundary="${boundary}"`);
    return [...headers, "", ...alternative, ""].join("\r\n");
  }
  // Text + HTML, then the files: multipart/mixed around multipart/alternative.
  const mixed = `${boundary}_m`;
  headers.push(`Content-Type: multipart/mixed; boundary="${mixed}"`);
  const files = m.attachments.map((a) => {
    const name = clean(a.filename).replace(/["\\]/g, "");
    const enc = isAscii(name) ? `"${name}"` : `"${encodeHeader(name)}"`;
    return [`--${mixed}`, `Content-Type: ${a.mime}; name=${enc}`, `Content-Disposition: attachment; filename=${enc}`, "Content-Transfer-Encoding: base64", "", wrap76(b64bytes(a.data))].join("\r\n");
  });
  return [...headers, "", `--${mixed}`, `Content-Type: multipart/alternative; boundary="${boundary}"`, "", ...alternative, ...files, `--${mixed}--`, ""].join("\r\n");
}
