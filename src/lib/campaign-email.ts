// Builds the HTML and plain-text versions of a campaign email. Plain, personal, with the
// footer and one-click unsubscribe that the law (CAN-SPAM, GDPR) and Gmail/Yahoo require.

import { attachmentBlock, type LinkedFile } from "./email-attachments";
import { SIG_MARK, SIG_TEXT_MARK } from "./signature";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export interface Built { html: string; text: string }

export function buildEmail(body: string, o: { unsubscribeUrl: string; address: string; sender: string; files?: LinkedFile[] }): Built {
  const paras = body.trim().split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const linkify = (t: string) => esc(t).replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)])/g, '<a href="$1" style="color:#0b5cad">$1</a>').replace(/\n/g, "<br>");
  const htmlBody = paras.map((p) => `<p style="margin:0 0 14px">${linkify(p)}</p>`).join("");
  const files = attachmentBlock(o.files ?? []);
  const footerLines = [o.sender, o.address].filter(Boolean);
  const html = `<!doctype html><html><body style="margin:0;padding:0;background:#ffffff"><div style="max-width:560px;margin:0 auto;padding:20px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#222">${htmlBody}${files.html}${SIG_MARK}<hr style="border:none;border-top:1px solid #e5e5e5;margin:24px 0 12px"><p style="margin:0;font-size:12px;color:#777">${footerLines.map(esc).join("<br>")}<br>You are receiving this because you are a business contact of ${esc(o.sender)}. <a href="${esc(o.unsubscribeUrl)}" style="color:#777">Unsubscribe</a></p></div></body></html>`;
  const text = `${paras.join("\n\n")}\n\n${files.text ? `${files.text}\n` : ""}${SIG_TEXT_MARK}--\n${footerLines.join("\n")}\nTo stop receiving these emails: ${o.unsubscribeUrl}\n`;
  return { html, text };
}
