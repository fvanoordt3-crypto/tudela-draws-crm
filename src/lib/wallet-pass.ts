/**
 * Business cards kept in a phone wallet. Apps like HiHello, Popl, Blinq, Wave and many free
 * "wallet business card" makers give people an Apple Wallet pass (.pkpass) or a Google Wallet pass
 * with their details and a QR code. When the pass is sent as a file (AirDrop, email, WhatsApp), it is
 * a zip with a pass.json inside: the QR code's text plus labelled fields (Name, Title, Email...).
 *
 * Pure code: the zip is opened by the caller (jszip), this only reads pass.json.
 */

interface PassField { key?: string; label?: string; value?: unknown; attributedValue?: unknown }
interface PassJson {
  organizationName?: string;
  description?: string;
  logoText?: string;
  barcode?: { message?: string };
  barcodes?: { message?: string }[];
  generic?: Record<string, PassField[] | undefined>;
  storeCard?: Record<string, PassField[] | undefined>;
  eventTicket?: Record<string, PassField[] | undefined>;
  coupon?: Record<string, PassField[] | undefined>;
  boardingPass?: Record<string, PassField[] | undefined>;
}

const GROUPS = ["headerFields", "primaryFields", "secondaryFields", "auxiliaryFields", "backFields"];

/**
 * Labels that tell which kind of number or address it is, kept as on a printed card
 * ("Mobile: 305...", "Office: ..."). Name, title and company are kept without their label,
 * the way they are printed on a card.
 */
const LABEL = /^(email|e-mail|phone|tel|telefono|teléfono|office|ufficio|oficina|mobile|cell|cellulare|móvil|celular|whatsapp|fax|web|website|sito|sitio)$/i;

/**
 * The QR code's text (if any) and the pass's details as card-like text lines.
 * `code` is what a scanner would read from the pass's QR code (a vCard, a card link...).
 */
export function readPassJson(json: unknown): { code: string | null; text: string } {
  const p = (json ?? {}) as PassJson;
  const code = p.barcodes?.find((b) => b?.message)?.message ?? p.barcode?.message ?? null;
  const style = p.generic ?? p.storeCard ?? p.eventTicket ?? p.coupon ?? p.boardingPass ?? {};
  const lines: string[] = [];
  for (const g of GROUPS) {
    for (const f of style[g] ?? []) {
      const v = typeof f.value === "string" || typeof f.value === "number" ? String(f.value).trim() : "";
      if (!v) continue;
      // Back-of-pass text can be long: keep each line.
      for (const part of v.split(/\r?\n/).map((x) => x.trim()).filter(Boolean)) {
        const label = (f.label ?? "").trim();
        lines.push(label && LABEL.test(label) ? `${label}: ${part}` : part);
      }
    }
  }
  const org = (p.organizationName ?? p.logoText ?? "").trim();
  if (org && !lines.some((l) => l.toLowerCase().includes(org.toLowerCase()))) lines.push(org);
  return { code: code ? String(code) : null, text: lines.join("\n") };
}
