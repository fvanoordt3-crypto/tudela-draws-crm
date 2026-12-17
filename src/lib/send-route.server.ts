import "server-only";
// Decides how a rep's emails go out: through their own connected Gmail/Outlook mailbox
// (free, preferred) or, if the owner set one up, through the shared email service (Resend).

import { getAccessToken, isConnection } from "@/lib/oauth";
import { mailConfig, mailReady, sendMails, type OutMail } from "@/lib/mail.server";
import { batchFor, dailyCapFor, gapMs, sendViaMailbox, type Mailbox } from "@/lib/mailbox-send";
import type { createClient } from "@/lib/supabase/server";

type Supa = Awaited<ReturnType<typeof createClient>>;

export type SendRoute =
  | { kind: "mailbox"; mb: Mailbox; cap: number; batch: number }
  | { kind: "service"; cap: number; batch: number };

/** What the screens show: how this rep's email will be sent, or why it can't be yet. */
export interface SendStatus { via: "gmail" | "outlook" | "service" | null; email?: string; cap: number; usedToday: number; needsSendPermission: boolean; brokenReason?: string; addressMissing: boolean }

export async function sendRoute(supabase: Supa, fallbackEmail?: string): Promise<{ route: SendRoute | null; needsSendPermission: boolean; brokenReason?: string }> {
  const a = await getAccessToken(supabase).catch(() => null);
  if (isConnection(a) && a.canSend && (a.email || fallbackEmail)) {
    const mb: Mailbox = { provider: a.provider, email: (a.email || fallbackEmail) as string, token: a.token };
    return { route: { kind: "mailbox", mb, cap: dailyCapFor(mb), batch: batchFor(mb.provider) }, needsSendPermission: false };
  }
  const broken = a && !isConnection(a) ? `Your ${a.provider === "google" ? "Google" : "Microsoft"} connection stopped working (${a.error}). Reconnect it in My account.` : undefined;
  const needsSendPermission = isConnection(a) && !a.canSend;
  if (mailReady()) return { route: { kind: "service", cap: mailConfig().dailyCap, batch: 50 }, needsSendPermission };
  return { route: null, needsSendPermission, brokenReason: broken };
}

/** Campaign emails this rep sent in the last 24 hours (the providers count a rolling day). */
export async function sentLast24h(supabase: Supa, userId: string): Promise<number> {
  const since = new Date(Date.now() - 86400000).toISOString();
  const { count } = await supabase.from("campaign_recipients").select("id, campaigns!inner(owner_id)", { count: "exact", head: true }).eq("campaigns.owner_id", userId).eq("status", "sent").gte("sent_at", since);
  return count ?? 0;
}

export async function sendStatus(supabase: Supa, userId: string, fallbackEmail?: string): Promise<SendStatus> {
  const [{ route, needsSendPermission, brokenReason }, used] = await Promise.all([sendRoute(supabase, fallbackEmail), sentLast24h(supabase, userId)]);
  const via = !route ? null : route.kind === "service" ? "service" : route.mb.provider === "google" ? "gmail" : "outlook";
  return { via, email: route?.kind === "mailbox" ? route.mb.email : undefined, cap: route?.cap ?? 0, usedToday: used, needsSendPermission, brokenReason, addressMissing: !mailConfig().address };
}

/**
 * Pause between two groups of a campaign. Sending everything in one burst is what makes Gmail and
 * Outlook suspect spam, so a 200-person campaign goes out in groups of 12–25 about 40 seconds apart
 * (roughly 10 minutes in all) while the rep keeps the page open.
 */
export const PACE_MS = 40_000;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Sends the list in order. A null result means "not tried, leave it queued": that happens when
 * the mailbox sign-in expired or the provider asked us to slow down, so nobody is skipped.
 */
export async function deliver(route: SendRoute, mails: OutMail[]): Promise<{ results: ({ ok: boolean; error?: string } | null)[]; stopped?: string }> {
  if (route.kind === "service") return { results: await sendMails(mails) };
  const results: ({ ok: boolean; error?: string } | null)[] = mails.map(() => null);
  for (let i = 0; i < mails.length; i++) {
    const m = mails[i];
    if (i > 0) await wait(gapMs(route.mb.provider));
    const r = await sendViaMailbox(route.mb, { to: m.to, subject: m.subject, html: m.html, text: m.text, fromName: m.fromName, replyTo: m.replyTo, unsubscribeUrl: m.unsubscribeUrl, oneClickUrl: m.oneClickUrl });
    if (r.authFailed || r.retryLater) return { results, stopped: r.error };
    results[i] = { ok: r.ok, error: r.error };
  }
  return { results };
}
