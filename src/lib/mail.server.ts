import "server-only";

// Sends through Resend (free plan: 3,000 emails a month, 100 a day). Needs two settings on the server:
// RESEND_API_KEY and MAIL_FROM (an address on a domain you verified with them, e.g. sales@yourdomain.com).
// MAIL_ADDRESS is the company postal address shown in the footer (required by US law).
export const mailConfig = () => ({
  key: process.env.RESEND_API_KEY ?? "",
  from: process.env.MAIL_FROM ?? "",
  address: process.env.MAIL_ADDRESS ?? "",
  dailyCap: Math.max(1, Number(process.env.MAIL_DAILY_CAP) || 100),
});
export const mailReady = () => { const c = mailConfig(); return !!c.key && !!c.from && !!c.address; };

export interface OutMail { to: string; subject: string; html: string; text: string; fromName: string; replyTo?: string; unsubscribeUrl: string; oneClickUrl?: string }

const q = (s: string) => s.replace(/["<>\r\n]/g, "").trim();

/** Sends up to 100 emails in one call. Returns one result per mail, in order. */
export async function sendMails(list: OutMail[]): Promise<{ ok: boolean; id?: string; error?: string }[]> {
  const c = mailConfig();
  if (!c.key || !c.from) return list.map(() => ({ ok: false, error: "Email sending is not set up yet." }));
  const addr = c.from.match(/<([^>]+)>/)?.[1] ?? c.from;
  const payload = list.map((m) => ({
    from: `${q(m.fromName) || "Tudela Draws"} <${addr}>`,
    to: [m.to],
    subject: m.subject,
    html: m.html,
    text: m.text,
    reply_to: m.replyTo,
    headers: { "List-Unsubscribe": m.oneClickUrl ? `<${m.oneClickUrl}>, <${m.unsubscribeUrl}>` : `<${m.unsubscribeUrl}>`, ...(m.oneClickUrl ? { "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } : {}) },
  }));
  try {
    const res = await fetch("https://api.resend.com/emails/batch", { method: "POST", headers: { Authorization: `Bearer ${c.key}`, "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    const j = (await res.json().catch(() => ({}))) as { data?: { id: string }[]; message?: string; error?: { message?: string } };
    if (!res.ok) { const msg = j.message ?? j.error?.message ?? `Email service said ${res.status}`; return list.map(() => ({ ok: false, error: msg })); }
    return list.map((_, i) => ({ ok: true, id: j.data?.[i]?.id }));
  } catch (e) {
    return list.map(() => ({ ok: false, error: (e as Error).message }));
  }
}
