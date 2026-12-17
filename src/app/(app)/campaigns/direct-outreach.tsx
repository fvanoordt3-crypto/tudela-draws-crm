"use client";
// Outreach by WhatsApp, Instagram and Facebook: pick who, write one message with {nombre},
// then open each chat with the message ready. WhatsApp opens with the text filled in; Instagram and
// Facebook can't take a ready text from a link, so the message is copied first and pasted there.
// Each tap is logged on the contact like a call or an email.
import { useMemo, useState } from "react";
import clsx from "clsx";
import { Copy, ExternalLink, MessageCircle } from "lucide-react";
import { TapLogged } from "@/components/email-logged";
import { Textarea } from "@/components/ui";
import { whatsappFor } from "@/lib/email-templates";
import { CONTACT_STATUSES } from "@/lib/picklists";

export interface OutreachContact {
  id: string;
  name: string;
  mobile: string | null;
  instagram: string | null;
  facebook: string | null;
  status: string | null;
  audience: string | null;
}

type Lang = "en" | "it";
type Channel = "whatsapp" | "instagram" | "facebook";

const first = (n: string) => n.trim().split(/\s+/)[0] ?? "";
const fill = (text: string, c: OutreachContact) => text.replace(/\{nombre\}|\{name\}/gi, first(c.name));
const igUrl = (h: string) => (/^https?:/i.test(h) ? h : `https://www.instagram.com/${h.replace(/^@/, "").trim()}/`);
const fbUrl = (h: string) => (/^https?:/i.test(h) ? h : `https://www.facebook.com/${h.replace(/^@/, "").trim()}`);

export function DirectOutreach({ contacts, lang, canWrite }: { contacts: OutreachContact[]; lang: Lang; canWrite: boolean }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [channel, setChannel] = useState<Channel>("whatsapp");
  const [status, setStatus] = useState("");
  const [audience, setAudience] = useState<"" | "consumer" | "business">("");
  const [text, setText] = useState(L("Hi {nombre}! New Tudela Draws designs for summer are out: towels, caps and polos. Want me to send you the catalog?", "¡Hola {nombre}! Ya salieron los nuevos diseños de verano de Tudela Draws: toallas, gorras y polos. ¿Te paso el catálogo?"));
  const [copied, setCopied] = useState("");

  const list = useMemo(() => contacts.filter((c) => {
    if (status && c.status !== status) return false;
    if (audience && (c.audience ?? "consumer") !== audience) return false;
    return channel === "whatsapp" ? !!c.mobile : channel === "instagram" ? !!c.instagram : !!c.facebook;
  }), [contacts, status, audience, channel]);

  const copy = async (c: OutreachContact) => {
    try { await navigator.clipboard.writeText(fill(text, c)); setCopied(c.id); } catch { /* the link still opens */ }
  };
  const chip = (on: boolean) => clsx("rounded-full border px-3 py-1 text-xs", on ? "border-brand-600 bg-brand-600 text-white" : "border-line bg-white text-stone-700");
  const counts = {
    whatsapp: contacts.filter((c) => c.mobile).length,
    instagram: contacts.filter((c) => c.instagram).length,
    facebook: contacts.filter((c) => c.facebook).length,
  };

  return (
    <section className="rounded-2xl border border-line bg-white p-4">
      <h2 className="flex items-center gap-2 text-base font-semibold"><MessageCircle size={17} className="text-brand-700" /> {L("Direct messages", "Mensajes directos")}</h2>
      <p className="mb-3 text-sm text-muted">{L("Write once, then open each chat with the message ready. Each one is logged on the contact.", "Escribe una vez y abre cada chat con el mensaje listo. Cada envío queda registrado en el contacto.")}</p>
      <div className="mb-3 flex flex-wrap gap-1.5" role="group" aria-label={L("Channel", "Canal")}>
        {(["whatsapp", "instagram", "facebook"] as const).map((k) => (
          <button key={k} type="button" onClick={() => setChannel(k)} className={chip(channel === k)}>
            {k === "whatsapp" ? "WhatsApp" : k === "instagram" ? "Instagram" : "Facebook"} ({counts[k]})
          </button>
        ))}
      </div>
      <div className="mb-3 flex flex-wrap gap-1.5 text-xs">
        <button type="button" onClick={() => setAudience("")} className={chip(audience === "")}>{L("Everyone", "Todos")}</button>
        <button type="button" onClick={() => setAudience("consumer")} className={chip(audience === "consumer")}>{L("Consumers", "Consumidores")}</button>
        <button type="button" onClick={() => setAudience("business")} className={chip(audience === "business")}>{L("Businesses", "Negocios")}</button>
        <span className="mx-1 self-center text-muted">·</span>
        <button type="button" onClick={() => setStatus("")} className={chip(status === "")}>{L("Any status", "Cualquier estado")}</button>
        {CONTACT_STATUSES.filter((s) => !s.archived).map((s) => (
          <button key={s.value} type="button" onClick={() => setStatus(s.value)} className={chip(status === s.value)}>{s[lang]}</button>
        ))}
      </div>
      <label className="mb-1 block text-xs font-medium text-stone-700">{L("Message ({nombre} becomes each person's first name)", "Mensaje ({nombre} se cambia por el nombre de cada persona)")}</label>
      <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} className="mb-3" />
      {channel !== "whatsapp" && <p className="mb-2 text-xs text-muted">{L("Instagram and Facebook don't accept a ready message from a link: tapping copies it, then paste it in the chat.", "Instagram y Facebook no aceptan un mensaje listo desde un enlace: al tocar se copia, luego pégalo en el chat.")}</p>}
      {list.length === 0 ? (
        <p className="rounded-xl bg-stone-50 px-3 py-4 text-center text-sm text-muted">
          {channel === "whatsapp" ? L("No one here has a mobile number yet.", "Nadie aquí tiene celular todavía.") : L(`No one here has a ${channel === "instagram" ? "n Instagram" : " Facebook"} yet. Add it on the contact (Instagram / Facebook field).`, `Nadie aquí tiene ${channel === "instagram" ? "Instagram" : "Facebook"} todavía. Agrégalo en el contacto.`)}
        </p>
      ) : (
        <ul className="max-h-[28rem] divide-y divide-line overflow-y-auto rounded-xl border border-line">
          {list.slice(0, 300).map((c) => {
            const href = channel === "whatsapp" ? whatsappFor(c.mobile!, fill(text, c)) : channel === "instagram" ? igUrl(c.instagram!) : fbUrl(c.facebook!);
            return (
              <li key={c.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                <a href={`/contacts/${c.id}`} className="min-w-0 flex-1 truncate font-medium hover:text-brand-700">{c.name}</a>
                <span className="hidden truncate text-xs text-muted sm:block">{channel === "whatsapp" ? c.mobile : channel === "instagram" ? c.instagram : c.facebook}</span>
                <span onClick={() => { if (channel !== "whatsapp") void copy(c); }}>
                  <TapLogged contactId={c.id} kind={channel === "whatsapp" ? "whatsapp" : "text"} href={href} enabled={canWrite} external className="inline-flex items-center gap-1 rounded-lg bg-brand-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-brand-700">
                    {channel === "whatsapp" ? <MessageCircle size={13} /> : copied === c.id ? <Copy size={13} /> : <ExternalLink size={13} />}
                    {channel === "whatsapp" ? L("Open WhatsApp", "Abrir WhatsApp") : copied === c.id ? L("Copied: paste it", "Copiado: pégalo") : L("Copy and open", "Copiar y abrir")}
                  </TapLogged>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {list.length > 300 && <p className="mt-2 text-xs text-muted">{L(`Showing the first 300 of ${list.length}. Narrow it with the filters.`, `Se muestran 300 de ${list.length}. Usa los filtros para acotar.`)}</p>}
    </section>
  );
}
