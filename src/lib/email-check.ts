// Free email checks (no paid service): format, throwaway domains, typos in
// common domains, role and PEC addresses. The DNS (MX) check that confirms the
// domain can receive mail lives in email-check.server.ts.

export type EmailStatus = "unchecked" | "valid" | "risky" | "invalid" | "bounced";

export interface EmailCheck {
  email: string;
  status: EmailStatus;
  /** Machine reason code, translated in the UI. */
  reason:
    | "ok"
    | "empty"
    | "syntax"
    | "disposable"
    | "typo"
    | "role"
    | "pec"
    | "no_mx"
    | "dns_timeout"
    | "bounced";
  suggestion?: string;
}

// Throwaway inbox providers. Short list of the common ones; extend as needed.
export const DISPOSABLE_DOMAINS = new Set([
  "mailinator.com", "guerrillamail.com", "guerrillamail.info", "sharklasers.com", "10minutemail.com", "10minutemail.net",
  "tempmail.com", "temp-mail.org", "temp-mail.io", "yopmail.com", "yopmail.fr", "trashmail.com", "trashmail.de",
  "getnada.com", "nada.email", "dispostable.com", "maildrop.cc", "mailnesia.com", "mintemail.com", "throwawaymail.com",
  "fakeinbox.com", "mohmal.com", "emailondeck.com", "spamgourmet.com", "mytemp.email", "tempail.com", "discard.email",
  "mailcatch.com", "inboxbear.com", "burnermail.io", "33mail.com", "spambox.us", "tempr.email", "moakt.com",
  "byom.de", "trash-mail.com", "jetable.org", "mail-temporaire.fr", "minuteinbox.com", "emailtemporanea.net",
]);

// Domains Italian contacts use most; used to spot typos such as "gmial.com".
export const COMMON_DOMAINS = [
  "gmail.com", "libero.it", "hotmail.it", "hotmail.com", "yahoo.it", "yahoo.com", "outlook.it", "outlook.com",
  "virgilio.it", "alice.it", "tiscali.it", "live.it", "live.com", "icloud.com", "me.com", "fastwebnet.it",
  "tin.it", "email.it", "inwind.it", "aruba.it", "msn.com", "googlemail.com",
];

// Certified email (PEC) providers: legal mail, not read by salespeople.
const PEC_HINTS = ["pec.", ".pec", "legalmail.it", "arubapec.it", "postacert.", "pecimprese.it", "cert.", "sicurezzapostale.it"];

const ROLE_PREFIXES = [
  "info", "amministrazione", "admin", "contabilita", "ordini", "orders", "sales", "vendite", "commerciale",
  "acquisti", "purchasing", "segreteria", "office", "ufficio", "contact", "contatti", "noreply", "no-reply",
  "support", "hello", "hr", "fatture", "fatturazione", "billing", "marketing", "direzione",
];

// Practical format check (RFC 5322 is wider, but real business mail fits this).
const EMAIL_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z]{2,}$/;

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n];
}

export function suggestDomain(domain: string): string | undefined {
  if (COMMON_DOMAINS.includes(domain)) return undefined;
  let best: string | undefined;
  let bestD = 3;
  for (const d of COMMON_DOMAINS) {
    const dist = levenshtein(domain, d);
    if (dist > 0 && dist < bestD) {
      best = d;
      bestD = dist;
    }
  }
  // Also catch a wrong ending on a well-known name: gmail.it, libero.com
  if (!best) {
    const name = domain.split(".")[0];
    const sameName = COMMON_DOMAINS.find((d) => d.split(".")[0] === name);
    if (sameName && ["gmail", "libero", "virgilio", "alice", "tiscali", "fastwebnet"].includes(name)) best = sameName;
  }
  return best;
}

/** Checks that need no network. MX lookup refines a "valid" result on the server. */
export function checkEmailOffline(raw: string): EmailCheck {
  const email = (raw ?? "").trim().toLowerCase();
  if (!email) return { email, status: "unchecked", reason: "empty" };
  if (!EMAIL_RE.test(email) || email.includes("..")) return { email, status: "invalid", reason: "syntax" };
  const [local, domain] = email.split("@");
  if (DISPOSABLE_DOMAINS.has(domain)) return { email, status: "invalid", reason: "disposable" };
  const suggestion = suggestDomain(domain);
  if (suggestion) return { email, status: "risky", reason: "typo", suggestion: `${local}@${suggestion}` };
  if (PEC_HINTS.some((h) => domain.includes(h))) return { email, status: "risky", reason: "pec" };
  const base = local.split(/[+.]/)[0];
  if (ROLE_PREFIXES.includes(base)) return { email, status: "risky", reason: "role" };
  return { email, status: "valid", reason: "ok" };
}

/** Combine the offline result with the DNS answer. */
export function applyDnsResult(check: EmailCheck, dns: "mx" | "a_only" | "none" | "timeout"): EmailCheck {
  if (check.status === "invalid" || check.status === "unchecked") return check;
  if (dns === "none") return { ...check, status: "invalid", reason: "no_mx" };
  if (dns === "timeout") return check.status === "valid" ? { ...check, status: "risky", reason: "dns_timeout" } : check;
  return check;
}

// ---- Bounces and auto-replies ---------------------------------------------

const LEFT_COMPANY_PATTERNS = [
  /non (lavora|fa) pi[uù] parte/i,
  /non (è|e') pi[uù] (in forza|presente|attiv[oa]|dipendente)/i,
  /non lavora pi[uù]/i,
  /ha lasciato (l'azienda|la societ[aà]|la nostra)/i,
  /no longer (with|works|employed|at)/i,
  /has left (the company|our company|the organi[sz]ation)/i,
  /is no longer (with|part of|employed)/i,
  /indirizzo (non|non pi[uù]) (attivo|valido|in uso)/i,
];

const BOUNCE_PATTERNS = [
  /delivery status notification/i,
  /undeliverable|undelivered mail|mail delivery (failed|subsystem)/i,
  /user unknown|no such user|mailbox (unavailable|not found|does not exist)|recipient address rejected/i,
  /address not found|indirizzo non trovato|utente sconosciuto|casella (inesistente|non esistente)/i,
  /550[ -]5\.1\.1|5\.1\.1|5\.1\.10/,
];

export interface BounceScan {
  bounced: string[];
  leftCompany: string[];
}

/**
 * Scan pasted bounce messages or auto-replies. Returns emails that bounced and
 * emails whose auto-reply says the person left the company. `ownDomains` (for
 * example tudela-italia.it) are ignored so our own senders are not flagged.
 */
export function scanBounceText(text: string, ownDomains: string[] = []): BounceScan {
  const bounced = new Set<string>();
  const left = new Set<string>();
  // Split on common message separators so each message is judged on its own.
  const blocks = text.split(/\n-{3,}\n|\n={3,}\n|\n(?=from: )/i);
  for (const block of blocks) {
    const emails = (block.toLowerCase().match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/g) ?? []).filter(
      (e) => !ownDomains.some((d) => e.endsWith("@" + d)) && !/^(mailer-daemon|postmaster|no-?reply)@/.test(e),
    );
    if (emails.length === 0) continue;
    const isBounce = BOUNCE_PATTERNS.some((p) => p.test(block));
    const isLeft = LEFT_COMPANY_PATTERNS.some((p) => p.test(block));
    for (const e of emails) {
      if (isBounce) bounced.add(e);
      else if (isLeft) left.add(e);
    }
  }
  return { bounced: [...bounced], leftCompany: [...left].filter((e) => !bounced.has(e)) };
}
