"use client";

import Link from "@/components/link";
import { MailtoLogged, TapLogged } from "@/components/email-logged";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { ArrowRight, Car, FileText, Mail, MapPin, MessageCircle, MessageSquare, Mic, Pencil, Phone, Send, Sparkles, Square, Trash2, Volume2, VolumeX } from "lucide-react";
import { askAssistant, type AssistantCard, type AssistantCtx, type AssistantPerson, type AssistantReply } from "@/app/actions/assistant";
import { ContactActions } from "@/components/contact-actions";
import { CloseX, Modal } from "@/components/modal";
import { useT } from "@/components/i18n-provider";
import { whatsappFor } from "@/lib/email-templates";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Recognition = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const getCtor = (): (new () => Recognition) | null => (typeof window === "undefined" ? null : ((window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition ?? null));

const VOICE_KEY = "maestri.assistant.voice";
const readVoice = () => { try { return localStorage.getItem(VOICE_KEY) !== "off"; } catch { return true; } };
const saveVoice = (on: boolean) => { try { localStorage.setItem(VOICE_KEY, on ? "on" : "off"); } catch { /* private mode */ } };
const HANDS_KEY = "maestri.assistant.handsfree";
const readHands = () => { try { return localStorage.getItem(HANDS_KEY) === "on"; } catch { return false; } };
const saveHands = (on: boolean) => { try { localStorage.setItem(HANDS_KEY, on ? "on" : "off"); } catch { /* private mode */ } };
const MIC_KEY = "maestri.assistant.mic";
const readMic = (): "en" | "it" | null => { try { const v = localStorage.getItem(MIC_KEY); return v === "en" || v === "it" ? v : null; } catch { return null; } };
const saveMic = (v: "en" | "it") => { try { localStorage.setItem(MIC_KEY, v); } catch { /* private mode */ } };
/** The nicest installed voice for a language (natural, enhanced or the system's own). */
const pickVoice = (code: string): SpeechSynthesisVoice | undefined => {
  try {
    const all = window.speechSynthesis.getVoices();
    const mine = all.filter((v) => v.lang.replace("_", "-").toLowerCase().startsWith(code.slice(0, 2).toLowerCase()));
    const exact = mine.filter((v) => v.lang.replace("_", "-").toLowerCase() === code.toLowerCase());
    const pool = exact.length ? exact : mine;
    return pool.find((v) => /natural|enhanced|premium|neural|google|siri|samantha|ava|allison|alice|luca|federica/i.test(v.name)) ?? pool[0];
  } catch { return undefined; }
};
const mapsUrl = (address: string) => `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address)}&travelmode=driving`;

interface Turn { q: string; a: AssistantReply | null; error?: boolean }
interface Seg { alts: string[] }

/**
 * "Ask Tudela": a private assistant you can talk to. Say "call Liliana" or
 * "what do I have today?" and it answers from the CRM, out loud if you like.
 * Uses the browser's own speech recognition and voice, so it costs nothing and
 * no customer data goes to an outside AI.
 */
export function Assistant({ canLog, myName }: { canLog: boolean; myName: string }) {
  const { lang } = useT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState("");
  const [heard, setHeard] = useState("");
  const [listening, setListening] = useState(false);
  const [canListen, setCanListen] = useState(false);
  const [voice, setVoice] = useState(true);
  const [hands, setHands] = useState(false);
  const [micLang, setMicLang] = useState<"en" | "it">(lang === "it" ? "it" : "en");
  const [voiceMsg, setVoiceMsg] = useState("");
  const misses = useRef(0);
  const [busy, start] = useTransition();
  const rec = useRef<Recognition>(null);
  const end = useRef<HTMLDivElement>(null);
  // What we just talked about, so "call her" or "the price of it" works. Refs keep
  // the latest values for the speech callbacks.
  const ctx = useRef<AssistantCtx>({});
  const listenRef = useRef<() => void>(() => {});
  const listeningRef = useRef(false);
  const live = useRef({ open: false, hands: false, voice: true });
  live.current = { open, hands, voice };

  useEffect(() => { setCanListen(!!getCtor()); setVoice(readVoice()); setHands(readHands()); const m = readMic(); if (m) setMicLang(m); try { window.speechSynthesis?.getVoices(); } catch { /* no speech */ } }, []);
  // Hands-free: start listening as soon as the assistant opens.
  useEffect(() => { if (open && live.current.hands && getCtor()) { const t = setTimeout(() => listenRef.current(), 300); return () => clearTimeout(t); } }, [open]);
  useEffect(() => {
    const openIt = () => setOpen(true);
    window.addEventListener("assistant:open", openIt);
    return () => window.removeEventListener("assistant:open", openIt);
  }, []);
  useEffect(() => { end.current?.scrollIntoView({ block: "end", behavior: "smooth" }); }, [turns, busy]);

  // In hands-free mode, listen again once the answer has been read out.
  const again = () => { if (live.current.open && live.current.hands) setTimeout(() => listenRef.current(), 250); };
  const speak = (say: string) => {
    if (!live.current.voice || typeof window === "undefined" || !window.speechSynthesis) { again(); return; }
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(say);
    const code = lang === "it" ? "es-PE" : "en-US";
    u.lang = code;
    const v = pickVoice(code);
    if (v) u.voice = v;
    u.rate = 1.02;
    u.onend = again;
    window.speechSynthesis.speak(u);
  };

  const ask = (q: string, alts?: string[]) => {
    const query = q.trim();
    if (!query) return;
    setText(""); setHeard(""); setVoiceMsg("");
    setTurns((t) => [...t.slice(-5), { q: query, a: null }]);
    start(async () => {
      try {
        const a = await askAssistant(query, ctx.current, alts, typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches ? "phone" : "laptop");
        ctx.current = a.ctx ?? {};
        setTurns((t) => t.map((x, i) => (i === t.length - 1 ? { ...x, a } : x)));
        speak(a.say);
        // "Take me to the map": open the page for them.
        if (a.guide?.go && a.guide.href) { const to = a.guide.href; setTimeout(() => { close(); router.push(to); window.dispatchEvent(new CustomEvent("nav:pulse", { detail: to })); }, 700); }
      } catch {
        setTurns((t) => t.map((x, i) => (i === t.length - 1 ? { ...x, error: true } : x)));
      }
    });
  };

  /**
   * Listen until you stop talking. A pause in the middle of a sentence no longer cuts you off
   * (we wait about a second and a half of quiet), the microphone's other guesses are kept so
   * the server can pick the one that matches a name or product, and a problem is said out loud
   * on screen instead of the mic silently doing nothing.
   */
  const listen = () => {
    if (rec.current && listeningRef.current) { rec.current.stop(); return; }
    const Ctor = getCtor();
    if (!Ctor) return;
    window.speechSynthesis?.cancel();
    setVoiceMsg("");
    const r = new Ctor();
    r.lang = micLang === "it" ? "es-PE" : "en-US";
    r.continuous = true;
    r.interimResults = true;
    r.maxAlternatives = 5;
    let finals: Seg[] = [];
    let interim = "";
    let failed = "";
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = () => { try { r.stop(); } catch { /* already stopped */ } };
    const quiet = (ms: number) => { clearTimeout(timer); timer = setTimeout(stop, ms); };
    const cap = setTimeout(stop, 25000);
    r.onstart = () => quiet(8000); // nothing said for 8 seconds: give up
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    r.onresult = (e: any) => {
      const segs: Seg[] = [];
      interim = "";
      for (let i = 0; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) {
          const alts: string[] = [];
          for (let j = 0; j < res.length; j++) { const t = String(res[j].transcript ?? "").trim(); if (t) alts.push(t); }
          if (!alts.length) continue;
          // Some phones repeat the earlier words inside each new result: keep only the longest.
          const prev = segs[segs.length - 1];
          if (prev && alts[0].toLowerCase().startsWith(prev.alts[0].toLowerCase())) segs[segs.length - 1] = { alts };
          else segs.push({ alts });
        } else interim += res[0].transcript;
      }
      finals = segs;
      setHeard([...segs.map((x) => x.alts[0]), interim.trim()].filter(Boolean).join(" "));
      quiet(interim.trim() ? 2400 : 1500);
    };
    r.onend = () => {
      clearTimeout(timer); clearTimeout(cap);
      listeningRef.current = false; setListening(false);
      const main = (finals.map((x) => x.alts[0]).join(" ") || interim).replace(/\s+/g, " ").trim();
      if (main.length >= 2) {
        misses.current = 0;
        const alts = Array.from(new Set([0, 1, 2, 3, 4].map((j) => finals.map((x) => x.alts[j] ?? x.alts[0]).join(" ").trim()).filter((t) => t && t !== main)));
        setHeard("");
        ask(main, alts);
        return;
      }
      setHeard("");
      if (failed === "blocked") return;
      misses.current += 1;
      setVoiceMsg(failed === "network" ? L("I can't reach the phone's speech service. Check your signal, or type instead.", "No llego al servicio de voz del celular. Revisa la señal o escribe.")
        : failed === "mic" ? L("I can't find a microphone on this device.", "No encuentro un micrófono en este dispositivo.")
        : L("I didn't catch that. Tap the mic and speak a little closer, or type it.", "No escuché. Toca el micrófono y habla más cerca, o escribe."));
      if (live.current.hands && misses.current < 3 && !failed) again();
      else if (misses.current >= 3 && live.current.hands) { setHands(false); saveHands(false); live.current.hands = false; }
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    r.onerror = (e: any) => {
      const code = String(e?.error ?? "");
      if (code === "not-allowed" || code === "service-not-allowed") { failed = "blocked"; setVoiceMsg(L("The microphone is blocked. Allow it for this site in your browser settings, then tap the mic again.", "El micrófono está bloqueado. Permítelo para este sitio en la configuración del navegador, luego toca el micrófono otra vez.")); setHands(false); saveHands(false); live.current.hands = false; }
      else if (code === "audio-capture") failed = "mic";
      else if (code === "network") failed = "network";
    };
    rec.current = r;
    try { r.start(); } catch { return; }
    listeningRef.current = true;
    setListening(true);
  };
  listenRef.current = listen;

  const close = () => { live.current.open = false; rec.current?.stop?.(); window.speechSynthesis?.cancel(); setOpen(false); };
  const toggleHands = () => { const h = !hands; setHands(h); saveHands(h); live.current.hands = h; if (h && !listeningRef.current) listen(); if (!h) rec.current?.stop?.(); };
  const toggleVoice = () => { const v = !voice; setVoice(v); saveVoice(v); if (!v) window.speechSynthesis?.cancel(); };

  const examples = lang === "it"
    ? ["¿Qué tengo hoy?", "Precio de la toalla Golden Panic", "Prepárame para Billabong", "¿Qué hice esta semana?", "Próximas ferias", "¿Qué negocios están parados?", "¿Qué es la microfibra felpa?", "¿Dónde está el mapa?"]
    : ["What do I have today?", "Price of the Golden Panic towel", "Prep me for Billabong", "What did I do this week?", "Next trade shows", "Which deals are stuck?", "What's closing this month?", "Schedule a call with Brian tomorrow at 3", "Where is the map?"];

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-line bg-white px-2.5 text-sm font-medium text-stone-600 hover:text-brand-700"
        aria-label={L("Ask Tudela", "Pregúntale a Tudela")}
        title={L("Ask Tudela (voice assistant)", "Pregúntale a Tudela (asistente de voz)")}
      >
        <Sparkles size={16} className="text-brand-600" />
        <span className="hidden lg:inline">{L("Ask", "Preguntar")}</span>
      </button>
      {open && (
        <Modal onClose={close} hideX className="sm:max-w-lg">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-lg font-semibold"><Sparkles size={18} className="text-brand-600" /> {L("Ask Tudela", "Pregúntale a Tudela")}</h2>
            <div className="flex items-center gap-1">
              {canListen && (
                <button type="button" onClick={() => { const m = micLang === "en" ? "it" : "en"; setMicLang(m); saveMic(m); }} className="rounded-full border border-line px-2.5 py-1.5 text-xs font-medium text-stone-600 hover:bg-stone-100" title={L("Language the microphone listens for", "Idioma que escucha el micrófono")}>
                  {L("Hear", "Escuchando")}: {micLang === "it" ? "ES" : "EN"}
                </button>
              )}
              {canListen && (
                <button type="button" onClick={toggleHands} className={`flex items-center gap-1 rounded-full px-2.5 py-1.5 text-xs font-medium ${hands ? "bg-brand-600 text-white" : "border border-line text-stone-600 hover:bg-stone-100"}`} aria-pressed={hands} title={L("Hands-free: it keeps listening after each answer", "Manos libres: escucha de nuevo después de cada respuesta")}>
                  <Car size={14} /> {L("Hands-free", "Manos libres")}
                </button>
              )}
              {turns.length > 0 && (
                <button type="button" onClick={() => { setTurns([]); setText(""); setHeard(""); try { window.speechSynthesis?.cancel(); } catch { /* no voice */ } }} className="flex items-center gap-1 rounded-full border border-line px-2.5 py-1.5 text-xs font-medium text-stone-600 hover:bg-stone-100" title={L("Clear the chat and start a new question", "Borra el chat y haz una nueva pregunta")}>
                  <Trash2 size={14} /> {L("Clear", "Borrar")}
                </button>
              )}
              <button type="button" onClick={toggleVoice} className="rounded-full p-2 text-stone-500 hover:bg-stone-100" aria-pressed={voice} title={voice ? L("Answers are read aloud", "Las respuestas se leen en voz alta") : L("Answers are not read aloud", "Respuestas sin voz")}>
                {voice ? <Volume2 size={18} /> : <VolumeX size={18} />}
              </button>
              <CloseX onClick={close} />
            </div>
          </div>
          <p className="mt-1 text-xs text-muted">{L("Private: answers come only from Tudela Draws CRM, nothing is sent to an outside AI.", "Privado: las respuestas vienen solo de Tudela Draws CRM, ningún dato va a una IA externa.")}</p>

          <div className="mt-4 space-y-4">
            {turns.length === 0 && (
              <div className="flex flex-wrap gap-1.5">
                {examples.map((e) => (
                  <button key={e} type="button" onClick={() => ask(e)} className="rounded-full border border-line bg-white px-3 py-1.5 text-sm text-stone-700 hover:border-brand-500/40 hover:text-brand-700">{e}</button>
                ))}
              </div>
            )}
            {turns.map((t, i) => (
              <div key={i} className="space-y-2">
                <div className="ml-auto flex w-fit max-w-[85%] items-end gap-1.5">
                  <button type="button" onClick={() => setText(t.q)} className="mb-1 rounded-full p-1 text-stone-400 hover:text-brand-700" aria-label={L("Edit and ask again", "Editar y preguntar de nuevo")} title={L("Not what you said? Edit it", "¿No es lo que dijiste? Edítalo")}><Pencil size={13} /></button>
                  <p className="rounded-2xl rounded-br-md bg-brand-600 px-3 py-2 text-sm text-white">{t.q}</p>
                </div>
                {t.error ? (
                  <p className="text-sm text-red-700">{L("Something went wrong. Check your connection and try again.", "Algo salió mal. Revisa la conexión e intenta de nuevo.")}</p>
                ) : !t.a ? (
                  <p className="animate-pulse text-sm text-muted">{L("Looking…", "Buscando…")}</p>
                ) : (
                  <Answer a={t.a} canLog={canLog} myName={myName} onGo={(href) => { close(); router.push(href); window.dispatchEvent(new CustomEvent("nav:pulse", { detail: href })); }} onShow={(href) => { close(); setTimeout(() => window.dispatchEvent(new CustomEvent("nav:pulse", { detail: href })), 150); }} onPick={(p) => ask(`${["call", "text", "whatsapp", "email", "directions"].includes(t.a!.intent) ? t.a!.intent + " " : "who is "}${p.name}${p.company ? ` at ${p.company}` : ""}`)} onClose={close} />
                )}
              </div>
            ))}
            <div ref={end} />
          </div>

          <div className="sticky bottom-0 -mx-5 -mb-5 mt-4 border-t border-line bg-white px-5 pb-5 pt-3">
            {heard && <p className="mb-2 text-sm italic text-muted">“{heard}”</p>}
            {voiceMsg && !heard && <p className="mb-2 text-sm text-amber-700" role="status">{voiceMsg}</p>}
            <form onSubmit={(e) => { e.preventDefault(); ask(text); }} className="flex items-center gap-2">
              {canListen && (
                <button
                  type="button"
                  onClick={listen}
                  className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-full text-white shadow-md ${listening ? "animate-pulse bg-red-600" : "bg-brand-600 hover:bg-brand-700"}`}
                  aria-label={listening ? L("Stop listening", "Dejar de escuchar") : L("Speak", "Habla")}
                  aria-pressed={listening}
                >
                  {listening ? <Square size={20} /> : <Mic size={24} />}
                </button>
              )}
              <input data-no-dictate
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder={canListen ? L("Tap the mic, or type: call Liliana", "Toca el micrófono, o escribe: llama a Lucía") : L("Type: call Liliana, what's due today…", "Escribe: llama a Lucía, qué tengo hoy…")}
                className="min-w-0 flex-1 rounded-xl border border-line px-3 py-3 text-base focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100 sm:text-sm"
                enterKeyHint="send"
              />
              <button type="submit" disabled={busy || !text.trim()} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-line text-stone-600 disabled:opacity-40" aria-label={L("Send", "Enviar")}><Send size={18} /></button>
            </form>
          </div>
        </Modal>
      )}
    </>
  );
}

function Answer({ a, canLog, myName, onPick, onClose, onGo, onShow }: { a: AssistantReply; canLog: boolean; myName: string; onPick: (p: AssistantPerson) => void; onClose: () => void; onGo: (href: string) => void; onShow: (href: string) => void }) {
  const { lang } = useT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const one = a.people.length === 1 ? a.people[0] : null;
  const big = "flex w-full items-center justify-center gap-2 rounded-2xl bg-brand-600 px-4 py-4 text-lg font-semibold text-white shadow-md hover:bg-brand-700";

  return (
    <div className="space-y-3">
      <p className="w-fit max-w-[95%] rounded-2xl rounded-bl-md bg-stone-100 px-3 py-2 text-sm leading-relaxed text-stone-800">{a.say}</p>

      {a.guide && (
        <div className="space-y-3 rounded-2xl border border-line p-3">
          <p className="font-semibold">{a.guide.title}</p>
          {a.guide.steps.length > 0 && (
            <ol className="list-decimal space-y-1 pl-5 text-sm text-stone-700">
              {a.guide.steps.map((st, i) => <li key={i}>{st}</li>)}
            </ol>
          )}
          {a.guide.href && (
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => onGo(a.guide!.href!)} className="inline-flex items-center gap-1.5 rounded-full bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700">{L("Take me there", "Llévame ahí")} <ArrowRight size={14} /></button>
              {a.guide.href !== "/account" && <button type="button" onClick={() => onShow(a.guide!.href!)} className="inline-flex items-center gap-1.5 rounded-full border border-line px-4 py-2 text-sm font-medium text-stone-700 hover:border-brand-500/40 hover:text-brand-700">{L("Show me in the menu", "Muéstramelo en el menú")}</button>}
            </div>
          )}
        </div>
      )}

      {one && !one.doNotContact && (
        <>
          {a.intent === "call" && one.phone && <TapLogged contactId={one.id} kind="call" href={`tel:${one.phone}`} enabled={canLog} className={big}><Phone size={22} /> {L(`Call ${one.firstName}`, `Llamar a ${one.firstName}`)}</TapLogged>}
          {a.intent === "text" && one.phone && <TapLogged contactId={one.id} kind="text" href={`sms:${one.phone}`} enabled={canLog} className={big}><MessageSquare size={22} /> {L(`Text ${one.firstName}`, `Escribir a ${one.firstName}`)}</TapLogged>}
          {a.intent === "whatsapp" && one.phone && <TapLogged contactId={one.id} kind="whatsapp" href={whatsappFor(one.phone)} external enabled={canLog} className={big}><MessageCircle size={22} /> WhatsApp {one.firstName}</TapLogged>}
          {a.intent === "email" && one.email && <MailtoLogged contactId={one.id} email={one.email} enabled={canLog} className={big}><Mail size={22} /> {L(`Email ${one.firstName}`, `Correo a ${one.firstName}`)}</MailtoLogged>}
          {a.intent === "directions" && one.address && <a href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(one.address)}&travelmode=driving`} target="_blank" rel="noopener noreferrer" className={big}><MapPin size={22} /> {L("Start directions", "Iniciar navegación")}</a>}
        </>
      )}

      {one && (
        <div className="space-y-3 rounded-2xl border border-line p-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <Link href={`/contacts/${one.id}`} onClick={onClose} className="font-semibold hover:text-brand-700">{one.name}</Link>
              <p className="truncate text-sm text-muted">{[one.title, one.company].filter(Boolean).join(" · ")}</p>
              {one.address && <p className="truncate text-xs text-muted">{one.address}</p>}
            </div>
            {one.address && (
              <a href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(one.address)}&travelmode=driving`} target="_blank" rel="noopener noreferrer" className="shrink-0 rounded-full border border-line p-2 text-stone-600 hover:text-brand-700" aria-label={L("Directions", "Cómo llegar")}><MapPin size={16} /></a>
            )}
          </div>
          <ContactActions
            contactId={one.id} companyId={one.companyId} name={one.name} firstName={one.firstName} companyName={one.company} myName={myName}
            phone={one.phone} email={one.emailBad ? null : one.email} nextStep={null} nextStepAt={null} canLog={canLog && !one.doNotContact}
          />
        </div>
      )}

      {a.cards.length > 0 && (
        <div className="space-y-2">
          {a.cards.map((c) => <CardView key={`${c.kind}-${c.id}`} c={c} canLog={canLog} big={a.cards.length === 1 && (a.intent === "call" || a.intent === "directions") ? a.intent : null} onClose={onClose} />)}
        </div>
      )}

      {a.people.length > 1 && (
        <ul className="divide-y divide-line rounded-2xl border border-line">
          {a.people.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => onPick(p)} className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-stone-50">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{p.name}</span>
                  <span className="block truncate text-xs text-muted">{[p.title, p.company, p.mine ? null : p.owner].filter(Boolean).join(" · ")}</span>
                </span>
                <ArrowRight size={16} className="text-stone-400" />
              </button>
            </li>
          ))}
        </ul>
      )}

      {a.items.length > 0 && (
        <ul className="divide-y divide-line rounded-2xl border border-line">
          {a.items.map((it, i) => (
            <li key={i}>
              <Link href={it.href} onClick={onClose} className="block px-3 py-2.5 hover:bg-stone-50">
                <span className="block text-sm font-medium">{it.title}</span>
                <span className="block truncate text-xs text-muted">{it.detail}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}

      {a.calendar && (
        <div className="rounded-xl border border-brand-200 bg-brand-50/60 p-3">
          <p className="text-sm font-medium">{a.calendar.title}</p>
          <p className="mb-2 text-xs text-muted">{a.calendar.whenText}</p>
          <div className="flex flex-wrap gap-2">
            <a href={a.calendar.google} target="_blank" rel="noopener noreferrer" className="rounded-lg bg-brand-600 px-3 py-2 text-xs font-medium text-white">{L("Add to Google Calendar", "Agregar a Google Calendar")}</a>
            <a href={a.calendar.ics} download="tudela-event.ics" className="rounded-lg border border-line bg-white px-3 py-2 text-xs font-medium">{L("iPhone / Outlook", "iPhone / Outlook")}</a>
          </div>
        </div>
      )}
      {a.done && <Link href={a.done.href} onClick={onClose} className="inline-flex items-center gap-1 text-sm font-medium text-brand-700">{a.done.label} <ArrowRight size={14} /></Link>}
      {a.link && <Link href={a.link.href} onClick={onClose} className="inline-flex items-center gap-1 text-sm font-medium text-brand-700">{a.link.label} <ArrowRight size={14} /></Link>}
    </div>
  );
}

/** A deal, company, product or file: the key facts and one-tap actions. */
function CardView({ c, big, onClose, canLog }: { c: AssistantCard; big: "call" | "directions" | null; onClose: () => void; canLog: boolean }) {
  const { lang } = useT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const bigBtn = "flex w-full items-center justify-center gap-2 rounded-2xl bg-brand-600 px-4 py-4 text-lg font-semibold text-white shadow-md hover:bg-brand-700";
  const small = "inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-2 text-sm font-medium text-stone-700 hover:border-brand-500/40 hover:text-brand-700";
  return (
    <div className="space-y-2">
      {big === "call" && c.phone && (c.callId
        ? <TapLogged contactId={c.callId} kind="call" href={`tel:${c.phone}`} enabled={canLog} className={bigBtn}><Phone size={22} /> {L(`Call ${c.callName ?? ""}`, `Llamar a ${c.callName ?? ""}`).trim()}</TapLogged>
        : <a href={`tel:${c.phone}`} className={bigBtn}><Phone size={22} /> {L(`Call ${c.callName ?? ""}`, `Llamar a ${c.callName ?? ""}`).trim()}</a>)}
      {big === "directions" && c.address && <a href={mapsUrl(c.address)} target="_blank" rel="noopener noreferrer" className={bigBtn}><MapPin size={22} /> {L("Start directions", "Iniciar navegación")}</a>}
      <div className="rounded-2xl border border-line p-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            {c.kind === "file" && c.url
              ? <a href={c.url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5 font-semibold hover:text-brand-700"><FileText size={16} /> {c.title}</a>
              : <Link href={c.href} onClick={onClose} className="font-semibold hover:text-brand-700">{c.title}</Link>}
            {c.subtitle && <p className="truncate text-sm capitalize text-muted">{c.subtitle}</p>}
          </div>
          {c.kind === "product" && c.facts[0] && <span className="shrink-0 rounded-xl bg-brand-50 px-2.5 py-1 text-base font-semibold text-brand-700">{c.facts[0][1]}</span>}
        </div>
        {c.facts.length > 0 && (
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            {c.facts.slice(c.kind === "product" ? 1 : 0).map(([k, v]) => (
              <div key={k} className="contents"><dt className="text-muted">{k}</dt><dd className="min-w-0 break-words">{v}</dd></div>
            ))}
          </dl>
        )}
        {(c.phone || c.address || c.url) && (
          <div className="mt-3 flex flex-wrap gap-2">
            {c.phone && big !== "call" && (c.callId
              ? <TapLogged contactId={c.callId} kind="call" href={`tel:${c.phone}`} enabled={canLog} className={small}><Phone size={15} /> {L(`Call ${c.callName ?? ""}`, `Llamar a ${c.callName ?? ""}`).trim()}</TapLogged>
              : <a href={`tel:${c.phone}`} className={small}><Phone size={15} /> {L(`Call ${c.callName ?? ""}`, `Llamar a ${c.callName ?? ""}`).trim()}</a>)}
            {c.address && big !== "directions" && <a href={mapsUrl(c.address)} target="_blank" rel="noopener noreferrer" className={small}><MapPin size={15} /> {L("Directions", "Cómo llegar")}</a>}
            {c.url && <a href={c.url} target="_blank" rel="noopener noreferrer" className={small}><FileText size={15} /> {L("Open", "Abrir")}</a>}
          </div>
        )}
      </div>
    </div>
  );
}
