"use client";

import type { CleanSample, SampleDraft, SampleInfo, SampleRow } from "@/lib/sample-request";

// The rep's "Send request" (15 Dec 2026): two small plain requests and the Excel built here in the
// browser, so the server stays inside Cloudflare's free plan.

type Problem = { en: string; it: string };
export type SendAnswer =
  | { ok: true; sent: "mailbox" | "app"; to: string; cc: string; mailto?: string; file?: { base64: string; name: string }; followUpOn: string | null }
  | { ok: false; problems?: Problem[]; error?: string };
type SheetAnswer = { ok: true; sample: CleanSample; rows: SampleRow[]; info: SampleInfo } | { ok: false; problems?: Problem[]; error?: string };

/** Anything that is not our JSON becomes a readable error (one retry on a server hiccup). */
async function post<T>(body: unknown, lang: "en" | "it"): Promise<T | { ok: false; error: string }> {
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch("/api/samples/send", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
    } catch {
      if (attempt === 0) { await new Promise((r) => setTimeout(r, 1200)); continue; }
      return { ok: false, error: lang === "it" ? "Sin conexión. Intenta de nuevo." : "No connection. Try again." };
    }
    if ((res.headers.get("content-type") ?? "").includes("application/json")) return (await res.json()) as T;
    if (res.redirected || res.url.includes("/login")) return { ok: false, error: lang === "it" ? "Sesión vencida: recarga la página e inicia sesión." : "You were signed out: reload the page and sign in." };
    if (attempt === 0 && res.status >= 500) { await new Promise((r) => setTimeout(r, 1200)); continue; }
    const text = (await res.text().catch(() => "")).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 140);
    return { ok: false, error: `${lang === "it" ? "El servidor respondió" : "The server answered"} ${res.status}${text ? `: ${text}` : ""}` };
  }
}

const toBase64 = (bytes: Uint8Array) => { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };

export async function sendSamples(draft: SampleDraft, saveAddress: boolean, lang: "en" | "it"): Promise<SendAnswer> {
  const sheet = await post<SheetAnswer>({ step: "sheet", draft }, lang);
  if (!sheet.ok) return sheet;
  let file = "";
  let name = "";
  try {
    const [{ sampleWorkbook }, { sampleFileName }] = await Promise.all([import("@/lib/sample-sheet"), import("@/lib/sample-request")]);
    file = toBase64(await sampleWorkbook(sheet.sample, sheet.rows, sheet.info));
    name = sampleFileName(sheet.sample, sheet.info.date);
  } catch { /* the server builds it instead */ }
  const r = await post<SendAnswer>({ step: "send", draft, saveAddress, file }, lang);
  if (r.ok && r.sent === "app" && !r.file) return { ...r, file: { base64: file, name } };
  return r;
}
