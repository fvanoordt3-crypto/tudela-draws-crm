// A one-to-one email written by the rep: plain and personal, like one typed in Gmail.
// No marketing footer (it is not a campaign); just the text, with links made clickable.
// The rep's signature goes at SIG_MARK (lib/signature.ts withSignature).

import { attachmentBlock, type LinkedFile } from "./email-attachments";
import { SIG_MARK } from "./signature";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function personalEmail(body: string, files: LinkedFile[] = []): { html: string; text: string } {
  const att = attachmentBlock(files);
  const text = body.replace(/\r\n/g, "\n").trim();
  const paras = text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const link = (t: string) => esc(t).replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)])/g, '<a href="$1">$1</a>').replace(/\n/g, "<br>");
  const html = `<!doctype html><html><body><div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#222">${paras.map((p) => `<p style="margin:0 0 12px">${link(p)}</p>`).join("")}${att.html}${SIG_MARK}</div></body></html>`;
  return { html, text: `${text}\n${att.text ? `\n${att.text}` : ""}` };
}
