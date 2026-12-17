import "server-only";
import { promises as dns } from "node:dns";
import { applyDnsResult, checkEmailOffline, type EmailCheck } from "./email-check";

type DnsAnswer = "mx" | "a_only" | "none" | "timeout";

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | "timeout"> {
  return Promise.race([p, new Promise<"timeout">((r) => setTimeout(() => r("timeout"), ms))]);
}

async function lookupDomain(domain: string): Promise<DnsAnswer> {
  try {
    const mx = await withTimeout(dns.resolveMx(domain), 4000);
    if (mx === "timeout") return "timeout";
    if (mx.length > 0 && !(mx.length === 1 && mx[0].exchange === "")) return "mx";
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code !== "ENODATA" && code !== "ENOTFOUND") return "timeout";
    if (code === "ENOTFOUND") return "none";
  }
  // No MX record: mail can still go to the domain's A record (RFC 5321).
  try {
    const a = await withTimeout(dns.resolve4(domain), 3000);
    if (a === "timeout") return "timeout";
    return a.length > 0 ? "a_only" : "none";
  } catch {
    return "none";
  }
}

/** Check many emails, looking each domain up only once. */
export async function checkEmails(emails: string[]): Promise<Map<string, EmailCheck>> {
  const out = new Map<string, EmailCheck>();
  const domains = new Map<string, Promise<DnsAnswer>>();
  const pending: Promise<void>[] = [];
  for (const raw of new Set(emails.map((e) => e.trim().toLowerCase()).filter(Boolean))) {
    const offline = checkEmailOffline(raw);
    if (offline.status === "invalid" || offline.status === "unchecked") {
      out.set(raw, offline);
      continue;
    }
    const domain = raw.split("@")[1];
    if (!domains.has(domain)) domains.set(domain, lookupDomain(domain));
    pending.push(
      domains.get(domain)!.then((answer) => {
        out.set(raw, applyDnsResult(offline, answer));
      }),
    );
  }
  await Promise.all(pending);
  return out;
}
