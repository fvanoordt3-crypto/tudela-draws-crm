// Sends email through the rep's own Gmail or Outlook mailbox (free: no email service).
// The message leaves from their real address, sits in their Sent folder, and replies come
// back to them. The sign-in (OAuth) itself lives in the calendar/mailbox connection code;
// this file only needs a short-lived access token.

import { b64, b64url, buildMime, type MimeMail } from "./mime";

export type MailProvider = "google" | "microsoft";
export interface Mailbox { provider: MailProvider; email: string; token: string }
export interface SendResult { ok: boolean; error?: string; authFailed?: boolean; retryLater?: boolean }

const CONSUMER_GOOGLE = /@(gmail|googlemail)\.com$/i;
const CONSUMER_MS = /@(outlook|hotmail|live|msn)\.[a-z.]+$/i;

/**
 * How many people one mailbox may email per rolling 24 hours. Kept below the providers' own
 * limits (Gmail 500, Google Workspace 2,000, Outlook.com ~300, Microsoft 365 10,000) so a busy
 * day never gets the rep's mailbox suspended.
 */
export function dailyCapFor(mb: Pick<Mailbox, "provider" | "email">): number {
  if (mb.provider === "google") return CONSUMER_GOOGLE.test(mb.email) ? 400 : 1500;
  return CONSUMER_MS.test(mb.email) ? 250 : 1000;
}

/** Pause between two emails. Microsoft allows 30 a minute; Gmail has no per-minute limit at this size. */
export const gapMs = (p: MailProvider) => (p === "microsoft" ? 2100 : 150);

/** How many emails one click of "send next batch" handles (each call must finish well within a minute). */
export const batchFor = (p: MailProvider) => (p === "microsoft" ? 12 : 25);

function explain(status: number, body: string, p: MailProvider): SendResult {
  const who = p === "google" ? "Gmail" : "Outlook";
  if (status === 401) return { ok: false, authFailed: true, error: `${who} sign-in expired. Reconnect your mailbox in My account.` };
  if (status === 403 && /insufficient|scope|AccessDenied|ErrorAccessDenied/i.test(body)) return { ok: false, authFailed: true, error: `${who} did not give permission to send. Reconnect your mailbox and tick “Send email”.` };
  if (status === 429 || /rateLimitExceeded|userRateLimitExceeded|ApplicationThrottled|dailyLimitExceeded/i.test(body)) return { ok: false, retryLater: true, error: `${who} asked us to slow down. The rest will go out when you press Continue later.` };
  if (status === 400 && /invalid.*(to|recipient)|Invalid To header|ErrorInvalidRecipients/i.test(body)) return { ok: false, error: "The email address was refused as invalid." };
  const msg = body.match(/"message"\s*:\s*"([^"]{1,200})"/)?.[1];
  return { ok: false, error: `${who} said ${status}${msg ? `: ${msg}` : ""}` };
}

export async function sendViaMailbox(mb: Mailbox, mail: Omit<MimeMail, "from"> & { fromName: string }, f: typeof fetch = fetch): Promise<SendResult> {
  const mime = buildMime({ ...mail, from: { name: mail.fromName, email: mb.email } });
  try {
    const res = mb.provider === "google"
      ? await f("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
          method: "POST",
          headers: { Authorization: `Bearer ${mb.token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ raw: b64url(mime) }),
        })
      : await f("https://graph.microsoft.com/v1.0/me/sendMail", {
          method: "POST",
          headers: { Authorization: `Bearer ${mb.token}`, "Content-Type": "text/plain" },
          body: b64(mime),
        });
    if (res.ok) return { ok: true };
    return explain(res.status, await res.text().catch(() => ""), mb.provider);
  } catch (e) {
    return { ok: false, retryLater: true, error: `Could not reach ${mb.provider === "google" ? "Gmail" : "Outlook"}: ${(e as Error).message}` };
  }
}
