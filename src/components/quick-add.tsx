"use client";

import { AddressSearch, fillFormFields } from "@/components/address-search";
import { stateFromZip, guessChannel } from "@/lib/smart-clean";
import Link from "@/components/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import clsx from "clsx";
import { AlertTriangle, Check, ExternalLink, Plus, QrCode, Search, Sparkles, X } from "lucide-react";
import { lookupAvailable, suggestPerson } from "@/app/actions/enrich";
import { googleSearchUrl, linkedinSearchUrl, type Hint, type HintField } from "@/lib/person-hints";
import { attachCardPhotos, findSimilar, matchCompany, quickAddContact, type SimilarContact } from "@/app/actions/contacts";
import { parseQr } from "@/lib/qr-payload";
import { readCardLink } from "@/app/actions/qr-card";
import { recentShows } from "@/app/actions/shows";
import { ShowPicker } from "@/components/show-picker";
import { localDay, showToday, type PickShow } from "@/lib/show-pick";
import { uploadPhotos } from "@/lib/photo";
import { Button, Input, Label, Select } from "@/components/ui";
import { useT } from "@/components/i18n-provider";
import { CloseX, Modal } from "@/components/modal";
import { CardPhotos, CardScan } from "@/components/card-scan";
import { checkEmailDomain } from "@/app/actions/email-check";
import { CompanyPicker } from "@/components/company-picker";
import { Dictate } from "@/components/dictate";
import { CompanySnapshot } from "@/components/company-snapshot";
import type { CompanyHit } from "@/app/actions/contacts";
import { isFreeMail, parseCard, type CardField, type CardFields } from "@/lib/card-parse";
import { CHANNELS, CONTACT_STATUSES, type PickOption } from "@/lib/picklists";
import { STATES } from "@/lib/provinces";
import { tidyWebsite } from "@/lib/normalize";
import { COUNTRY_CODES, countryName } from "@/lib/countries";
import { AddressOfferPrompt } from "@/components/address-offer";

export function Chips({ name, options, value, onChange }: { name: string; options: PickOption[]; value: string; onChange: (v: string) => void }) {
  const { lang } = useT();
  return (
    <div className="flex flex-wrap gap-1.5">
      <input type="hidden" name={name} value={value} />
      {options.filter((o) => !o.archived).map((o) => (
        <button
          type="button"
          key={o.value}
          onClick={() => onChange(value === o.value ? "" : o.value)}
          className={clsx("rounded-full border px-2.5 py-1.5 text-xs transition", value === o.value ? "border-brand-600 bg-brand-600 text-white" : "border-line bg-white text-stone-700 hover:border-stone-300")}
        >
          {o[lang]}
        </button>
      ))}
    </div>
  );
}

/** Follow-up shortcuts: the date a rep would otherwise type by hand. */
export const FOLLOW_UPS = [
  { days: 7, en: "In 1 week", it: "En 1 semana" },
  { days: 14, en: "In 2 weeks", it: "En 2 semanas" },
  { days: 30, en: "In 1 month", it: "En 1 mes" },
  { days: 90, en: "In 3 months", it: "En 3 meses" },
  { days: 182, en: "In 6 months", it: "En 6 meses" },
  { days: 365, en: "In 1 year", it: "En 1 año" },
];

export function dateIn(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

const FIELD_NAMES: Record<string, { en: string; it: string }> = {
  first_name: { en: "First name", it: "Nombre" }, last_name: { en: "Last name", it: "Apellido" }, company: { en: "Company", it: "Empresa" },
  job_title: { en: "Job title", it: "Cargo" }, email: { en: "Email", it: "Correo" }, phone: { en: "Phone", it: "Teléfono" },
  phone2: { en: "Office phone", it: "Teléfono de oficina" }, city: { en: "City", it: "Ciudad" }, province: { en: "State", it: "Estado" }, website: { en: "Website", it: "Sitio web" },
  country: { en: "Country", it: "País" }, linkedin_url: { en: "LinkedIn", it: "LinkedIn" },
};

/** "anna@salumeriarossi.com" -> "www.salumeriarossi.com" (not for Gmail, Yahoo and the like). */
function websiteFromEmail(email: string): string {
  const d = (email.split("@")[1] ?? "").trim().toLowerCase();
  return d.includes(".") && !isFreeMail(d) ? tidyWebsite(d) : "";
}

const draftKeyFor = (showId?: string) => `quick-add-draft:${showId ?? "new"}`;

export interface ShowRef {
  id: string;
  name: string;
  state?: string | null;
}

/**
 * The contact form used by "+ New" and by trade show capture. With a show, it
 * stays open after saving so the next business card can be typed at once.
 */
export function QuickAddForm({ show, onDone, onCancel, autoFocus = true, company, readFrom }: { show?: ShowRef; onDone?: (id: string, name: string) => void; onCancel?: () => void; autoFocus?: boolean; company?: CompanyHit | null; /** A photo (show-book page) whose printed text can fill the form. */ readFrom?: string }) {
  const { t, lang } = useT();
  const [first, setFirst] = useState("");
  const [last, setLast] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [phone2, setPhone2] = useState("");
  const [phoneKind, setPhoneKind] = useState("");
  const [website, setWebsite] = useState("");
  // Contacts are in the US unless the card (or the rep) says otherwise; outside the US there is no State.
  const [country, setCountry] = useState("PE");
  // From a scanned card: fields to double-check, and the text that was read.
  const [cardFlags, setCardFlags] = useState<Partial<Record<string, string>>>({});
  const [cardRaw, setCardRaw] = useState("");
  // Never guess: what the scanner read but wasn't sure of stays out of the box, offered here to check.
  const [suggest, setSuggest] = useState<Record<string, string>>({});
  // The card photos (front, back), kept on the contact after saving.
  const [photos, setPhotos] = useState<Blob[]>([]);
  // A show badge QR code that held only a link or a badge number: kept on the lead.
  const [badge, setBadge] = useState<{ url: string; code: string } | null>(null);
  const [qrMsg, setQrMsg] = useState("");
  // A digital business card (HiHello, Popl...) that could not be read by itself: the rep can pick its "Save contact" file.
  const [cardLink, setCardLink] = useState<{ url: string; service: string; state: "reading" | "failed" } | null>(null);
  const vcfPick = useRef<HTMLInputElement>(null);
  const [saveMsg, setSaveMsg] = useState("");
  const flagged = (k: string) => (cardFlags[k] ? "border-amber-400 bg-amber-50 ring-1 ring-amber-300" : "");
  const unflag = (k: string) => setCardFlags((f) => { if (!f[k]) return f; const n = { ...f }; delete n[k]; return n; });
  const [channel, setChannel] = useState("");
  const [status, setStatus] = useState(show ? "lead" : "prospect");
  const [followUp, setFollowUp] = useState(show ? 7 : 0);
  // Optional "Met at a show?" on + New, so a person met at a show counts for it without opening the show page.
  const [metAt, setMetAt] = useState("");
  // A show on today (rep's own date) is picked for them and comes first; one tap on "No" clears it (joe, 12 Dec).
  const [shows, setShows] = useState<PickShow[] | null>(null);
  const todayShowId = () => (shows ? showToday(shows, localDay())?.id ?? "" : "");
  useEffect(() => {
    if (show) return;
    recentShows().then((list) => {
      setShows(list);
      const on = showToday(list, localDay());
      if (on) { setMetAt((cur) => cur || on.id); setStatus((st) => (st === "prospect" ? "lead" : st)); }
    }).catch(() => setShows([]));
  }, [show]);
  const [similar, setSimilar] = useState<SimilarContact[]>([]);
  const [error, setError] = useState("");
  const [formKey, setFormKey] = useState(0);
  const [pending, start] = useTransition();
  const firstRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const [restored, setRestored] = useState(false);
  const draftKey = draftKeyFor(show?.id);

  // Keep what has been typed in this tab, so a reload (new version, lost
  // connection) never throws away a business card halfway through.
  const ready = useRef(false);
  const saveDraft = () => {
    if (!formRef.current || !ready.current) return;
    const data: Record<string, string> = {};
    new FormData(formRef.current).forEach((v, k) => { if (typeof v === "string" && v && !k.startsWith("$")) data[k] = v; });
    data.follow_up = String(followUp);
    try {
      if (data.first_name || data.last_name || data.company || data.email || data.phone) sessionStorage.setItem(draftKey, JSON.stringify(data));
      else sessionStorage.removeItem(draftKey);
    } catch {}
  };
  useEffect(saveDraft); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let d: Record<string, string> | null = null;
    try { d = JSON.parse(sessionStorage.getItem(draftKey) ?? "null"); } catch {}
    if (!d) { ready.current = true; return; }
    setFirst(d.first_name ?? ""); setLast(d.last_name ?? ""); setEmail(d.email ?? ""); setPhone(d.phone ?? "");
    setPhone2(d.phone2 ?? ""); setPhoneKind(d.phone_kind ?? ""); setWebsite(d.website ?? ""); setCountry(d.country || "PE");
    if (d.card_raw) setCardRaw(d.card_raw);
    try { if (d.card_flags) setCardFlags(JSON.parse(d.card_flags)); } catch {}
    setChannel(d.channel ?? ""); if (d.status) setStatus(d.status); if (d.follow_up) setFollowUp(Number(d.follow_up));
    setTimeout(() => {
      const f = formRef.current;
      if (!f) return;
      for (const k of ["company", "job_title", "city", "province", "note", "next_step"]) {
        const el = f.elements.namedItem(k) as HTMLInputElement | null;
        if (el && d![k]) el.value = d![k];
      }
      const dm = f.elements.namedItem("buying_role") as HTMLInputElement | null;
      if (dm) dm.checked = d!.buying_role === "decision_maker";
      ready.current = true;
    }, 0);
    // A guest from a calendar invite comes pre-filled on purpose: no "we kept your typing" note.
    if (!d.prefill) setRestored(true);
  }, [draftKey]);

  useEffect(() => {
    if (autoFocus) setTimeout(() => firstRef.current?.focus(), 30);
  }, [autoFocus, formKey]);

  // Live duplicate check while typing
  useEffect(() => {
    if ((first + last).trim().length < 3 && !email.includes("@") && phone.replace(/\D/g, "").length < 8) {
      setSimilar([]);
      return;
    }
    const id = setTimeout(() => findSimilar(first, last, email, phone).then(setSimilar), 250);
    return () => clearTimeout(id);
  }, [first, last, email, phone]);

  const reset = () => {
    try { sessionStorage.removeItem(draftKey); } catch {}
    setRestored(false);
    setFirst(""); setLast(""); setEmail(""); setPhone(""); setPhone2(""); setPhoneKind(""); setWebsite(""); setCountry("PE"); setCardFlags({}); setCardRaw(""); setCardAddr(""); setSuggest({}); setPhotos([]); setBadge(null); setQrMsg(""); setLinkedin(""); setCardLink(null); setChannel(""); setStatus(show || todayShowId() ? "lead" : "prospect");
    setFollowUp(show ? 7 : 0); setMetAt(todayShowId()); setSimilar([]); setCompanyPreset(null); setError(""); setFormKey((k) => k + 1);
    setHints([]); setUsed({}); setLinkedin(""); setCompanyText(""); setLookupMsg(""); apolloTried.current.clear();
  };

  const submit = (form: FormData) => {
    setError("");
    const name = `${first} ${last}`.trim();
    start(async () => {
      let res: Awaited<ReturnType<typeof quickAddContact>>;
      try {
        res = await quickAddContact(form);
      } catch {
        // Usually a new version was published while this page was open. What was
        // typed is kept in this tab, so reload and it comes straight back.
        saveDraft();
        setError(lang === "it" ? "Actualizando, un momento…" : "Updating to the latest version, one moment…");
        setTimeout(() => window.location.reload(), 600);
        return;
      }
      if (res.error) {
        setError(res.error === "duplicate_email" ? `${t.duplicateWarning} ${email}` : res.error);
        return;
      }
      const shots = photos;
      reset();
      onDone?.(res.id!, name);
      // The card photo goes up after the form is free again, so the next card can be typed at once.
      if (shots.length) {
        void uploadPhotos(`cards/${res.id}`, shots).then(async (up) => {
          if (up.paths.length) await attachCardPhotos(res.id!, up.paths).catch(() => null);
          else setSaveMsg(L(`Saved ${name}. The card photo could not be kept (${up.error ?? "storage not set up yet"}).`, `${name} guardado. La foto de la tarjeta no se guardó (${up.error ?? "almacenamiento aún no activo"}).`));
        });
      }
    });
  };

  // Fill the form from a scanned business card. Leftover lines go in the note.
  // Never guess: a field the scanner was not sure of is left empty and shown in the amber box
  // with what was read, so the rep checks it against the card (or saves, and it is flagged).
  const fromCard = (c: CardFields, raw: string, shots: Blob[] = []) => {
    setQuick(false); // a card fills many boxes: show them all so the rep can check
    const unsure = new Set<CardField>(c.flags);
    const ok = (k: CardField) => (unsure.has(k) ? "" : c[k]);
    // The mobile is the number reps call; the office line goes in the second box.
    const mainKey: CardField = c.mobile ? "mobile" : "phone";
    const box: Record<CardField, string> = { first_name: "first_name", last_name: "last_name", company: "company", job_title: "job_title", email: "email", phone: c.mobile ? "phone2" : "phone", mobile: "phone", city: "city", province: "province", website: "website" };
    const flags: Record<string, string> = {};
    const sugg: Record<string, string> = {};
    for (const k of c.flags) {
      const read = String(c[k] ?? "");
      flags[box[k]] ??= `${c.reasons[k] ?? L("not read clearly", "no se leyó bien")}${read ? ` (${L("read", "leído")}: ${read})` : ""}`;
      // The reader's corrected guess when it has one ("…@bellafoods.com" for a doubtful ".co"), else what it read.
      const better = c.suggest?.[k] ?? "";
      if (better && better !== read) flags[box[k]] = `${flags[box[k]]}, ${L("probably", "probablemente")}: ${better}`;
      if (better || read) sugg[box[k]] ??= better || read;
    }
    setFirst(ok("first_name")); setLast(ok("last_name")); setEmail(ok("email"));
    setPhone(ok(mainKey));
    setPhoneKind(c.mobile ? "mobile" : "");
    setPhone2(c.mobile && c.phone ? ok("phone") : "");
    setCardFlags(flags);
    setSuggest(sugg);
    setCardRaw(raw);
    setPhotos(shots);
    // Does the email's domain exist and take mail? A misread letter ("valleverde.lt") makes one
    // that doesn't: then the email is held back and flagged, never saved wrong.
    const em = ok("email");
    if (em && !isFreeMail(em.split("@")[1] ?? "")) {
      void checkEmailDomain(em).then((r) => {
        if (r !== "none") return;
        setEmail((cur) => (cur === em ? "" : cur));
        setCardFlags((f) => ({ ...f, email: L(`this email's domain doesn't exist or takes no mail: a letter may be misread (read: ${em})`, `el dominio de este correo no existe o no recibe correos: quizás una letra se leyó mal (leído: ${em})`) }));
        setSuggest((x) => ({ ...x, email: em }));
      }).catch(() => {});
    }
    setWebsite(ok("website") || (unsure.has("email") ? "" : websiteFromEmail(ok("email"))));
    const f = formRef.current;
    if (!f) return;
    const set = (k: string, v: string) => { const el = f.elements.namedItem(k) as HTMLInputElement | null; if (el) el.value = v; };
    set("job_title", ok("job_title"));
    // The company: select it when it is already in the CRM (same web domain or name), else fill in the new name.
    const co = ok("company");
    if (co || ok("email") || ok("website")) {
      const seq = Date.now();
      void matchCompany(co, ok("website") || ok("email")).catch(() => null).then((hit) => { if (hit || co) setCompanyPreset({ hit, name: co, seq }); });
    }
    set("city", ok("city"));
    // No state on the card: take it from the zip code (exact). A card from abroad has no US state.
    setCountry(c.country || "PE");
    set("province", c.country ? "" : ok("province") || (c.zip && !unsure.has("city") ? stateFromZip(c.zip) ?? "" : ""));
    // A US street address read cleanly: ask whether to keep it on the account (never when the reader was unsure).
    const st = !c.country && !unsure.has("city") ? (ok("province") || (c.zip ? stateFromZip(c.zip) ?? "" : "")) : "";
    setCardAddr(c.street && ok("city") && st ? `${c.street}, ${ok("city")}, ${[st, c.zip].filter(Boolean).join(" ")}` : "");
    if (!channel) { const g = guessChannel(co, ok("job_title"), ok("website") || ok("email").split("@")[1] || ""); if (g) setChannel(g.value); }
    const extra = [[c.street, c.zip, c.country ? c.city : ""].filter(Boolean).join(" "), c.country ? countryName(c.country, lang === "it" ? "it" : "en") : "", c.fax && `Fax ${c.fax}`, ...c.rest].filter(Boolean).join(" · ");
    const note = f.elements.namedItem("note") as HTMLTextAreaElement | null;
    // An address the reader was unsure of still goes in the note, marked so the rep checks it.
    const head = unsure.has("city") ? L("From card (check the address): ", "De la tarjeta (revisa la dirección): ") : L("From card: ", "De la tarjeta: ");
    if (note && extra && !note.value) note.value = head + extra;
    setTimeout(saveDraft, 0);
  };

  /** A suggestion the rep confirmed against the card: fill the box and clear its flag. */
  const acceptSuggestion = (k: string) => {
    const v = suggest[k];
    if (!v) return;
    if (k === "first_name") setFirst(v); else if (k === "last_name") setLast(v); else if (k === "email") setEmail(v);
    else if (k === "phone") setPhone(v); else if (k === "phone2") setPhone2(v); else if (k === "website") setWebsite(v);
    else if (k === "company") setCompanyPreset({ hit: null, name: v, seq: Date.now() });
    else { const el = formRef.current?.elements.namedItem(k) as HTMLInputElement | null; if (el) el.value = v; }
    setSuggest((s) => { const n = { ...s }; delete n[k]; return n; });
    unflag(k);
    setTimeout(saveDraft, 0);
  };

  // Worked-out values (a name from a LinkedIn link, a home page): offered in amber with "It's right, use it", never filled.
  const offer = (vals: Record<string, string | undefined>, why: string) => {
    const keep = Object.entries(vals).filter(([, v]) => v) as [string, string][];
    if (!keep.length) return;
    setCardFlags((f) => ({ ...f, ...Object.fromEntries(keep.map(([k, v]) => [k, `${why} (${L("read", "leído")}: ${v})`])) }));
    setSuggest((s) => ({ ...s, ...Object.fromEntries(keep) }));
  };

  // A QR code from a badge, a card or a phone screen. A contact card in the code is exact: it fills the form.
  // A link to a digital card (HiHello, Popl...) is read from its "Save contact" file. A LinkedIn link is kept
  // on the contact (LinkedIn can't be read by apps). A show's link or badge number is kept on the lead; never opened.
  const fromQr = async (text: string) => {
    const r = parseQr(text);
    setQrMsg(""); setCardLink(null);
    if (r.kind === "contact" || r.kind === "text") {
      fromCard(r.fields, r.raw);
      setLinkedin(r.linkedin);
      setBadge(r.kind === "text" && r.url && r.url !== r.linkedin ? { url: r.url, code: "" } : null);
      setQrMsg(r.kind === "contact" ? L("Filled from the contact card in the QR code. Check and save.", "Completado desde la tarjeta del código QR. Revisa y guarda.") : L("Filled from the text in the QR code. Anything unclear is in amber.", "Completado desde el texto del código QR. Lo que no está claro está en amarillo."));
    } else if (r.kind === "email" || r.kind === "phone") {
      const c = r.fields;
      if (c.email) { setEmail(c.email); if (!website && !isFreeMail(c.email.split("@")[1] ?? "")) setWebsite(websiteFromEmail(c.email)); }
      if (c.mobile || c.phone) { setPhone(c.mobile || c.phone); setPhoneKind(c.mobile ? "mobile" : ""); }
      setQrMsg(L("Added from the QR code. Type the name (or scan the business card).", "Agregado desde el código QR. Escribe el nombre (o escanea la tarjeta)."));
    } else if (r.kind === "linkedin") {
      setLinkedin(r.linkedin);
      setBadge(null);
      offer({ first_name: r.suggest.first_name, last_name: r.suggest.last_name, company: r.suggest.company }, L("From the LinkedIn link, check the spelling", "Del enlace de LinkedIn, revisa cómo se escribe"));
      setQrMsg(L("LinkedIn codes only hold the profile link: it is saved on the contact (tap to open). LinkedIn doesn't let apps read profiles, so confirm the name, then ask for their card or email.", "Los códigos de LinkedIn solo contienen el enlace al perfil: lo guardamos en el contacto (toca para abrirlo). LinkedIn no permite a las apps leer perfiles: confirma el nombre, luego pide la tarjeta o el correo."));
      // Free online lookup (Apollo.io, not LinkedIn) by the profile link, when it is switched on.
      if (canLookup) void runSuggest(true, r.linkedin);
    } else if (r.kind === "profile") {
      setBadge({ url: r.url, code: "" });
      offer({ first_name: r.suggest.first_name, last_name: r.suggest.last_name }, L(`From the ${r.service} link, check the spelling`, `Del enlace de ${r.service}, revisa cómo se escribe`));
      setQrMsg(L(`Their ${r.service} profile link is saved on the contact (tap to open). ${r.service} doesn't let apps read profiles, so type the name or scan their business card.`, `El enlace al perfil de ${r.service} quedó guardado en el contacto (toca para abrirlo). ${r.service} no permite a las apps leer perfiles: escribe el nombre o escanea la tarjeta.`));
    } else if (r.kind === "card-link" || r.kind === "vcf-link") {
      const service = r.service || L("contact file", "archivo de contacto");
      setBadge({ url: r.url, code: "" });
      setCardLink({ url: r.url, service, state: "reading" });
      setQrMsg(L(`Reading their ${service} card…`, `Leyendo la tarjeta de ${service}…`));
      const res = await readCardLink(r.url).catch(() => ({ error: "network" as const, card: undefined }));
      if (res.card) {
        fromCard(res.card.fields, `${r.url}\n${res.card.via}`);
        setLinkedin(res.card.linkedin);
        setCardLink(null);
        setQrMsg(L(`Filled from their ${service} card. Check and save.`, `Completado desde la tarjeta de ${service}. Revisa y guarda.`));
      } else {
        setCardLink({ url: r.url, service, state: "failed" });
        setQrMsg(L(`This ${service} card couldn't be read by itself. Tap "Open card", then "Save contact" there, and choose the saved file with "Contact file".`, `Esta tarjeta de ${service} no se lee sola. Toca "Abrir tarjeta", luego "Guardar contacto", y elige el archivo guardado con "Archivo de contacto".`));
      }
    } else if (r.kind === "link") {
      setBadge({ url: r.url, code: "" });
      offer({ website: r.suggest.website }, L("From the QR code link, is it their company site?", "Del enlace del código QR, ¿es la web de la empresa?"));
      setQrMsg(L("This code only holds a link (often the show's website). It is saved on the lead so you can open it later. Scan the business card or type the name.", "Este código solo contiene un enlace (a menudo la web de la feria). Lo guardamos en el lead para abrirlo después. Escanea la tarjeta o escribe el nombre."));
    } else {
      setBadge({ url: "", code: r.raw.slice(0, 200) });
      setQrMsg(L("This code is a badge number for the show's own app. It is saved on the lead. Scan the business card or type the name.", "Este código es el número de gafete para la app de la feria. Lo guardamos en el lead. Escanea la tarjeta o escribe el nombre."));
    }
    setTimeout(saveDraft, 0);
  };

  // A "Save contact" file (.vcf) downloaded from a digital card or sent by email.
  const fromVcf = async (file: File) => {
    const text = await file.text().catch(() => "");
    if (vcfPick.current) vcfPick.current.value = "";
    if (/BEGIN:VCARD/i.test(text)) { await fromQr(text.slice(text.search(/BEGIN:VCARD/i))); setCardLink(null); }
    else setQrMsg(L("This file is not a contact card (.vcf).", "Este archivo no es una tarjeta de contacto (.vcf)."));
  };

  // Picking an existing company fills its city, state and category when still empty.
  const [pickedCompany, setPickedCompany] = useState<string | null>(company?.id ?? null);
  // The street address read from a business card, offered as the picked account's address.
  const [cardAddr, setCardAddr] = useState("");
  const [companyPreset, setCompanyPreset] = useState<{ hit: CompanyHit | null; name: string; seq: number } | null>(null);
  const fromCompany = (c: CompanyHit | null) => {
    setPickedCompany(c?.id ?? null);
    if (c) setCompanyText(c.name);
    const f = formRef.current;
    if (!c || !f) return;
    const set = (k: string, v: string | null) => { const el = f.elements.namedItem(k) as HTMLInputElement | null; if (el && v && !el.value) el.value = v; };
    set("city", c.city); set("province", c.province);
    // The company is already in the CRM: use its website, so nobody types it again.
    if (c.website) setWebsite((w) => w || tidyWebsite(c.website));
    if (c.channel && !channel) setChannel(c.channel);
    setTimeout(saveDraft, 0);
  };

  // Opened from a company page: fill its town and category straight away.
  useEffect(() => { if (company) setTimeout(() => fromCompany(company), 0); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Online lookup (Apollo.io): fills the empty boxes from the name + company or the email. Off until the key is set.
  const [canLookup, setCanLookup] = useState(false);
  const [looking, setLooking] = useState(false);
  const [lookupMsg, setLookupMsg] = useState("");
  useEffect(() => { lookupAvailable().then(setCanLookup).catch(() => setCanLookup(false)); }, []);
  // Suggestions while typing: who is this, and what is missing? Shown with their source; the rep taps to use them.
  const [hints, setHints] = useState<Hint[]>([]);
  const [used, setUsed] = useState<Partial<Record<HintField, string>>>({});
  const [linkedin, setLinkedin] = useState("");
  const [companyText, setCompanyText] = useState("");
  const apolloTried = useRef(new Set<string>());
  const runSuggest = async (askApollo: boolean, li?: string) => {
    const f = formRef.current;
    const co = ((f?.elements.namedItem("company") as HTMLInputElement | null)?.value ?? "").trim();
    const key = email.trim().toLowerCase();
    // Apollo costs a credit: on its own only once per work email; the button asks again on purpose.
    const workEmail = /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(email.trim()) && !isFreeMail(email.split("@")[1] ?? "");
    const apollo = canLookup && (askApollo || (workEmail && !apolloTried.current.has(key)));
    if (apollo) apolloTried.current.add(key);
    if (apollo) setLooking(true);
    const r = await suggestPerson({ first, last, email, company: pickedCompany ? "" : co, website, apollo, linkedin: li ?? linkedin }).catch(() => ({ hints: [] as Hint[], apollo: "network" }));
    if (apollo) setLooking(false);
    setHints((old) => {
      // Keep what Apollo found earlier when this round didn't ask Apollo.
      const keep = apollo ? [] : old.filter((h) => h.source === "apollo");
      const fields = new Set(r.hints.map((h) => h.field));
      return [...r.hints, ...keep.filter((h) => !fields.has(h.field))];
    });
    if (askApollo || apollo) {
      const why: Record<string, [string, string]> = {
        found: ["Found on Apollo.io. Tap what is right.", "Encontrado en Apollo.io. Toca lo que es correcto."],
        need_more: ["For the online search, type the full name and the company, or an email.", "Para la búsqueda en línea escribe nombre, apellido y empresa, o un correo."],
        not_found: ["Apollo.io doesn't know this person. Check LinkedIn by hand below.", "Apollo.io no conoce a esta persona. Revisa LinkedIn a mano abajo."],
        limit: ["Online lookup limit reached for now. Try again later.", "Límite de búsquedas en línea alcanzado. Intenta más tarde."],
        key: ["The online lookup key is not valid. Tell your admin.", "La clave de búsqueda en línea no es válida. Avisa al administrador."],
      };
      const w = why[r.apollo] ?? ["The online lookup did not work. The rest still helps.", "La búsqueda en línea no funcionó. Lo demás ayuda igual."];
      setLookupMsg(L(w[0], w[1]));
    }
  };
  const lookup = () => runSuggest(true);
  // Ask again a moment after the rep stops typing the name, email or company.
  useEffect(() => {
    const enough = email.includes("@") || (first.trim() && last.trim()) || companyText.trim().length >= 3 || website.includes(".");
    if (!enough) { setHints([]); return; }
    const id = setTimeout(() => { void runSuggest(false); }, 700);
    return () => clearTimeout(id);
  }, [first, last, email, companyText, pickedCompany, canLookup]); // eslint-disable-line react-hooks/exhaustive-deps

  const currentValue = (k: HintField): string => {
    if (k === "first_name") return first; if (k === "last_name") return last; if (k === "email") return email; if (k === "phone") return phone;
    if (k === "website") return website; if (k === "country") return country; if (k === "linkedin_url") return linkedin;
    if (k === "company") return companyText;
    return ((formRef.current?.elements.namedItem(k) as HTMLInputElement | null)?.value ?? "");
  };
  const same = (a: string, b: string) => a.trim().toLowerCase().replace(/^www\./, "") === b.trim().toLowerCase().replace(/^www\./, "");
  const applyHint = (h: Hint) => {
    const f = formRef.current;
    if (h.field === "first_name") setFirst(h.value); else if (h.field === "last_name") setLast(h.value);
    else if (h.field === "email") setEmail(h.value); else if (h.field === "website") setWebsite(h.value);
    else if (h.field === "phone") { setPhone(h.value); setPhoneKind(""); }
    else if (h.field === "country") setCountry(h.value);
    else if (h.field === "linkedin_url") setLinkedin(h.value);
    else if (h.field === "company") { setCompanyPreset({ hit: h.hit ?? null, name: h.value, seq: Date.now() }); setCompanyText(h.value); }
    else { const el = f?.elements.namedItem(h.field) as HTMLInputElement | null; if (el) el.value = h.value; }
    setUsed((u) => ({ ...u, [h.field]: h.source }));
    setTimeout(saveDraft, 0);
  };
  const shownHints = hints.filter((h) => !same(currentValue(h.field), h.value) && !(h.field === "company" && pickedCompany && !h.hit) && !(h.field === "province" && country !== "PE"));
  const useAll = () => {
    // The country first, so a foreign contact doesn't get a US state.
    const c = shownHints.find((h) => h.field === "country");
    if (c) applyHint(c);
    for (const h of shownHints) if (h !== c && !(c && h.field === "province")) applyHint(h);
  };
  const SOURCE: Record<Hint["source"], [string, string]> = {
    crm: ["already in the CRM", "ya en el CRM"], website: ["company's website", "web de la empresa"],
    email: ["from the email", "del correo"], apollo: ["Apollo.io", "Apollo.io"],
  };
  const hintLabel = (h: Hint) => h.field === "country" ? countryName(h.value, lang === "it" ? "it" : "en") : h.field === "linkedin_url" ? h.value.replace(/^https?:\/\/(www\.)?/, "") : h.value;

  // Quick add (name, how to reach them, company) or all the details. Remembered on this device.
  const [quick, setQuick] = useState(false);
  useEffect(() => { try { setQuick(!show && localStorage.getItem("quick-add-mode") !== "full"); } catch {} }, [show]);
  const setMode = (q: boolean) => { setQuick(q); try { localStorage.setItem("quick-add-mode", q ? "quick" : "full"); } catch {} };
  const hide = quick ? "hidden" : "";

  const exact = similar.find((s) => s.reason === "email");
  const L = (en: string, it: string) => (lang === "it" ? it : en);

  const named = first.trim() !== "" && last.trim() !== "";
  const usedHidden = quick ? (Object.keys(used) as HintField[]).filter((k) => !["first_name", "last_name", "email", "phone", "company"].includes(k)) : [];
  const hintsPanel = (named || email.includes("@") || shownHints.length > 0) && (
    <div className="mt-3 rounded-xl border border-brand-600/20 bg-brand-50/60 p-3 text-sm">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 font-medium text-brand-800"><Sparkles size={14} /> {looking ? L("Looking for this person…", "Buscando a esta persona…") : shownHints.length ? L("We think this is…", "Creemos que es…") : L("Fill the gaps", "Completar los datos")}</p>
        {shownHints.length > 1 && <button type="button" onClick={useAll} className="rounded-full bg-brand-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-brand-700">{L("Use all", "Usar todo")}</button>}
      </div>
      {shownHints.length > 0 && (
        <ul className="space-y-1">
          {shownHints.map((h) => (
            <li key={h.field} className="flex items-center gap-2">
              <span className="w-20 shrink-0 text-xs text-muted">{FIELD_NAMES[h.field]?.[lang] ?? h.field}</span>
              <span className="min-w-0 flex-1 truncate"><b className="font-medium text-ink">{hintLabel(h)}</b> <span className="text-[11px] text-muted">· {L(SOURCE[h.source][0], SOURCE[h.source][1])}</span></span>
              <button type="button" onClick={() => applyHint(h)} className="shrink-0 rounded-full border border-brand-600/40 bg-white px-2.5 py-0.5 text-xs font-medium text-brand-700 hover:bg-brand-100">{L("Use", "Usar")}</button>
            </li>
          ))}
        </ul>
      )}
      {usedHidden.length > 0 && <p className="mt-1.5 flex items-center gap-1 text-xs text-emerald-800"><Check size={13} /> {L("Added", "Agregado")}: {usedHidden.map((k) => (FIELD_NAMES[k]?.[lang] ?? k).toLowerCase()).join(", ")} <button type="button" onClick={() => setMode(false)} className="ml-1 underline">{L("see all", "ver todo")}</button></p>}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {canLookup && <button type="button" onClick={lookup} disabled={looking || (!email.includes("@") && !named)} className="inline-flex items-center gap-1.5 rounded-full border border-brand-600/40 bg-white px-3 py-1 text-xs font-medium text-brand-700 hover:bg-brand-100 disabled:opacity-50"><Sparkles size={13} /> {looking ? L("Looking up…", "Buscando…") : L("Find details online", "Buscar los datos en línea")}</button>}
        {named && <a href={linkedinSearchUrl(first, last, companyText)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-3 py-1 text-xs font-medium text-stone-700 hover:border-stone-300"><Search size={12} /> {L("Check on LinkedIn", "Verificar en LinkedIn")}</a>}
        {named && <a href={googleSearchUrl(first, last, companyText || (email.includes("@") ? email.split("@")[1] : ""))} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-3 py-1 text-xs font-medium text-stone-700 hover:border-stone-300"><Search size={12} /> Google</a>}
      </div>
      <p className="mt-1.5 text-[11px] text-muted">{lookupMsg || (canLookup
        ? L("From our CRM, the email, the company's website and Apollo.io. LinkedIn can't be read by any app (its rules forbid it): open it to check.", "Desde nuestro CRM, el correo, la web de la empresa y Apollo.io. LinkedIn no puede ser leído por ninguna app (sus reglas lo prohíben): ábrelo para verificar.")
        : L("From our CRM, the email and the company's website. Job titles need the online lookup (Apollo.io), which is off. LinkedIn can't be read by any app: open it to check.", "Desde nuestro CRM, el correo y la web de la empresa. El cargo requiere búsqueda en línea (Apollo.io), ahora apagada. LinkedIn no puede ser leído por ninguna app: ábrelo para verificar."))}</p>
    </div>
  );

  return (
    <form key={formKey} ref={formRef} action={submit} onChange={(e) => { const el = e.target as unknown as HTMLInputElement; unflag(el.name); if (el.name === "company") setCompanyText(el.value); saveDraft(); }}>
      {readFrom ? <ReadPage url={readFrom} onResult={(f, raw) => fromCard(f, raw)} /> : <CardScan onResult={fromCard} onQr={fromQr} />}
      {photos.length > 0 && <CardPhotos photos={photos} lang={lang === "it" ? "it" : "en"} />}
      {qrMsg && <p className="-mt-2 mb-3 text-xs text-muted">{qrMsg}</p>}
      {badge && (
        <div className="-mt-1 mb-3 flex items-center gap-2 rounded-lg bg-stone-50 px-3 py-2 text-xs">
          <QrCode size={14} className="shrink-0 text-stone-500" />
          <span className="min-w-0 flex-1 truncate">{badge.url ? <a href={badge.url} target="_blank" rel="noopener noreferrer" className="text-brand-700 underline">{badge.url.replace(/^https?:\/\//, "")}</a> : `${L("Badge", "Gafete")} ${badge.code}`}</span>
          {badge.url && <a href={badge.url} target="_blank" rel="noopener noreferrer" aria-label={L("Open", "Abrir")}><ExternalLink size={14} /></a>}
          <button type="button" onClick={() => setBadge(null)} aria-label={L("Remove", "Quitar")} className="text-muted hover:text-ink"><X size={14} /></button>
        </div>
      )}
      {badge && <input type="hidden" name="badge" value={JSON.stringify(badge)} />}
      {linkedin && (
        <div className="-mt-1 mb-3 flex items-center gap-2 rounded-lg bg-sky-50 px-3 py-2 text-xs">
          <span className="shrink-0 rounded bg-[#0a66c2] px-1 font-bold text-white">in</span>
          <a href={linkedin} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 truncate text-brand-700 underline">{linkedin.replace(/^https?:\/\/(www\.)?/, "")}</a>
          <button type="button" onClick={() => setLinkedin("")} aria-label={L("Remove", "Quitar")} className="text-muted hover:text-ink"><X size={14} /></button>
        </div>
      )}
      {cardLink?.state === "failed" && (
        <div className="-mt-1 mb-3 flex flex-wrap gap-2">
          <a href={cardLink.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 rounded-full border border-brand-600/40 bg-white px-3 py-1 text-xs font-medium text-brand-700"><ExternalLink size={13} /> {L("Open card", "Abrir tarjeta")}</a>
          <button type="button" onClick={() => vcfPick.current?.click()} className="inline-flex items-center gap-1.5 rounded-full border border-brand-600/40 bg-brand-50 px-3 py-1 text-xs font-medium text-brand-700"><Plus size={13} /> {L("Contact file", "Archivo de contacto")}</button>
        </div>
      )}
      <input ref={vcfPick} type="file" accept=".vcf,text/vcard,text/x-vcard" className="hidden" onChange={(e) => e.target.files?.[0] && fromVcf(e.target.files[0])} />
      {saveMsg && <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">{saveMsg}</p>}
      <input type="hidden" name="phone_kind" value={phoneKind} />
      {cardRaw && <input type="hidden" name="card_raw" value={cardRaw} />}
      {Object.keys(cardFlags).length > 0 && <input type="hidden" name="card_flags" value={JSON.stringify(cardFlags)} />}
      {Object.keys(cardFlags).length > 0 && (
        <div className="mb-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
          <p className="mb-1 flex items-center gap-1.5 font-medium"><AlertTriangle size={14} /> {L("Please check the boxes in amber", "Revisa los campos en amarillo")}</p>
          <ul className="list-disc space-y-0.5 pl-4">
            {Object.entries(cardFlags).map(([k, why]) => (
              <li key={k}>
                <b>{FIELD_NAMES[k]?.[lang] ?? k}</b>: {why}
                {suggest[k] && <button type="button" onClick={() => acceptSuggestion(k)} className="ml-1.5 rounded-full border border-amber-400 bg-white px-2 py-0.5 font-medium text-amber-900 hover:bg-amber-100">{L(`Use “${suggest[k]}”`, `Usar “${suggest[k]}”`)}</button>}
              </li>
            ))}
          </ul>
          <p className="mt-1 text-amber-800">{L("These boxes are left empty on purpose: we don't guess. Check the card and type or confirm them, or save now and the contact is marked \"check card\" for later.", "Estos campos quedan vacíos a propósito: no adivinamos. Revisa la tarjeta y escríbelos o confírmalos, o guarda ahora: el contacto queda marcado \"por revisar\".")}</p>
        </div>
      )}
      {restored && <p className="mb-3 rounded-lg bg-stone-50 px-3 py-2 text-xs text-muted">{L("We kept what you were typing. Check it and save.", "Guardamos lo que estabas escribiendo. Revisa y guarda.")}</p>}
      {show ? <input type="hidden" name="trade_show_id" value={show.id} /> : metAt && <input type="hidden" name="trade_show_id" value={metAt} />}
      <input type="hidden" name="next_step_at" value={followUp ? dateIn(followUp) : ""} />
      {linkedin && <input type="hidden" name="linkedin_url" value={linkedin} />}
      {Object.keys(used).length > 0 && <input type="hidden" name="filled_from" value={JSON.stringify(used)} />}
      {!show && (
        <div className="mb-3 inline-flex rounded-full border border-line bg-stone-50 p-0.5 text-xs font-medium" role="tablist">
          {[{ q: true, en: "Quick add", it: "Agregado rápido" }, { q: false, en: "All details", it: "Todos los detalles" }].map((m) => (
            <button key={String(m.q)} type="button" role="tab" aria-selected={quick === m.q} onClick={() => setMode(m.q)} className={clsx("rounded-full px-3 py-1", quick === m.q ? "bg-white text-ink shadow-sm" : "text-muted hover:text-ink")}>{m[lang]}</button>
          ))}
        </div>
      )}
      <div className="grid grid-cols-2 gap-3">
        <label><Label>{t.firstName}</Label><Input ref={firstRef} name="first_name" autoComplete="off" value={first} onChange={(e) => setFirst(e.target.value)} className={flagged("first_name")} /></label>
        <label><Label>{t.lastName}</Label><Input name="last_name" autoComplete="off" value={last} onChange={(e) => setLast(e.target.value)} className={flagged("last_name")} /></label>
        <div className={clsx("col-span-2 rounded-lg", cardFlags.company && "ring-2 ring-amber-300")}><Label hint={L("recommended: keeps all people and activity on one account", "recomendado: mantiene personas y actividades en la misma cuenta")}>{t.company}</Label><CompanyPicker placeholder="Olas Surf Shop" onPick={fromCompany} initial={company} preset={companyPreset} />{pickedCompany && <div className="mt-2"><CompanySnapshot companyId={pickedCompany} /></div>}{pickedCompany && cardAddr && <AddressOfferPrompt text={cardAddr} companyIds={[pickedCompany]} lang={lang === "it" ? "it" : "en"} />}</div>
        <label className={clsx("col-span-2", hide)}><Label hint={t.optional}>{L("Company website", "Sitio web de la empresa")}</Label><Input name="website" type="text" inputMode="url" autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="www.tudeladraws.com" value={website} onChange={(e) => setWebsite(e.target.value)} onBlur={() => setWebsite((w) => tidyWebsite(w) || w)} className={flagged("website")} /></label>
        <label className={clsx("col-span-2", hide)}><Label hint={t.optional}>{L("Job title", "Cargo")}</Label><Input name="job_title" autoComplete="off" placeholder={L("Store owner", "Dueño de la tienda")} className={flagged("job_title")} /></label>
        <label><Label>{t.email}</Label><Input name="email" type="email" inputMode="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} onBlur={() => { if (!website) setWebsite(websiteFromEmail(email)); }} className={flagged("email")} /></label>
        <label><Label>{phoneKind === "mobile" ? L("Mobile", "Celular") : t.phone}</Label><Input name="phone" type="tel" inputMode="tel" autoComplete="off" value={phone} onChange={(e) => setPhone(e.target.value)} className={flagged("phone")} /></label>
        {phone2 !== "" || cardFlags.phone2 ? <label className="col-span-2"><Label>{L("Office phone", "Teléfono de oficina")}</Label><Input name="phone2" type="tel" inputMode="tel" autoComplete="off" value={phone2} onChange={(e) => setPhone2(e.target.value)} className={flagged("phone2")} /></label> : null}
        <label className={hide}><Label>{L("City", "Ciudad")}</Label><AddressSearch mode="city" name="city" inputClassName={flagged("city")} lang={lang === "it" ? "it" : "en"} onPick={(h, el) => { const cc = h.country || "PE"; if (COUNTRY_CODES.includes(cc as never)) setCountry(cc); if (cc === "US") setTimeout(() => fillFormFields(el, { province: h.state }), 0); }} /></label>
        {country === "PE" ? (
          <label className={hide}><Label>{t.province}</Label>
            <Select name="province" defaultValue="" className={flagged("province")}>
              <option value="">–</option>
              {STATES.map((s) => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}
            </Select>
          </label>
        ) : <input type="hidden" name="province" value="" />}
        <label className={clsx(country === "PE" ? "col-span-2" : "", hide)}><Label>{L("Country", "País")}</Label>
          <Select name="country" value={country} onChange={(e) => setCountry(e.target.value)}>
            {COUNTRY_CODES.map((code) => <option key={code} value={code}>{countryName(code, lang === "it" ? "it" : "en")}</option>)}
          </Select>
        </label>
      </div>

      {similar.length > 0 && (
        <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm">
          <p className="mb-1.5 flex items-center gap-1.5 font-medium text-amber-900"><AlertTriangle size={15} /> {t.duplicateWarning}</p>
          <ul className="space-y-1">
            {similar.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-2 text-amber-900">
                <span className="truncate">{s.full_name}{s.company_name ? `, ${s.company_name}` : ""} <span className="text-amber-700">· {t.ownedBy} {s.owner_name}</span></span>
                <Link href={`/contacts/${s.id}`} onClick={onCancel} className="shrink-0 text-xs font-medium underline">{t.openIt}</Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      {hintsPanel}
      <div className="mt-4 space-y-3">
        <div className={hide}><Label>{t.channel}</Label><Chips name="channel" options={CHANNELS} value={channel} onChange={setChannel} /></div>
        <div className={hide}><Label>{t.status}</Label><Chips name="status" options={CONTACT_STATUSES.filter((o) => o.value !== "former_client")} value={status} onChange={(v) => setStatus(v || "prospect")} /></div>
        <label className={clsx("flex items-center gap-2 text-sm", hide)}><input type="checkbox" name="buying_role" value="decision_maker" className="h-4 w-4 accent-brand-600" /> {L("Decision maker", "Decisor")}</label>
        {!show && shows && shows.length > 0 && (
          <div><Label hint={t.optional}>{L("Met at a show?", "¿Lo conociste en una feria?")}</Label>
            <ShowPicker shows={shows} value={metAt} onChange={(id) => { setMetAt(id); if (id && status === "prospect") setStatus("lead"); if (!id && status === "lead") setStatus("prospect"); }} />
          </div>
        )}
        <label className="block"><span className="flex items-center justify-between"><Label hint={t.optional}>{show ? L("What did you talk about?", "¿De qué hablaron?") : L("Note", "Nota")}</Label><Dictate target={noteRef} /></span>
          <textarea ref={noteRef} name="note" rows={2} className="w-full rounded-lg border border-line bg-white px-3 py-2 text-sm placeholder:text-stone-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100" placeholder={L("Wants samples of the Salamino Piccante", "Quiere 2 toallas Golden Panic para regalo")} />
        </label>
        <div className={hide}>
          <Label>{L("Follow up", "Volver a contactar")}</Label>
          <div className="flex flex-wrap gap-1.5">
            {[{ days: 0, en: "No date", it: "Sin fecha" }, ...FOLLOW_UPS].map((f) => (
              <button type="button" key={f.days} onClick={() => setFollowUp(f.days)} className={clsx("rounded-full border px-2.5 py-1.5 text-xs", followUp === f.days ? "border-brand-600 bg-brand-600 text-white" : "border-line bg-white text-stone-700")}>{f[lang]}</button>
            ))}
          </div>
          {followUp > 0 && <Input name="next_step" className="mt-2" placeholder={L("Call to follow up on samples", "Escribir para confirmar el pedido")} defaultValue={show ? L(`Follow up from ${show.name}`, `Seguimiento de ${show.name}`) : ""} />}
        </div>
      </div>
      {error && <p className="mt-3 text-sm text-red-700">{error}</p>}
      <div className={clsx("mt-5 flex justify-end gap-2", onCancel && "sticky -bottom-5 -mx-5 border-t border-line bg-white px-5 py-3")}>
        {onCancel && <Button type="button" variant="secondary" onClick={onCancel}>{t.cancel}</Button>}
        <Button disabled={pending || !!exact || !(first || last)} className={show ? "w-full sm:w-auto" : ""}>
          {pending ? "…" : similar.length && !exact ? t.createAnyway : show ? L("Save and add next", "Guardar y agregar el siguiente") : t.save}
        </Button>
      </div>
    </form>
  );
}

export function QuickAdd() {
  const { t } = useT();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [company, setCompany] = useState<CompanyHit | null>(null);
  // "Add person" on a company page opens this form with the company already picked.
  useEffect(() => {
    const onOpen = (e: Event) => { setCompany((e as CustomEvent<CompanyHit | null>).detail ?? null); setOpen(true); };
    window.addEventListener("quick-add:open", onOpen);
    return () => window.removeEventListener("quick-add:open", onOpen);
  }, []);
  const close = () => {
    setCompany(null);
    try { sessionStorage.removeItem("quick-add-stay"); } catch {}
    try { sessionStorage.removeItem(draftKeyFor()); } catch {}
    setOpen(false);
  };

  // Reopen the form if a half-typed contact was kept across a reload.
  useEffect(() => {
    try { if (sessionStorage.getItem(draftKeyFor())) setOpen(true); } catch {}
    // Home screen shortcut "New contact" opens /?new=1
    if (new URLSearchParams(window.location.search).get("new") === "1") {
      setOpen(true);
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "n" && !e.metaKey && !e.ctrlKey && !(e.target as HTMLElement).closest("input,textarea,select,[contenteditable]")) {
        e.preventDefault();
        setOpen(true);
      }
      if (e.key === "Escape") close();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  return (
    <>
      <Button onClick={() => setOpen(true)} className="shrink-0" title="N">
        <Plus size={16} /> <span className="hidden sm:inline">{t.newContact}</span>
      </Button>
      {open && (
        <Modal onClose={close} hideX onBack={() => { setCompany(null); setOpen(false); }} className="max-w-lg">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-base font-semibold">{t.quickAddTitle}</h2>
            <CloseX onClick={close} />
          </div>
          <QuickAddForm
            company={company}
            onCancel={close}
            onDone={(id, name) => {
              setOpen(false);
              // Added from a meeting guest chip on My Day: stay on the day, the meeting now shows the contact.
              let guest: string | null = null;
              try { guest = sessionStorage.getItem("quick-add-stay"); sessionStorage.removeItem("quick-add-stay"); } catch {}
              if (guest) {
                window.dispatchEvent(new CustomEvent("quick-add:saved", { detail: { id, name, email: guest } }));
                router.refresh();
              } else router.push(`/contacts/${id}`);
            }}
          />
        </Modal>
      )}
    </>
  );
}

/** Running list of cards saved during this show session. */
export function SavedList({ items }: { items: { id: string; name: string }[] }) {
  if (!items.length) return null;
  return (
    <ul className="mt-4 space-y-1 text-sm">
      {items.map((i) => (
        <li key={i.id} className="flex items-center gap-2 text-emerald-800"><Check size={14} /> <Link href={`/contacts/${i.id}`} className="hover:underline">{i.name}</Link></li>
      ))}
    </ul>
  );
}

/** On a show-book page: read the printed text (a stapled business card) into the form. Handwriting is not read reliably on the phone. */
function ReadPage({ url, onResult }: { url: string; onResult: (f: CardFields, raw: string) => void }) {
  const { lang } = useT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [pasted, setPasted] = useState("");
  const read = async () => {
    setBusy(true); setMsg("");
    try {
      const blob = await (await fetch(url)).blob();
      const { readCardPhoto } = await import("@/lib/card-reader");
      const { fields, raw } = await readCardPhoto(blob);
      if (!fields.first_name && !fields.last_name && !fields.email && !fields.phone && !fields.mobile) setMsg(L("Nothing printed could be read on this page. Type it from the photo.", "Nada impreso legible en esta página. Transcribe desde la foto."));
      else { onResult(fields, raw); setMsg(L("Filled from the printed text. Anything unclear is left empty for you.", "Completado desde el texto impreso. Lo que no está claro queda vacío.")); }
    } catch {
      setMsg(L("Couldn't read the page. Type it from the photo.", "No se pudo leer. Transcribe desde la foto."));
    } finally { setBusy(false); }
  };
  return (
    <div className="mb-4">
      <button type="button" disabled={busy} onClick={read} className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-brand-500/40 bg-brand-50 px-3 py-3 text-sm font-medium text-brand-700 hover:bg-brand-100 disabled:opacity-70">
        <Sparkles size={16} /> {busy ? L("Reading the page…", "Leyendo la página…") : L("Read the printed card on this page", "Leer la tarjeta impresa en la página")}
      </button>
      <p className="mt-1 text-xs text-muted">{msg || L("Works for a business card stapled or taped to the page. Handwriting can't be read reliably on the phone: type it from the photo.", "Funciona con una tarjeta engrapada o pegada en la página. La letra a mano no se lee de forma confiable en el celular: transcríbela desde la foto.")}</p>
      <details className="mt-2 text-xs">
        <summary className="cursor-pointer text-brand-700">{L("Paste text copied from the photo", "Pega el texto copiado de la foto")}</summary>
        <p className="mt-1 text-muted">{L("On an iPhone, open the photo, press and hold the writing and tap Copy (Live Text). On Android, use Google Lens > Text > Copy. Then paste here: unclear parts are left empty for you.", "En iPhone abre la foto, mantén presionado el texto y toca Copiar (Texto en vivo). En Android usa Google Lens > Texto > Copiar. Luego pega aquí: las partes no claras quedan vacías.")}</p>
        <textarea rows={4} value={pasted} onChange={(e) => setPasted(e.target.value)} className="mt-1 w-full rounded-lg border border-line px-3 py-2 text-sm" />
        <button type="button" disabled={!pasted.trim()} onClick={() => { const f = parseCard(pasted); onResult(f, pasted); setPasted(""); setMsg(L("Filled from the pasted text. Check and save.", "Completado desde el texto pegado. Revisa y guarda.")); }} className="mt-1 rounded-lg bg-brand-600 px-3 py-1.5 font-semibold text-white disabled:opacity-50">{L("Fill the form", "Llenar el formulario")}</button>
      </details>
    </div>
  );
}
