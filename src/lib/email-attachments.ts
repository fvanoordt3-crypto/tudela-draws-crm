// Files sent with an email or campaign (catalogs, sell sheets, flyers, price lists).
// They travel as download buttons in the email, not as heavy MIME attachments: the catalogs are
// 3–6 MB, Outlook refuses messages over 4 MB, and big attachments sent to many people are one of
// the main reasons mail lands in spam. The recipient still gets one tap to the PDF.

export interface Attachment {
  name: string;
  /** "/catalogs/x.pdf" = shipped with the app (public); anything else = path in the private sales-files bucket */
  path: string;
  size?: number;
  mime?: string;
}

export const MAX_ATTACHMENTS = 5;
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
/** Where reps' own uploads go inside the sales-files bucket (see crm-import/10-email-attachments.sql). */
export const UPLOAD_PREFIX = "attachments";
/** Download links in a sent email keep working this long. */
export const LINK_DAYS = 365;

export const isShipped = (path: string) => path.startsWith("/");

export function cleanAttachments(raw: unknown): Attachment[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: Attachment[] = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const a = r as Record<string, unknown>;
    const path = typeof a.path === "string" ? a.path.trim() : "";
    const name = typeof a.name === "string" ? a.name.replace(/[\r\n]+/g, " ").trim().slice(0, 120) : "";
    // Shipped files: a plain path on our own site. Storage files: no "..", no leading slash, no scheme.
    const ok = isShipped(path) ? /^\/[\w\-./]+$/.test(path) && !path.includes("..") : /^[\w\-./ ()]+$/.test(path) && !path.includes("..") && path.length <= 300;
    if (!path || !name || !ok || seen.has(path)) continue;
    seen.add(path);
    const size = Number(a.size);
    out.push({ name, path, ...(Number.isFinite(size) && size > 0 ? { size: Math.round(size) } : {}), ...(typeof a.mime === "string" && a.mime ? { mime: a.mime.slice(0, 100) } : {}) });
    if (out.length >= MAX_ATTACHMENTS) break;
  }
  return out;
}

export function fmtSize(bytes?: number): string {
  if (!bytes) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** "PDF", "Image", "Excel"… from the file name or type. */
export function fileKind(a: Pick<Attachment, "name" | "mime"> & { path?: string }): string {
  const extOf = (s?: string) => (s && /\.[a-z0-9]{2,5}$/i.test(s) ? s.split(".").pop()!.toLowerCase() : "");
  const ext = extOf(a.name) || extOf(a.path);
  if (ext === "pdf" || a.mime === "application/pdf") return "PDF";
  if (["png", "jpg", "jpeg", "gif", "webp"].includes(ext) || a.mime?.startsWith("image/")) return "Image";
  if (["xls", "xlsx", "csv"].includes(ext)) return "Excel";
  if (["doc", "docx"].includes(ext)) return "Word";
  if (["ppt", "pptx"].includes(ext)) return "PowerPoint";
  return ext ? ext.toUpperCase() : "File";
}

/** A safe storage file name for an upload: keeps letters, digits, dots and dashes. */
export function safeFileName(name: string): string {
  const base = name.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\w.\-]+/g, "-").replace(/-+/g, "-").replace(/-\./g, ".").replace(/^[-.]+|[-.]+$/g, "");
  return (base || "file").slice(-80);
}

export interface LinkedFile { name: string; url: string; size?: number; kind: string }

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The "Attachments" block at the end of an email, in HTML and plain text. */
export function attachmentBlock(files: LinkedFile[], lang: "en" | "it" = "en"): { html: string; text: string } {
  if (!files.length) return { html: "", text: "" };
  const head = lang === "it" ? "Adjuntos" : "Attachments";
  const dl = lang === "it" ? "Descargar" : "Download";
  const rows = files.map((f) => {
    const meta = [f.kind, fmtSize(f.size)].filter(Boolean).join(" · ");
    return `<tr><td style="padding:8px 10px;border:1px solid #e5e5e5;border-radius:8px"><a href="${esc(f.url)}" style="color:#0b5cad;text-decoration:none;font-weight:bold">&#128206; ${esc(f.name)}</a>${meta ? `<span style="color:#777;font-size:12px"> &nbsp;${esc(meta)}</span>` : ""} &nbsp;<a href="${esc(f.url)}" style="color:#0b5cad;font-size:12px">${dl}</a></td></tr>`;
  }).join(`<tr><td style="height:6px"></td></tr>`);
  const html = `<p style="margin:18px 0 6px;font-size:13px;color:#555">${head}</p><table role="presentation" cellspacing="0" cellpadding="0" style="border-collapse:separate">${rows}</table>`;
  const text = `${head}:\n${files.map((f) => `- ${f.name}${f.size ? ` (${[f.kind, fmtSize(f.size)].join(", ")})` : ""}: ${f.url}`).join("\n")}\n`;
  return { html, text };
}
