import { createClient } from "@supabase/supabase-js";
import { isConsumerLead, isSpam, parseInbound, shopifySignatureOk, sourceFromPath } from "@/lib/lead-capture";

/**
 * Where the online store and the website send new sign-ups:
 *   POST /api/leads/ecommerce?key=...   (Shopify webhook; only buyers who give a company are kept,
 *                                       shoppers are skipped: e-commerce gets its own CRM, joe 14 Dec)
 *   POST /api/leads/website?key=...     (any contact / wholesale form: JSON or a plain HTML form)
 *   POST /api/leads/referral?key=...  and  /api/leads/inbound?key=...
 * The key is checked inside the database (capture_lead), so a wrong key saves nothing.
 * A plain HTML form can add a hidden "redirect" field to send the visitor to a thank-you page.
 */
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type, X-Tudela Draws-Key" };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...CORS } });

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}

export async function GET() {
  return json({ ok: true, hint: "POST sign-ups here. See Team > Lead capture in the CRM." });
}

export async function POST(req: Request, { params }: { params: Promise<{ source: string }> }) {
  const source = sourceFromPath((await params).source);
  if (!source) return json({ ok: false, error: "unknown source" }, 404);
  const url = new URL(req.url);
  const key = url.searchParams.get("key") || req.headers.get("x-tudela-key") || "";
  if (!key) return json({ ok: false, error: "missing key" }, 401);

  const raw = await req.text();
  if (raw.length > 200_000) return json({ ok: false, error: "too large" }, 413);
  // Shopify signs its webhooks; when the app secret is set in hosting, a bad signature is refused.
  const shopifySig = req.headers.get("x-shopify-hmac-sha256");
  const shopifySecret = process.env.SHOPIFY_WEBHOOK_SECRET;
  if (shopifySig && shopifySecret && !(await shopifySignatureOk(raw, shopifySig, shopifySecret))) return json({ ok: false, error: "bad signature" }, 401);

  const type = req.headers.get("content-type") ?? "";
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let body: Record<string, any> = {};
  try {
    body = type.includes("application/json") || raw.trim().startsWith("{") ? JSON.parse(raw || "{}") : Object.fromEntries(new URLSearchParams(raw));
  } catch {
    return json({ ok: false, error: "unreadable body" }, 400);
  }
  const redirect = typeof body.redirect === "string" && /^https:\/\//.test(body.redirect) ? body.redirect : null;
  const done = (payload: unknown, status = 200) => (redirect ? Response.redirect(redirect, 303) : json(payload, status));
  if (isSpam(body)) return done({ ok: true });

  const lead = parseInbound(source, body, url);
  // Sales CRM only: shoppers (no company) are not saved; the store/form still gets a polite OK.
  if (isConsumerLead(lead)) return done({ ok: true, created: false, skipped: "consumer" });
  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  const { data, error } = await supabase.rpc("capture_lead", { p_key: key, p: lead });
  if (error) return json({ ok: false, error: "not saved" }, 500);
  if (!data?.ok) return json({ ok: false, error: data?.error ?? "not saved" }, data?.error === "bad key" ? 401 : 422);
  return done({ ok: true, created: data.created });
}
