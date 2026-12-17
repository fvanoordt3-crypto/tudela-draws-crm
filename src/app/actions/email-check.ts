"use server";

/**
 * Does an email's domain exist and take mail? Checked with a public DNS lookup (Cloudflare's free
 * 1.1.1.1 over HTTPS, from our server): only the domain ("valleverde.it") is looked up, never the
 * address. A card misread as "valleverde.lt" or "gourmetfods.com" has no mail server, so the scanner
 * flags the email for the rep instead of saving it (what the paid scanners' "verified email" does).
 */
import { requireProfile } from "@/lib/session";

type Answer = { Status?: number; Answer?: { type: number }[] };

async function lookup(name: string, type: "MX" | "A"): Promise<Answer | null> {
  try {
    const r = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${type}`, {
      headers: { accept: "application/dns-json" },
      signal: AbortSignal.timeout(3000),
    });
    return r.ok ? ((await r.json()) as Answer) : null;
  } catch {
    return null;
  }
}

/** "ok": the domain takes mail. "none": it doesn't exist / can't take mail. "unknown": couldn't check. */
export async function checkEmailDomain(email: string): Promise<"ok" | "none" | "unknown"> {
  try { await requireProfile(); } catch { return "unknown"; }
  const domain = email.split("@")[1]?.trim().toLowerCase() ?? "";
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) return "unknown";
  const mx = await lookup(domain, "MX");
  if (!mx) return "unknown";
  if (mx.Status === 3) return "none"; // NXDOMAIN: no such domain
  if (mx.Answer?.some((a) => a.type === 15)) return "ok";
  // No MX record: mail can still go to the domain's own address (A record).
  const a = await lookup(domain, "A");
  if (!a) return "unknown";
  return a.Answer?.some((x) => x.type === 1) ? "ok" : "none";
}
