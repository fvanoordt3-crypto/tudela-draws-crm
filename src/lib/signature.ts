// Email signatures (joe, 16 Dec: "a must"). Each rep saves theirs once in Settings; the CRM adds it
// under every email it sends from their mailbox. Pure code (no network, no DOM) so the same cleaning runs
// in the browser (paste preview) and on the server (before saving and sending). Tested in signature.test.ts.

export interface Signature {
  /** cleaned HTML of the text part (what the rep typed or pasted from Outlook/Gmail) */
  html: string;
  /** add it to CRM emails */
  enabled: boolean;
  /** public https address of the logo picture, shown under the text */
  logoUrl: string | null;
  /** logo width in pixels */
  logoWidth: number;
}

export const LOGO_SIZES = { s: 120, m: 170, l: 230 } as const;
export const MAX_SIGNATURE_HTML = 30000;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const TAGS = new Set(["p", "br", "div", "span", "b", "strong", "i", "em", "u", "a", "img", "table", "tbody", "thead", "tr", "td", "th", "font", "hr", "small", "sup", "sub", "ul", "ol", "li", "h1", "h2", "h3", "h4", "center"]);
const VOID = new Set(["br", "img", "hr"]);
/** tags whose whole content is dropped (Outlook pastes carry <style> and Office XML) */
const DROP = new Set(["script", "style", "head", "title", "xml", "template", "noscript", "iframe", "object", "embed", "svg", "math", "select", "textarea", "button"]);
const ATTRS = new Set(["href", "src", "alt", "title", "width", "height", "style", "color", "face", "size", "align", "valign", "border", "cellpadding", "cellspacing", "bgcolor"]);
const CSS = new Set(["color", "background-color", "background", "font-family", "font-size", "font-weight", "font-style", "text-decoration", "line-height", "letter-spacing", "text-align", "vertical-align", "width", "height", "max-width", "min-width", "margin", "margin-top", "margin-bottom", "margin-left", "margin-right", "padding", "padding-top", "padding-bottom", "padding-left", "padding-right", "border", "border-top", "border-bottom", "border-left", "border-right", "border-collapse", "border-radius", "display", "white-space", "text-transform"]);

const decode = (s: string) => s.replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d))).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/&amp;/g, "&");

/** A link the email may carry: web, email and phone only (never javascript:, data: or file:). */
export function safeHref(raw: string): string | null {
  const v = decode(raw).trim().replace(/[\u0000-\u001f\s]+/g, (m) => (m.includes(" ") ? " " : ""));
  if (/^(https?:\/\/|mailto:|tel:)/i.test(v)) return v.replace(/ /g, "%20");
  if (/^www\./i.test(v)) return `https://${v}`;
  return null;
}

/** A picture the recipient's mail app can show: only real web addresses (no data:, cid: or file: pictures). */
export function safeSrc(raw: string): string | null {
  const v = decode(raw).trim();
  return /^https?:\/\/[^\s"'<>]+$/i.test(v) ? v : null;
}

function cleanStyle(raw: string): string {
  const out: string[] = [];
  for (const decl of decode(raw).split(";")) {
    const i = decl.indexOf(":");
    if (i < 0) continue;
    const prop = decl.slice(0, i).trim().toLowerCase();
    const val = decl.slice(i + 1).trim();
    if (!CSS.has(prop) || !val || val.length > 200) continue;
    if (/url\s*\(|expression|javascript:|behavior|[<>"\\]|@import/i.test(val)) continue;
    out.push(`${prop}:${val}`);
  }
  return out.join(";");
}

function cleanAttrs(tag: string, raw: string): string {
  const out: string[] = [];
  const re = /([a-zA-Z_:][-\w:.]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) {
    const name = m[1].toLowerCase();
    const val = m[2] ?? m[3] ?? m[4] ?? "";
    if (!ATTRS.has(name)) continue;
    if (name === "href") {
      if (tag !== "a") continue;
      const h = safeHref(val);
      if (h) out.push(`href="${esc(h)}"`);
      continue;
    }
    if (name === "src") {
      if (tag !== "img") continue;
      const s = safeSrc(val);
      if (s) out.push(`src="${esc(s)}"`);
      continue;
    }
    if (name === "style") {
      const s = cleanStyle(val);
      if (s) out.push(`style="${esc(s)}"`);
      continue;
    }
    const v = decode(val).slice(0, 120);
    if (/[<>]|javascript:/i.test(v)) continue;
    out.push(`${name}="${esc(v)}"`);
  }
  return out.length ? ` ${out.join(" ")}` : "";
}

/**
 * Keeps only safe, email-friendly HTML: text, line breaks, bold/italic, colours, tables, links and web
 * pictures. Drops scripts, Office XML, forms, event handlers and pictures that only live on the rep's PC.
 */
export function cleanSignatureHtml(raw: string): string {
  const src = (raw ?? "").slice(0, 400000)
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, "")
    .replace(/<![^>]*>/g, "")
    .replace(/<\?[^>]*>/g, "");
  const tagRe = /<(\/?)([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  let out = "";
  let last = 0;
  let dropping: string | null = null;
  let dropDepth = 0;
  const open: string[] = [];
  let m: RegExpExecArray | null;
  const text = (s: string) => s.replace(/</g, "&lt;").replace(/>/g, "&gt;");
  while ((m = tagRe.exec(src))) {
    const between = src.slice(last, m.index);
    last = tagRe.lastIndex;
    const closing = m[1] === "/";
    const tag = m[2].toLowerCase();
    if (dropping) {
      if (tag === dropping) dropDepth += closing ? -1 : 1;
      if (dropDepth <= 0) dropping = null;
      continue;
    }
    out += text(between);
    if (DROP.has(tag)) {
      if (!closing && !/\/\s*$/.test(m[3])) { dropping = tag; dropDepth = 1; }
      continue;
    }
    if (!TAGS.has(tag)) {
      // Unknown wrappers (Outlook's <o:p>, <body>, <section>…) disappear but keep their text.
      continue;
    }
    if (VOID.has(tag)) {
      if (closing) continue;
      if (tag === "img") {
        const a = cleanAttrs("img", m[3]);
        if (/\ssrc="/.test(a)) out += `<img${a}>`;
        continue;
      }
      out += `<${tag}${tag === "hr" ? cleanAttrs(tag, m[3]) : ""}>`;
      continue;
    }
    if (closing) {
      const at = open.lastIndexOf(tag);
      if (at < 0) continue;
      while (open.length > at) out += `</${open.pop()}>`;
      continue;
    }
    open.push(tag);
    out += `<${tag}${cleanAttrs(tag, m[3])}>`;
  }
  if (!dropping) out += text(src.slice(last));
  while (open.length) out += `</${open.pop()}>`;
  return tidy(out);
}

/** Removes empty leading/trailing lines and paragraphs, so the signature never starts with a gap. */
function tidy(html: string): string {
  let h = html.replace(/\u00a0/g, " ").replace(/&nbsp;/g, " ").trim();
  const edge = /^(?:\s|<br>|<p>\s*<\/p>|<div>\s*<\/div>|<p>\s*<br>\s*<\/p>|<div>\s*<br>\s*<\/div>)+|(?:\s|<br>|<p>\s*<\/p>|<div>\s*<\/div>|<p>\s*<br>\s*<\/p>|<div>\s*<br>\s*<\/div>)+$/g;
  h = h.replace(edge, "");
  return h;
}

/** Plain lines typed by the rep turned into signature HTML (one line per line). */
export function textToSignatureHtml(text: string): string {
  const lines = (text ?? "").replace(/\r\n/g, "\n").trim().split("\n");
  const link = (t: string) => esc(t)
    .replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)])/g, '<a href="$1">$1</a>')
    .replace(/(^|[\s(])(www\.[^\s<]+[^\s<.,;:!?)])/g, '$1<a href="https://$2">$2</a>')
    .replace(/([\w.+-]+@[\w-]+\.[\w.-]+[a-z])/gi, '<a href="mailto:$1">$1</a>');
  return lines.map((l) => link(l.trim())).join("<br>");
}

/** The text version of the signature, for the plain-text part of the email. */
export function signatureText(html: string): string {
  const t = (html ?? "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-4]|table)>/gi, "\n")
    .replace(/<\/t[dh]>/gi, "  ")
    .replace(/<a\s[^>]*href="(https?:[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_, href: string, inner: string) => {
      const label = inner.replace(/<[^>]+>/g, "").trim();
      const h = decode(href);
      if (!label) return h;
      return h.includes(decode(label).replace(/^https?:\/\//, "")) ? label : `${label} (${h})`;
    })
    .replace(/<[^>]+>/g, "");
  return decode(t).split("\n").map((l) => l.replace(/[ \t]+/g, " ").trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** The block added to the email: the text, then the logo. */
export function signatureBlock(sig: Pick<Signature, "html" | "logoUrl" | "logoWidth">): { html: string; text: string } {
  const logo = sig.logoUrl && safeSrc(sig.logoUrl) ? `<div style="margin-top:8px"><img src="${esc(sig.logoUrl)}" width="${Math.round(sig.logoWidth) || LOGO_SIZES.m}" alt="" style="display:block;border:0;height:auto;max-width:100%"></div>` : "";
  if (!sig.html.trim() && !logo) return { html: "", text: "" };
  return {
    html: `<div class="crm-signature" style="margin-top:18px;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.4;color:#222">${sig.html}${logo}</div>`,
    text: signatureText(sig.html),
  };
}

/** Where emails built by the CRM want the signature to go (before attachments-free footers). */
export const SIG_MARK = "<!--crm-signature-->";
/** Same, in the plain-text part (campaigns: above the unsubscribe footer). */
export const SIG_TEXT_MARK = "[[crm-signature]]";

/**
 * Adds the signature to a built email. It goes where the email marks it, else just before </body>, else at the end.
 * The text part gets the usual "-- " line above it, like Gmail and Outlook.
 */
export function withSignature<T extends { html: string; text: string }>(mail: T, sig: Pick<Signature, "html" | "logoUrl" | "logoWidth" | "enabled"> | null | undefined): T {
  const bare = { ...mail, html: mail.html.replace(SIG_MARK, ""), text: mail.text.replace(SIG_TEXT_MARK, "") };
  if (!sig || !sig.enabled) return bare;
  const b = signatureBlock(sig);
  if (!b.html) return bare;
  let html: string;
  if (mail.html.includes(SIG_MARK)) html = mail.html.replace(SIG_MARK, b.html);
  else if (/<\/body>/i.test(mail.html)) html = mail.html.replace(/<\/body>(?![\s\S]*<\/body>)/i, `${b.html}</body>`);
  else html = mail.html + b.html;
  const text = !b.text ? bare.text
    : mail.text.includes(SIG_TEXT_MARK) ? mail.text.replace(SIG_TEXT_MARK, `-- \n${b.text}\n\n`)
    : `${mail.text.replace(/\s+$/, "")}\n\n-- \n${b.text}\n`;
  return { ...mail, html, text };
}

/** A first draft for a rep with no signature yet: name, company, email, website from their work address. */
export function starterSignature(o: { name: string; email: string; lang: "en" | "it" }): string {
  const domain = (o.email.split("@")[1] ?? "").toLowerCase();
  const free = /^(gmail|googlemail|outlook|hotmail|live|msn|yahoo|icloud|me|aol|proton|protonmail)\./.test(domain);
  const company = domain.startsWith("tudeladraws") ? "Tudela Draws" : "";
  const lines = [o.name.trim(), company, o.email.trim(), domain && !free ? `www.${domain}` : ""].filter(Boolean);
  return textToSignatureHtml(lines.join("\n"));
}

export function cleanSignature(raw: { html?: unknown; enabled?: unknown; logoUrl?: unknown; logoWidth?: unknown }): Signature {
  const html = cleanSignatureHtml(typeof raw.html === "string" ? raw.html : "");
  const w = Number(raw.logoWidth);
  return {
    html,
    enabled: raw.enabled !== false,
    logoUrl: typeof raw.logoUrl === "string" && safeSrc(raw.logoUrl) ? raw.logoUrl : null,
    logoWidth: Number.isFinite(w) ? Math.min(400, Math.max(40, Math.round(w))) : LOGO_SIZES.m,
  };
}
