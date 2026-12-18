"use client";
// Outreach by WhatsApp, Instagram and Facebook: pick who, write one message with {nombre},
// then open each chat with the message ready. WhatsApp opens with the text filled in; Instagram and
// Facebook can't take a ready text from a link, so the message is copied first and pasted there.
// Each tap is logged on the contact like a call or an email.
import { useMemo, useState } from "react";
import clsx from "clsx";
import { Copy, Download, ExternalLink, MessageCircle, Play } from "lucide-react";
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
  city?: string | null;
  /** last purchase date (YYYY-MM-DD), null = never bought */
  lastBuy?: string | null;
}

type Lang = "en" | "it";
type Channel = "whatsapp" | "instagram" | "facebook";

const first = (n: string) => n.trim().split(/\s+/)[0] ?? "";
const fill = (text: string, c: OutreachContact) => text.replace(/\{nombre\}|\{name\}/gi, first(c.name));
const igUrl = (h: string) => (/^https?:/i.test(h) ? h : `https://www.instagram.com/${h.replace(/^@/, "").trim()}/`);
const fbUrl = (h: string) => (/^https?:/i.test(h) ? h : `https://www.facebook.com/${h.replace(/^@/, "").trim()}`);

type Bought = "" | "recent" | "lapsed" | "never";
const DAY = 86_400_000;

export function DirectOutreach({ contacts, lang, canWrite, catalogUrl = null }: { contacts: OutreachContact[]; lang: Lang; canWrite: boolean; catalogUrl?: string | null }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [channel, setChannel] = useState<Channel>("whatsapp");
  const [status, setStatus] = useState("");
  const [audience, setAudience] = useState<"" | "consumer" | "business">("");
  const [text, setText] = useState(L("Hi {nombre}! New Tudela Draws designs for summer are out: towels, caps and polos. Want me to send you the catalog?", "¡Hola {nombre}! Ya salieron los nuevos diseños de verano de Tudela Draws: toallas, gorras y polos. ¿Te paso el catálogo?"));
  const [copied, setCopied] = useState("");
  const [bought, setBought] = useState<Bought>("");
  const [city, setCity] = useState("");
  // Quick send: one person after the other, each chat opens with the message ready.
  const [queue, setQueue] = useState<number | null>(null);
  const [done, setDone] = useState<Set<string>>(new Set());
  const cities = useMemo(() => [...new Set(contacts.map((c) => c.city).filter(Boolean) as string[])].sort((a, b) => a.localeCompare(b)), [contacts]);

  const list = useMemo(() => contacts.filter((c) => {
    if (status && c.status !== status) return false;
    if (audience && (c.audience ?? "consumer") !== audience) return false;
    if (city && c.city !== city) return false;
    if (bought) {
      const days = c.lastBuy ? (Date.now() - new Date(c.lastBuy).getTime()) / DAY : null;
      if (bought === "never" ? days != null : days == null || (bought === "recent" ? days > 90 : days <= 90)) return false;
    }
    return channel === "whatsapp" ? !!c.mobile : channel === "instagram" ? !!c.instagram : !!c.facebook;
  }), [contacts, status, audience, channel, city, bought]);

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
      <div className="mb-3 flex flex-wrap items-center gap-1.5 text-xs">
        {([["", L("Any purchase", "Todas las compras")], ["recent", L("Bought in last 90 days", "Compró en los últimos 90 días")], ["lapsed", L("No purchase in 90+ days", "Sin comprar hace 90+ días")], ["never", L("Never bought", "Nunca compró")]] as const).map(([v, label]) => (
          <button key={v || "all"} type="button" onClick={() => setBought(v)} className={chip(bought === v)}>{label}</button>
        ))}
        <select value={city} onChange={(e) => setCity(e.target.value)} className="rounded-full border border-line bg-white px-3 py-1" aria-label={L("District", "Distrito")}>
          <option value="">{L("All districts", "Todos los distritos")}</option>
          {cities.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>
      <label className="mb-1 block text-xs font-medium text-stone-700">{L("Message ({nombre} becomes each person's first name)", "Mensaje ({nombre} se cambia por el nombre de cada persona)")}</label>
      <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} className="mb-2" />
      <div className="mb-3 flex flex-wrap gap-2 text-xs">
        {catalogUrl && <button type="button" onClick={() => setText((t) => `${t.trim()}\n\nCatálogo: ${catalogUrl}`)} className="rounded-lg border border-line px-2.5 py-1 hover:bg-stone-50">+ {L("Add catalog link", "Agregar enlace del catálogo")}</button>}
        {channel === "whatsapp" && list.length > 0 && (
          <>
            <button type="button" disabled={!canWrite} onClick={() => setQueue(0)} className="inline-flex items-center gap-1 rounded-lg bg-brand-600 px-2.5 py-1 font-medium text-white hover:bg-brand-700 disabled:opacity-50"><Play size={12} /> {L(`Send to all ${list.length}, one by one`, `Enviar a los ${list.length}, uno tras otro`)}</button>
            <button type="button" onClick={() => {
              const csv = "Nombre,Celular\n" + list.map((c) => `"${c.name.replace(/"/g, "'")}",${(c.mobile ?? "").replace(/[^\d+]/g, "")}`).join("\n");
              const a = document.createElement("a");
              a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
              a.download = "lista-whatsapp.csv";
              a.click();
            }} className="inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1 hover:bg-stone-50"><Download size={12} /> {L("Download numbers (broadcast list)", "Descargar números (lista de difusión)")}</button>
          </>
        )}
      </div>
      {queue != null && channel === "whatsapp" && list[queue] && (() => {
        const c = list[queue];
        return (
          <div className="mb-3 rounded-xl border border-brand-600 bg-brand-50 p-3 text-sm">
            <p className="mb-2 font-medium">{L(`Quick send: ${queue + 1} of ${list.length}`, `Envío rápido: ${queue + 1} de ${list.length}`)} · {c.name}</p>
            <p className="mb-2 whitespace-pre-line rounded-lg bg-white p-2 text-xs text-stone-700">{fill(text, c)}</p>
            <div className="flex flex-wrap gap-2">
              <span onClick={() => { setDone((d) => new Set(d).add(c.id)); setQueue(queue + 1 < list.length ? queue + 1 : null); }}>
                <TapLogged contactId={c.id} kind="whatsapp" href={whatsappFor(c.mobile!, fill(text, c))} enabled={canWrite} external className="inline-flex items-center gap-1 rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-700">
                  <MessageCircle size={13} /> {L("Open WhatsApp and go to next", "Abrir WhatsApp y pasar al siguiente")}
                </TapLogged>
              </span>
              <button type="button" onClick={() => setQueue(queue + 1 < list.length ? queue + 1 : null)} className="rounded-lg border border-line bg-white px-3 py-1.5 text-xs">{L("Skip", "Saltar")}</button>
              <button type="button" onClick={() => setQueue(null)} className="rounded-lg px-3 py-1.5 text-xs text-muted">{L("Stop", "Detener")}</button>
            </div>
          </div>
        );
      })()}
      {channel === "whatsapp" && <p className="mb-2 text-xs text-muted">{L("WhatsApp doesn't allow sending to many people at once from a normal number. Use quick send here, or download the numbers for a WhatsApp Business broadcast list (up to 256 people who have your number saved). Fully automatic sending needs the WhatsApp Business API.", "WhatsApp no permite enviar a muchas personas de golpe desde un número normal. Usa el envío rápido de aquí, o descarga los números para una lista de difusión de WhatsApp Business (hasta 256 personas que tengan tu número guardado). El envío 100% automático necesita la API de WhatsApp Business.")}</p>}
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
                <a href={`/contacts/${c.id}`} className={clsx("min-w-0 flex-1 truncate font-medium hover:text-brand-700", done.has(c.id) && "text-muted line-through")}>{c.name}</a>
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
