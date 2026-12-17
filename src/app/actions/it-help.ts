"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/session";
import { getAccessToken, isConnection, markConnection } from "@/lib/oauth";
import { sendViaMailbox } from "@/lib/mailbox-send";
import { withSignature } from "@/lib/signature";
import { getSignature } from "@/lib/signature.server";
import { emailList } from "@/lib/orders";
import { IT_QUESTION_MAX, itEmail, itMailto, type ItRequest } from "@/lib/it-help";

/** Tudela Draws's IT contact, given by joe on 14 Dec 2026. Used until an admin saves another on the Team page. */
const DEFAULT_IT_EMAIL = "";

/** IT's address (admin can change it on the Team page; kept in app_settings, no new table). */
export async function itHelpEmail(): Promise<string> {
  const supabase = await createClient();
  const { data } = await supabase.from("app_settings").select("value").eq("key", "it_email").maybeSingle();
  return emailList((data?.value as string | undefined) ?? "") || DEFAULT_IT_EMAIL;
}

/** Admin: where "Contact IT" questions go. */
export async function setItHelpEmail(email: string): Promise<{ ok?: true; error?: string }> {
  const me = await requireProfile();
  if (me.role !== "admin") return { error: "Only an admin can change this." };
  const v = emailList(email);
  if (v === null) return { error: "One of those doesn't look like an email address. Separate several with commas." };
  const supabase = await createClient();
  const { error } = await supabase.from("app_settings").upsert({ key: "it_email", value: v || null, updated_by: me.id, updated_at: new Date().toISOString() });
  if (error) return { error: /app_settings/.test(error.message) ? "Run crm-import/20-orders.sql in Supabase first." : error.message };
  revalidatePath("/team");
  return { ok: true };
}

export type ItSendResult =
  | { ok: true; sent: "mailbox"; to: string; from: string }
  | { ok: true; sent: "app"; to: string; mailto: string }
  | { ok: false; error: string };

/**
 * Sends the question to IT from the person's own Gmail/Outlook (free, lands in their Sent folder,
 * IT's reply comes back to them), with the screenshot attached. Without a connected mailbox, or if
 * IT's address isn't set yet, it hands everything to their email app instead (mailto).
 */
export async function sendItRequest(r: ItRequest, screenshot?: { name: string; base64: string } | null): Promise<ItSendResult> {
  const me = await requireProfile();
  const question = (r.question ?? "").trim();
  if (!question) return { ok: false, error: r.lang === "it" ? "Escribe tu pregunta." : "Write your question first." };
  if (question.length > IT_QUESTION_MAX) return { ok: false, error: r.lang === "it" ? "Pregunta muy larga." : "That question is too long." };
  const supabase = await createClient();
  const to = await itHelpEmail().catch(() => "");
  const mail = itEmail({ ...r, question }, { name: me.full_name ?? "", email: me.email ?? "", role: me.role });
  const shot = screenshot?.base64 ? Buffer.from(screenshot.base64, "base64") : null;
  if (shot && shot.byteLength > 5_000_000) return { ok: false, error: r.lang === "it" ? "Captura de pantalla muy grande." : "That screenshot is too big." };

  if (to) {
    const a = await getAccessToken(supabase).catch(() => null);
    const mailbox = a && isConnection(a) && a.canSend ? a : null;
    if (mailbox) {
      const from = mailbox.email || me.email || "";
      const signed = withSignature(mail, await getSignature(supabase, me.id));
      const res = await sendViaMailbox({ provider: mailbox.provider, email: from, token: mailbox.token }, {
        to, subject: mail.subject, html: signed.html, text: signed.text, fromName: me.full_name ?? "", replyTo: from || undefined,
        attachments: shot ? [{ filename: (screenshot!.name || "screenshot.jpg").replace(/[^\w.\- ]/g, "_").slice(0, 80), mime: "image/jpeg", data: new Uint8Array(shot) }] : undefined,
      });
      if (res.ok) return { ok: true, sent: "mailbox", to, from };
      if (res.authFailed) await markConnection(supabase, me.id, false, res.error).catch(() => {});
      // Fall through to the email app, so the question is never lost.
    }
  }
  return { ok: true, sent: "app", to, mailto: itMailto(to, mail, !!shot) };
}
