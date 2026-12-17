"use server";

import { requireProfile } from "@/lib/session";
import { fromApollo, type PersonLookup } from "@/lib/apollo";
import { matchCompany } from "@/app/actions/contacts";
import { isFreeMail } from "@/lib/card-parse";
import { normalizeDomain, tidyWebsite } from "@/lib/normalize";
import { bestHints, companyFromDomain, companyNameFromHtml, countryFromDomain, safeDomain, type Hint } from "@/lib/person-hints";

/** Is the online lookup switched on (APOLLO_API_KEY set in Cloudflare)? */
export async function lookupAvailable(): Promise<boolean> {
  await requireProfile();
  return !!process.env.APOLLO_API_KEY;
}

/**
 * Look a person up on Apollo.io from what the rep typed (name + company, or an email) to pre-fill the
 * New contact form. The rep sees everything before saving. Phone reveals cost 8 credits and need a
 * webhook, so only the company's main line is used. Nothing is saved here.
 */
export async function lookupPerson(input: { first: string; last: string; company?: string; email?: string; website?: string; linkedin?: string }): Promise<{ person?: PersonLookup; error?: string }> {
  const me = await requireProfile();
  if (me.role === "viewer") return { error: "not allowed" };
  const key = process.env.APOLLO_API_KEY;
  if (!key) return { error: "off" };
  const email = (input.email ?? "").trim().toLowerCase();
  const name = `${input.first ?? ""} ${input.last ?? ""}`.trim();
  const linkedin = /linkedin\.com\/in\//i.test(input.linkedin ?? "") ? input.linkedin!.trim() : "";
  if (!email && !linkedin && (name.split(/\s+/).length < 2 || !(input.company || input.website))) return { error: "need_more" };
  const qs = new URLSearchParams();
  if (input.first) qs.set("first_name", input.first.trim());
  if (input.last) qs.set("last_name", input.last.trim());
  if (email) qs.set("email", email);
  // A LinkedIn link (from a profile QR code): Apollo matches on it; LinkedIn itself is never read.
  if (linkedin) qs.set("linkedin_url", linkedin);
  if (input.company) qs.set("organization_name", input.company.trim());
  const domain = (input.website || (email.includes("@") ? email.split("@")[1] : "")).replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0];
  if (domain && !/^(gmail|yahoo|hotmail|outlook|icloud|aol|live|msn|me)\./i.test(domain)) qs.set("domain", domain);
  try {
    const res = await fetch(`https://api.apollo.io/api/v1/people/match?${qs}`, {
      method: "POST",
      headers: { "x-api-key": key, "Content-Type": "application/json", "Cache-Control": "no-cache", accept: "application/json" },
      signal: AbortSignal.timeout(12000),
    });
    if (res.status === 401 || res.status === 403) return { error: "key" };
    if (res.status === 429) return { error: "limit" };
    if (!res.ok) return { error: `Apollo ${res.status}` };
    const person = fromApollo(await res.json());
    if (!person) return { error: "not_found" };
    return { person };
  } catch {
    return { error: "network" };
  }
}

/** The company's own public home page: its name, and proof the website exists. One page, 5 seconds at most. */
async function homePage(domain: string): Promise<{ name: string; ok: boolean }> {
  const d = safeDomain(domain);
  if (!d) return { name: "", ok: false };
  for (const url of [`https://www.${d}/`, `https://${d}/`]) {
    try {
      const res = await fetch(url, { headers: { accept: "text/html", "user-agent": "Mozilla/5.0 (compatible; Tudela DrawsCRM link preview)" }, redirect: "follow", signal: AbortSignal.timeout(5000) });
      if (!res.ok || !(res.headers.get("content-type") ?? "").includes("html")) continue;
      const reader = res.body?.getReader();
      let html = "";
      if (reader) {
        const dec = new TextDecoder();
        while (html.length < 80000) { const { done, value } = await reader.read(); if (done) break; html += dec.decode(value, { stream: true }); }
        void reader.cancel().catch(() => null);
      }
      return { name: companyNameFromHtml(html, d), ok: true };
    } catch { /* try the next form of the address */ }
  }
  return { name: "", ok: false };
}

/**
 * Suggestions for the New contact form from what the rep has typed so far. Our CRM first (a company
 * with this email's domain), then the email itself (website, country from ".ar", ".es"...), then the
 * company's own home page (its real name), and Apollo.io when asked and the key is set. Nothing is saved.
 */
export async function suggestPerson(input: { first: string; last: string; email: string; company?: string; website?: string; apollo?: boolean; linkedin?: string }): Promise<{ hints: Hint[]; apollo: string }> {
  await requireProfile();
  const email = (input.email ?? "").trim().toLowerCase();
  const fromEmail = /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(email) ? normalizeDomain(email) : "";
  const workDomain = fromEmail && !isFreeMail(fromEmail) ? fromEmail : "";
  const domain = workDomain || normalizeDomain(input.website ?? "");
  const hints: Hint[] = [];
  const tasks: Promise<unknown>[] = [];

  if (domain || (input.company ?? "").trim().length >= 3) {
    tasks.push(matchCompany(input.company ?? "", domain).catch(() => null).then(async (hit) => {
      if (hit) {
        hints.push({ field: "company", value: hit.name, source: "crm", hit });
        if (hit.website) hints.push({ field: "website", value: tidyWebsite(hit.website), source: "crm" });
        if (hit.city) hints.push({ field: "city", value: hit.city, source: "crm" });
        if (hit.province) hints.push({ field: "province", value: hit.province, source: "crm" });
      } else if (domain) {
        const page = await homePage(domain);
        if (page.ok) hints.push({ field: "website", value: tidyWebsite(domain), source: "website" });
        else if (workDomain) hints.push({ field: "website", value: tidyWebsite(domain), source: "email" });
        if (!(input.company ?? "").trim()) {
          if (page.name) hints.push({ field: "company", value: page.name, source: "website" });
          else if (workDomain) hints.push({ field: "company", value: companyFromDomain(domain), source: "email" });
        }
      }
    }));
  }
  if (domain) {
    const c = countryFromDomain(domain);
    if (c) hints.push({ field: "country", value: c, source: workDomain ? "email" : "website" });
  }

  let apollo = "skipped";
  if (input.apollo) {
    tasks.push(lookupPerson({ first: input.first, last: input.last, email, company: input.company, website: input.website, linkedin: input.linkedin }).then((r) => {
      apollo = r.person ? "found" : (r.error ?? "not_found");
      const p = r.person;
      if (!p) return;
      const add = (field: Hint["field"], value: string) => { if (value) hints.push({ field, value, source: "apollo" }); };
      add("first_name", p.first_name); add("last_name", p.last_name);
      add("company", p.company); add("job_title", p.job_title); add("email", p.email);
      add("website", tidyWebsite(p.website)); add("phone", p.company_phone); add("city", p.city);
      add("linkedin_url", p.linkedin_url);
      if (p.country && p.country !== "PE") add("country", p.country); else add("province", p.state);
    }).catch(() => { apollo = "network"; }));
  }
  await Promise.all(tasks);
  return { hints: bestHints(hints), apollo };
}
