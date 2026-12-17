import { createClient } from "@supabase/supabase-js";

/**
 * WhatsApp Business (Meta Cloud API) webhook. Every incoming message finds the contact by phone,
 * or creates a consumer lead, and is logged as "WhatsApp recibido" on the contact's timeline.
 *
 * Setup (docs/whatsapp-business.md):
 *   Callback URL:  https://<site>/api/whatsapp?key=<lead-capture key from Equipo > Captura de leads>
 *   Verify token:  the value of WHATSAPP_VERIFY_TOKEN in the hosting settings
 *   Optional:      WHATSAPP_APP_SECRET (Meta app secret) so forged calls are refused.
 */
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** Meta checks the URL once with GET hub.mode=subscribe&hub.verify_token=...&hub.challenge=... */
export async function GET(req: Request) {
  const u = new URL(req.url);
  const token = process.env.WHATSAPP_VERIFY_TOKEN;
  if (u.searchParams.get("hub.mode") === "subscribe" && token && u.searchParams.get("hub.verify_token") === token) {
    return new Response(u.searchParams.get("hub.challenge") ?? "", { status: 200 });
  }
  return json({ ok: false, hint: token ? "verify token does not match" : "set WHATSAPP_VERIFY_TOKEN in hosting" }, 403);
}

async function signatureOk(raw: string, header: string | null, secret: string) {
  if (!header?.startsWith("sha256=")) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw)));
  const hex = [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
  const given = header.slice(7);
  if (given.length !== hex.length) return false;
  let diff = 0;
  for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

type WaMessage = { from: string; timestamp?: string; type: string; text?: { body?: string }; image?: { caption?: string }; button?: { text?: string }; interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } } };

/** What the customer wrote, in a line (media without caption gets a short label). */
function messageText(m: WaMessage): string {
  if (m.type === "text") return m.text?.body ?? "";
  if (m.type === "image") return m.image?.caption ? `[Foto] ${m.image.caption}` : "[Foto]";
  if (m.type === "button") return m.button?.text ?? "";
  if (m.type === "interactive") return m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? "";
  const labels: Record<string, string> = { audio: "[Audio]", video: "[Video]", document: "[Documento]", sticker: "[Sticker]", location: "[Ubicación]", contacts: "[Contacto]" };
  return labels[m.type] ?? `[${m.type}]`;
}

export async function POST(req: Request) {
  const key = new URL(req.url).searchParams.get("key") ?? "";
  if (!key) return json({ ok: false, error: "missing key" }, 401);
  const raw = await req.text();
  if (raw.length > 500_000) return json({ ok: false, error: "too large" }, 413);
  const secret = process.env.WHATSAPP_APP_SECRET;
  if (secret && !(await signatureOk(raw, req.headers.get("x-hub-signature-256"), secret))) return json({ ok: false, error: "bad signature" }, 401);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let body: any;
  try { body = JSON.parse(raw); } catch { return json({ ok: false, error: "unreadable body" }, 400); }

  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  let saved = 0;
  for (const entry of body?.entry ?? []) {
    for (const change of entry?.changes ?? []) {
      const value = change?.value ?? {};
      const names = new Map<string, string>((value.contacts ?? []).map((c: { wa_id: string; profile?: { name?: string } }) => [c.wa_id, c.profile?.name ?? ""]));
      for (const m of (value.messages ?? []) as WaMessage[]) {
        const { data, error } = await supabase.rpc("whatsapp_inbound", { p_key: key, p: { from: m.from, name: names.get(m.from) ?? "", text: messageText(m), timestamp: m.timestamp ?? "" } });
        if (error) return json({ ok: false, error: "not saved" }, 500);
        if (data?.error === "bad key") return json({ ok: false, error: "bad key" }, 401);
        if (data?.ok) saved++;
      }
    }
  }
  // Meta expects a 200 quickly, also for status updates (delivered / read) that carry no messages.
  return json({ ok: true, saved });
}
