// "Contact IT" from the "?" help panel (joe, 14 Dec 2026): a rep writes a question, may add a
// screenshot, and the CRM adds the page, the person and the device by itself, so IT never has to
// ask "where were you and on what phone?". Pure code, no network: tested in it-help.test.ts.

export interface ItRequest {
  question: string;
  /** full page address the person was on when they opened "?" */
  page: string;
  /** the browser's own description of the device (navigator.userAgent) */
  agent: string;
  /** screen size, e.g. "390×844" */
  screen?: string;
  /** the person's language in the CRM */
  lang: "en" | "it";
}

export interface ItSender { name: string; email: string; role: string }

export const IT_QUESTION_MAX = 4000;

/** "iPhone · Safari", "Windows · Edge", "Android · Chrome": short enough to read at a glance. */
export function describeDevice(agent: string): string {
  const a = agent || "";
  const os = /iPhone/.test(a) ? "iPhone"
    : /iPad/.test(a) ? "iPad"
    : /Android/.test(a) ? "Android"
    : /Windows/.test(a) ? "Windows"
    : /Mac OS X|Macintosh/.test(a) ? "Mac"
    : /CrOS/.test(a) ? "Chromebook"
    : /Linux/.test(a) ? "Linux"
    : "Unknown device";
  const browser = /Edg\//.test(a) ? "Edge"
    : /OPR\/|Opera/.test(a) ? "Opera"
    : /SamsungBrowser/.test(a) ? "Samsung Internet"
    : /CriOS|Chrome\//.test(a) ? "Chrome"
    : /FxiOS|Firefox\//.test(a) ? "Firefox"
    : /Safari\//.test(a) ? "Safari"
    : "unknown browser";
  return `${os} · ${browser}`;
}

/** Only the CRM page path (no secrets from the query string such as tokens). */
export function pagePath(page: string): string {
  try {
    const u = new URL(page, "https://crm.local");
    return u.pathname || "/";
  } catch {
    return "/";
  }
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The email IT receives: the question first, then the details the CRM filled in. */
export function itEmail(r: ItRequest, who: ItSender, when: Date = new Date()): { subject: string; text: string; html: string } {
  const q = r.question.trim().slice(0, IT_QUESTION_MAX);
  const first = q.split(/\n/)[0].replace(/\s+/g, " ").slice(0, 70);
  const subject = `Tudela Draws CRM help: ${first || "question"} (${who.name || who.email})`;
  const details: [string, string][] = [
    ["From", `${who.name}${who.email ? ` <${who.email}>` : ""} (${who.role})`],
    ["Page", pagePath(r.page)],
    ["Device", describeDevice(r.agent)],
    ...(r.screen ? [["Screen", r.screen] as [string, string]] : []),
    ["CRM language", r.lang === "it" ? "Spanish" : "English"],
    ["Sent", when.toISOString().replace("T", " ").slice(0, 16) + " UTC"],
    ["Browser", r.agent.slice(0, 300) || "unknown"],
  ];
  const text = `${q}\n\n-- Sent from the CRM's \"?\" help button --\n${details.map(([k, v]) => `${k}: ${v}`).join("\n")}\n\nReply to this email to answer.`;
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#1c1917">`
    + `<p style="white-space:pre-wrap">${esc(q)}</p>`
    + `<p style="margin-top:18px;color:#78716c;font-size:12px">Sent from the CRM's "?" help button</p>`
    + `<table style="font-size:12px;color:#44403c;border-collapse:collapse">${details.map(([k, v]) => `<tr><td style="padding:2px 10px 2px 0;color:#78716c">${esc(k)}</td><td style="padding:2px 0">${esc(v)}</td></tr>`).join("")}</table>`
    + `<p style="color:#78716c;font-size:12px">Reply to this email to answer.</p></div>`;
  return { subject, text, html };
}

/** For people without a connected mailbox: opens their email app with everything filled in. */
export function itMailto(to: string, mail: { subject: string; text: string }, hasScreenshot: boolean): string {
  const body = `${mail.text.length > 1700 ? `${mail.text.slice(0, 1700)}\n…` : mail.text}${hasScreenshot ? "\n\n(Screenshot: attach it from your Downloads.)" : ""}`;
  return `mailto:${to}?subject=${encodeURIComponent(mail.subject)}&body=${encodeURIComponent(body)}`;
}
