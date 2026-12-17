"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, Circle, Lock, Mic, Plus, RefreshCw, Square, Trash2, Zap } from "lucide-react";
import { Modal } from "@/components/modal";
import { Button, Textarea } from "@/components/ui";
import { DateInput } from "@/components/date-input";
import { dateIn } from "@/components/quick-add";
import { useT } from "@/components/i18n-provider";
import { clearDraft, readDraft, writeDraft } from "@/lib/drafts";
import { CONSENT_LINE, findMeetingSteps, recordingHeadline, type MeetingStep } from "@/lib/meeting-steps";
import { MAX_MEETING_NOTES } from "@/lib/account-files";
import { BlockGatherer, TAP_WORKLET, decodeTo16k, joinParts, makeDownsampler, releaseWhisper, transcribeOnDevice, transcribeParts, type SpokenPart, type WhisperProgress } from "@/lib/whisper";
import { STEP_CHIPS, bullets, chipDate, notesBlock, summarize } from "@/lib/meeting-summary";
import { saveRecording } from "@/app/actions/account-files";

/*
 * "Record meeting": the rep reads the consent line, records, and the CRM types the conversation out,
 * spots the next steps ("I'll send prices Friday") and, on Save, puts the transcript on the account and
 * the steps on My day. Two ways to type it out, both free:
 *  - Private (Whisper): records, then types it out on this device after Stop. Nothing leaves the device.
 *    On a laptop it can also take the meeting's own sound (Teams/Meet), so headphones are fine.
 *  - Live: the browser's own speech service types while you talk (Chrome sends the sound to Google,
 *    iPhone to Apple, free). Quicker on a phone; hears only the microphone.
 * The audio itself is never saved or uploaded: only the text the rep checks and keeps.
 */

type Kind = "meeting" | "call" | "visit";
type Mode = "private" | "live";
type Lang3 = "en" | "it" | "es";
/** "auto" = Private mode follows English, Italian and Spanish by itself, switches included. */
type Talk = Lang3 | "auto";
type Step = MeetingStep & { keep: boolean; key: number };
interface Draft { transcript: string; summary?: string; steps: Step[]; kind: Kind; startedAt: string; minutes: number }

// No time limit (joe, 15 Dec: calls can run an hour or more). On a laptop the sound is typed out in
// 5-minute blocks while the meeting goes on, so a long call never sits in memory whole and most of it is
// typed by the time Stop is tapped. Each typed block is also kept as a draft, so a crash loses little.
const WHISPER_LANG: Record<Lang3, string> = { en: "english", it: "spanish", es: "spanish" };
const SPEECH_LANG: Record<Lang3, string> = { en: "en-US", it: "es-PE", es: "es-US" };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const speechCtor = (): any => (typeof window === "undefined" ? null : (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition ?? null);
const isPhone = () => typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches;
const canShareSound = () => typeof navigator !== "undefined" && !!navigator.mediaDevices?.getDisplayMedia && !isPhone();
function pickMime(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  return ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"].find((m) => MediaRecorder.isTypeSupported(m));
}
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export function RecordMeetingButton({ contactId, companyId, activityId, calendar, kind: kind0 = "meeting", className, label, onSaved, openSignal, startRef }: {
  contactId?: string | null;
  companyId?: string | null;
  /** Record into a meeting already logged (from its Meeting notes) instead of logging a new one */
  activityId?: string | null;
  /** Opened from a calendar meeting: the transcript goes on that meeting's entry */
  calendar?: { uid: string; start: string; title: string; location: string } | null;
  kind?: Kind;
  className?: string;
  label?: string;
  onSaved?: () => void;
  /** Bump to open the recorder from outside (Join → "Record this meeting?" → Yes) */
  openSignal?: number;
  /**
   * Filled with a one-tap start (calendar Join → "Yes, record"): asks the browser to share the meeting's
   * tab sound and starts recording at once, no setup screen. Call it straight from the click.
   */
  startRef?: React.MutableRefObject<(() => void) | null>;
}) {
  const { lang: uiLang } = useT();
  const lang: "en" | "it" = uiLang === "it" ? "it" : "en";
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const router = useRouter();
  const draftKey = `rec:${activityId ?? contactId ?? companyId}`;

  const [open, setOpen] = useState(false);
  const [stage, setStage] = useState<"setup" | "recording" | "working" | "review" | "saved">("setup");
  const [kind, setKind] = useState<Kind>(kind0);
  const [mode, setMode] = useState<Mode>("private");
  const [talk, setTalk] = useState<Talk>("auto");
  const [liveLang, setLiveLang] = useState<Lang3>(lang);
  const [withSound, setWithSound] = useState(true);
  const [liveOk, setLiveOk] = useState(false);
  const [shareOk, setShareOk] = useState(false);
  const [secs, setSecs] = useState(0);
  const [live, setLive] = useState(""); // words still being heard (live mode)
  const [transcript, setTranscript] = useState("");
  const [summary, setSummary] = useState("");
  const [showFull, setShowFull] = useState(false);
  const [typed, setTyped] = useState({ secs: 0, blocks: 0, total: 0, dl: -1 });
  const [steps, setSteps] = useState<Step[]>([]);
  const [progress, setProgress] = useState<WhisperProgress | null>(null);
  const [startedAt, setStartedAt] = useState("");
  const [minutes, setMinutes] = useState(0);
  const [msg, setMsg] = useState("");
  const [warn, setWarn] = useState("");
  const [savedTasks, setSavedTasks] = useState(0);
  const [pending, start] = useTransition();

  // Everything the recording holds on to, so Stop and closing can let go of the mic and screen share.
  const rec = useRef<{
    media?: MediaRecorder; chunks: Blob[]; streams: MediaStream[]; ctx?: AudioContext; speech?: { stop: () => void } | null; lines: string[];
    wake?: { release: () => Promise<void> } | null; timer?: number; abort?: AbortController; on: boolean; t0: number;
    // Typing out as it goes (laptop, private mode)
    node?: AudioWorkletNode; gather?: BlockGatherer; flushed?: () => void; queue: Float32Array[]; texts: string[]; busy: boolean; idle: (() => void)[]; failed: number;
    lang: string | null; mode: Mode; quick: boolean; parts: SpokenPart[];
    // Live: the language the browser is listening in now, and a mark to put on the next line after a switch
    liveLang: Lang3; mark?: Lang3;
  }>({ chunks: [], streams: [], lines: [], on: false, t0: 0, queue: [], texts: [], busy: false, idle: [], failed: 0, lang: null, mode: "private", quick: false, parts: [], liveLang: "en" });

  useEffect(() => {
    setLiveOk(!!speechCtor());
    setShareOk(canShareSound());
    // Phones default to live typing (whisper is slow on a phone); laptops to private.
    setMode(isPhone() && speechCtor() ? "live" : "private");
    // A transcript that was being checked when the page went away comes back.
    const d = readDraft<Draft>(draftKey);
    if (d?.data?.transcript && d.open) { restore(d.data); setOpen(true); }
    return () => { teardown(); releaseWhisper(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep the transcript being checked, so Back or a reload never loses it.
  useEffect(() => {
    if (stage === "review" && open) writeDraft<Draft>(draftKey, { transcript, summary, steps, kind, startedAt, minutes });
  }, [stage, open, transcript, summary, steps, kind, startedAt, minutes, draftKey]);

  function restore(d: Draft) {
    setTranscript(d.transcript); setSummary(d.summary ?? bullets(summarize(d.transcript))); setSteps(d.steps ?? []); setKind(d.kind); setStartedAt(d.startedAt); setMinutes(d.minutes); setStage("review");
  }

  /** Stops the mic and screen share. `keepTyping`: blocks already recorded go on being typed out. */
  function teardown(keepTyping = false) {
    const r = rec.current;
    r.on = false;
    if (r.timer) window.clearInterval(r.timer);
    try { r.speech?.stop(); } catch {}
    r.speech = null;
    if (r.media && r.media.state !== "inactive") try { r.media.stop(); } catch {}
    r.streams.forEach((s) => s.getTracks().forEach((t) => t.stop()));
    r.streams = [];
    r.ctx?.close().catch(() => {});
    r.ctx = undefined;
    r.wake?.release().catch(() => {});
    r.wake = null;
    r.node?.port.close();
    r.node = undefined;
    if (!keepTyping) { r.abort?.abort(); r.queue = []; r.texts = []; r.parts = []; r.busy = false; r.idle.splice(0).forEach((f) => f()); }
  }

  // Types out the recorded blocks one after another, in the background, while the meeting goes on.
  function enqueue(block: Float32Array) {
    const r = rec.current;
    r.queue.push(block);
    setTyped((t) => ({ ...t, total: t.total + 1 }));
    void pump();
  }
  async function pump() {
    const r = rec.current;
    if (r.busy) return;
    r.busy = true;
    const signal = r.abort?.signal;
    while (r.queue.length && !signal?.aborted) {
      const block = r.queue[0];
      let parts: SpokenPart[] | null = null;
      // The language heard last carries over into the next block.
      const prefer = [...r.parts].reverse().find((p) => p.lang)?.lang ?? null;
      for (let attempt = 0; attempt < 2 && parts === null && !signal?.aborted; attempt++) {
        try { parts = await transcribeParts(block, r.lang, (dl) => setTyped((t) => ({ ...t, dl })), signal, prefer); }
        catch (e) { if ((e as Error)?.name === "AbortError") break; if (attempt === 1) { r.failed++; parts = [{ lang: null, text: L("[a part could not be typed out here]", "[aquí una parte no se transcribió]") }]; } }
      }
      if (signal?.aborted) break;
      r.queue.shift();
      r.parts.push(...(parts ?? []));
      r.texts = [joinParts(r.parts)];
      setTyped((t) => ({ ...t, secs: t.secs + block.length / 16000, blocks: t.blocks + 1, dl: -1 }));
      // Kept as it goes: if the browser crashes, what was typed comes back.
      writeDraft<Draft>(draftKey, { transcript: r.texts.filter(Boolean).join(" "), steps: [], kind, startedAt: new Date(r.t0 || Date.now()).toISOString(), minutes: (Date.now() - r.t0) / 60000 }, false);
    }
    r.busy = false;
    if (!r.queue.length) r.idle.splice(0).forEach((f) => f());
  }
  const allTyped = () => new Promise<void>((ok) => { const r = rec.current; if (!r.busy && !r.queue.length) ok(); else r.idle.push(ok); });

  useEffect(() => { if (openSignal) show(); }, [openSignal]); // eslint-disable-line react-hooks/exhaustive-deps
  const show = () => { setOpen(true); setMsg(""); setWarn(""); if (stage === "saved") { setStage("setup"); setTranscript(""); setSteps([]); } };
  const close = () => {
    if ((stage === "review" && transcript.trim()) || stage === "recording" || stage === "working") {
      if (!window.confirm(L("Throw away this recording? Nothing has been saved yet.", "¿Descartar esta grabación? No se guardó nada."))) return;
    }
    teardown(); clearDraft(draftKey); setOpen(false); setStage("setup"); setTranscript(""); setSteps([]); setLive("");
  };

  async function begin(opts?: { quick?: boolean }) {
    setMsg(""); setWarn("");
    const r = rec.current;
    // One tap from Join: the meeting's own sound on a laptop; on a phone (no tab sharing) the usual way.
    const quick = !!opts?.quick;
    const m: Mode = quick ? (canShareSound() ? "private" : isPhone() && speechCtor() ? "live" : "private") : mode;
    r.mode = m; r.quick = quick;
    if (m !== mode) setMode(m);
    r.chunks = []; r.lines = []; r.streams = []; r.queue = []; r.texts = []; r.parts = []; r.failed = 0; r.busy = false; r.mark = undefined;
    r.abort = new AbortController();
    r.lang = talk === "auto" ? null : WHISPER_LANG[talk];
    // Live listens in one language at a time: the one picked, or on Auto the CRM's language to start.
    r.liveLang = talk === "auto" ? lang : talk;
    setLiveLang(r.liveLang);
    setTyped({ secs: 0, blocks: 0, total: 0, dl: -1 });
    try {
      if (m === "live") startLive();
      else await startPrivate(quick ? canShareSound() : withSound && shareOk, quick);
    } catch (e) {
      teardown();
      const name = (e as { name?: string })?.name;
      setMsg(name === "NotAllowedError"
        ? L("The microphone is blocked. Allow it for this site in the browser's address bar, then try again.", "El micrófono está bloqueado. Permítelo para este sitio desde la barra de direcciones e intenta de nuevo.")
        : L(`Could not start recording: ${(e as Error)?.message ?? e}`, `No se pudo grabar: ${(e as Error)?.message ?? e}`));
      return;
    }
    r.on = true;
    const t0 = Date.now();
    r.t0 = t0;
    setStartedAt(new Date(t0).toISOString()); setSecs(0); setLive(""); setTranscript("");
    r.timer = window.setInterval(() => {
      const s = (Date.now() - t0) / 1000;
      setSecs(s);
    }, 500);
    // Keep a phone's screen awake: a sleeping phone stops the microphone.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    try { r.wake = await (navigator as any).wakeLock?.request("screen"); } catch {}
    setStage("recording");
  }

  async function startPrivate(sound: boolean, quick = false) {
    const r = rec.current;
    let display: MediaStream | null = null;
    if (sound) {
      // The browser asks what to share: the Teams/Meet window or tab, with "Share audio" on.
      try {
        display = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true, // eslint-disable-next-line @typescript-eslint/no-explicit-any
          ...({ systemAudio: "include", selfBrowserSurface: "exclude", preferCurrentTab: false, surfaceSwitching: "include" } as any) });
      } catch { display = null; }
      if (display && !display.getAudioTracks().length) {
        display.getTracks().forEach((t) => t.stop());
        display = null;
      }
      if (!display) setWarn(L("The meeting's sound was not shared, so only your microphone records. Keep the speakers on (no headphones) so it hears the other side.", "El audio de la reunión no se está compartiendo: graba solo el micrófono. Mantén los parlantes encendidos (sin audífonos) para escuchar también a los demás."));
    }
    // With the meeting's sound shared, echo cancelling keeps the speakers out of the mic; without it,
    // the mic must hear the speakers, so it stays off.
    const mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: !!display, noiseSuppression: true, autoGainControl: true } });
    r.streams = [mic, ...(display ? [display] : [])];
    let stream: MediaStream = mic;
    if (display) {
      const ctx = new AudioContext();
      const dest = ctx.createMediaStreamDestination();
      ctx.createMediaStreamSource(mic).connect(dest);
      ctx.createMediaStreamSource(new MediaStream(display.getAudioTracks())).connect(dest);
      r.ctx = ctx;
      stream = dest.stream;
      // Sharing stopped from the browser's own bar: keep recording the mic, just say so.
      // From Join: the meeting tab closing (or Stop sharing) means the call is over, so stop and type it out.
      const ended = () => { if (quick) void finishRef.current?.(); else setWarn(L("Screen sharing stopped: only your microphone is recording now.", "Se interrumpió el compartir: ahora graba solo el micrófono.")); };
      display.getVideoTracks()[0]?.addEventListener("ended", ended, { once: true });
    }
    // Typed out as it goes: the sound is tapped straight off the mic (and the meeting) in 5-minute blocks.
    const ctx = r.ctx ?? new AudioContext();
    if (ctx.audioWorklet) {
      try {
        await ctx.resume().catch(() => {});
        const url = URL.createObjectURL(new Blob([TAP_WORKLET], { type: "text/javascript" }));
        try { await ctx.audioWorklet.addModule(url); } finally { URL.revokeObjectURL(url); }
        const node = new AudioWorkletNode(ctx, "tudela-tap", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
        ctx.createMediaStreamSource(stream).connect(node);
        const mute = ctx.createGain();
        mute.gain.value = 0;
        node.connect(mute).connect(ctx.destination);
        const down = makeDownsampler(ctx.sampleRate);
        const gather = new BlockGatherer();
        node.port.onmessage = (e: MessageEvent<Float32Array>) => {
          gather.push(down(e.data)).forEach(enqueue);
          const f = r.flushed; r.flushed = undefined; f?.();
        };
        r.ctx = ctx; r.node = node; r.gather = gather;
        return;
      } catch { /* old browser: record first, type out after Stop */ }
    }
    if (!r.ctx) ctx.close().catch(() => {});
    const mime = pickMime();
    const media = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 32000 } : undefined);
    media.ondataavailable = (e) => { if (e.data.size) r.chunks.push(e.data); };
    media.start(1000);
    r.media = media;
  }

  function startLive() {
    const r = rec.current;
    const Ctor = speechCtor();
    if (!Ctor) throw new Error(L("Live typing is not offered by this browser.", "La transcripción en vivo no está disponible en este navegador."));
    const go = () => {
      const s = new Ctor();
      s.lang = SPEECH_LANG[r.liveLang];
      s.continuous = true;
      s.interimResults = true;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      s.onresult = (e: any) => {
        let interim = "";
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const t = String(e.results[i][0].transcript).trim();
          if (e.results[i].isFinal) { if (t) { r.lines.push(r.mark ? `[${r.mark.toUpperCase()}] ${t}` : t); r.mark = undefined; } } else interim += ` ${t}`;
        }
        setTranscript(r.lines.join("\n"));
        setLive(interim.trim());
      };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      s.onerror = (e: any) => { if (e.error === "not-allowed" || e.error === "service-not-allowed") { setMsg(L("The microphone is blocked for this site.", "El micrófono está bloqueado para este sitio.")); r.on = false; } };
      // Browsers stop listening after a pause; start again until the rep taps Stop.
      s.onend = () => { if (r.on) { try { go(); } catch {} } };
      s.start();
      r.speech = s;
    };
    go();
  }

  // Live: the browser hears one language at a time, so the rep taps the new one when the talk switches.
  // The line after a switch gets its language mark, like Private's Auto ("[IT] ...").
  function switchLive(l: Lang3) {
    const r = rec.current;
    if (l === r.liveLang) return;
    if (r.lines.length && !r.lines.some((x) => /^\[(EN|IT|ES)\] /.test(x))) r.lines[0] = `[${r.liveLang.toUpperCase()}] ${r.lines[0]}`;
    r.mark = l;
    r.liveLang = l;
    setLiveLang(l);
    // Stopping makes it start again by itself (onend), now in the new language.
    try { r.speech?.stop(); } catch {}
  }

  const finishRef = useRef<(() => Promise<void>) | null>(null);
  finishRef.current = finish;
  if (startRef) startRef.current = () => { setOpen(true); setStage("setup"); void begin({ quick: true }); };
  async function finish() {
    const r = rec.current;
    if (!r.on) return;
    r.on = false;
    if (r.timer) window.clearInterval(r.timer);
    const mins = (Date.now() - r.t0) / 60000;
    setMinutes(mins);
    setLive("");
    if (r.mode === "live") {
      try { r.speech?.stop(); } catch {}
      // The last words arrive a moment after stopping.
      await new Promise((ok) => setTimeout(ok, 700));
      teardown();
      review(r.lines.join("\n"));
      return;
    }
    if (r.node && r.gather) {
      // Last few seconds from the tap, then whatever is left becomes the final block.
      const node = r.node, gather = r.gather;
      await new Promise<void>((ok) => { r.flushed = ok; node.port.postMessage("flush"); setTimeout(ok, 1500); });
      teardown(true);
      const rest = gather.flush();
      r.gather = undefined;
      if (rest) enqueue(rest);
      setStage("working");
      await allTyped();
      if (r.abort?.signal.aborted) return;
      releaseWhisper();
      const text = joinParts(r.parts);
      review(text);
      if (r.failed) setMsg(L("Part of the recording could not be typed out; it is marked in the transcript.", "Una parte de la grabación no se transcribió; está marcada en el texto."));
      return;
    }
    const media = r.media;
    const done = new Promise<void>((ok) => { if (!media || media.state === "inactive") ok(); else media.onstop = () => ok(); });
    try { media?.stop(); } catch {}
    await done;
    const blob = new Blob(r.chunks, { type: media?.mimeType || "audio/webm" });
    teardown(true);
    r.chunks = [];
    setStage("working");
    setProgress({ stage: "transcribe", percent: 0 });
    const ac = r.abort ?? new AbortController();
    r.abort = ac;
    try {
      const audio = await decodeTo16k(blob);
      const text = await transcribeOnDevice(audio, talk === "auto" ? null : WHISPER_LANG[talk], setProgress, ac.signal);
      releaseWhisper();
      review(text);
    } catch (e) {
      if ((e as Error)?.name === "AbortError") return;
      setStage("setup");
      setMsg(L(`Could not type out the recording: ${(e as Error)?.message ?? e}. Check the internet the first time (the speech model downloads once), or try Live.`, `No se pudo transcribir: ${(e as Error)?.message ?? e}. La primera vez se necesita internet (el modelo se descarga una vez), o prueba En vivo.`));
    }
  }

  function findSteps(text: string): Step[] {
    return findMeetingSteps(text, dateIn(0), lang).map((s, i) => ({ ...s, keep: true, key: Date.now() + i }));
  }
  function review(text: string) {
    const t = text.trim();
    setTranscript(t);
    setSummary(bullets(summarize(t)));
    setShowFull(false);
    setSteps(findSteps(t));
    setStage("review");
    if (!t) setMsg(L("Nothing was heard. Check the microphone, or type the notes in the box.", "No se escuchó nada. Revisa el micrófono, o escribe las notas en el recuadro."));
  }

  const kept = steps.filter((s) => s.keep && s.title.trim());
  const save = () => start(async () => {
    setMsg("");
    const r = await saveRecording({
      activityId, contactId, companyId, calendar, kind, startedAt: startedAt || new Date().toISOString(),
      headline: recordingHeadline(kind, minutes, kept.length, lang),
      summary: notesBlock(summary, kept, lang), transcript, steps: kept.map((s) => ({ title: s.title.trim(), date: s.date, time: s.time })),
    });
    if (r.error) { setMsg(r.error); return; }
    clearDraft(draftKey);
    setSavedTasks(r.tasks ?? 0);
    setStage("saved");
    router.refresh();
    onSaved?.();
  });

  const setStep = (key: number, patch: Partial<Step>) => setSteps((all) => all.map((s) => (s.key === key ? { ...s, ...patch } : s)));
  const chip = (on: boolean) => `rounded-full border px-3 py-1 text-xs font-medium ${on ? "border-brand-600 bg-brand-50 text-brand-700" : "border-line bg-white text-stone-600 hover:bg-stone-50"}`;

  return (
    <>
      <button type="button" onClick={show} className={className ?? "inline-flex items-center gap-1 rounded-lg border border-line bg-white px-3 py-2 text-sm font-medium hover:bg-stone-50"}>
        <Circle size={13} className="fill-red-600 text-red-600" /> {label ?? L("Record meeting", "Grabar reunión")}
      </button>
      {open && (
        <Modal onClose={close} onBack={() => { if (stage === "review") setOpen(false); else close(); }} className={stage === "review" ? "sm:max-w-3xl" : "sm:max-w-xl"}>
          <h2 className="text-lg font-semibold">{L("Record and take notes", "Grabar y tomar apuntes")}</h2>

          {stage === "setup" && (
            <div className="mt-3 space-y-4">
              {!activityId && (
                <div className="flex flex-wrap gap-1.5">
                  {(["meeting", "call", "visit"] as Kind[]).map((k) => (
                    <button key={k} type="button" className={chip(kind === k)} onClick={() => setKind(k)}>{{ meeting: L("Online meeting", "Reunión en línea"), call: L("Phone call", "Llamada telefónica"), visit: L("In person", "En persona") }[k]}</button>
                  ))}
                </div>
              )}
              <div>
                <p className="mb-1 text-xs font-medium text-muted">{L("How to type it out", "Cómo transcribir")}</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  <button type="button" onClick={() => setMode("private")} className={`rounded-xl border p-2.5 text-left ${mode === "private" ? "border-brand-600 bg-brand-50" : "border-line hover:bg-stone-50"}`}>
                    <span className="flex items-center gap-1 text-sm font-medium"><Lock size={13} /> {L("Private", "Privada")}</span>
                    <span className="block text-[11px] text-muted">{L("Types it out on this device as it goes, no time limit. Nothing leaves it. Best on a laptop.", "Transcribe en este dispositivo sobre la marcha, sin límite de tiempo. No sale nada. Ideal en la laptop.")}</span>
                  </button>
                  <button type="button" disabled={!liveOk} onClick={() => setMode("live")} className={`rounded-xl border p-2.5 text-left disabled:opacity-50 ${mode === "live" ? "border-brand-600 bg-brand-50" : "border-line hover:bg-stone-50"}`}>
                    <span className="flex items-center gap-1 text-sm font-medium"><Zap size={13} /> {L("Live", "En vivo")}</span>
                    <span className="block text-[11px] text-muted">{liveOk ? L("Types while you talk, using the browser's speech service. Best on a phone.", "Escribe mientras hablas, con el servicio de voz del navegador. Ideal en el celular.") : L("Not offered by this browser.", "No disponible en este navegador.")}</span>
                  </button>
                </div>
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs text-muted">{L("Language spoken", "Idioma hablado")}:</span>
                  {(["auto", "en", "it", "es"] as Talk[]).map((l) => <button key={l} type="button" className={chip(talk === l)} onClick={() => setTalk(l)}>{{ auto: L("Auto: EN · IT · ES", "Auto: ES · EN"), en: "English", it: "Español", es: "Español" }[l]}</button>)}
                </div>
                <p className="mt-1 text-[11px] text-muted">{mode === "live"
                  ? L("Live hears one language at a time. While recording, tap English or Español when the talk switches.", "En vivo escucha un idioma a la vez. Durante la grabación toca English o Español cuando cambie el idioma.")
                  : talk === "auto"
                    ? L("Hears English, Italian and Spanish and follows every switch by itself, at the next pause. Each switch is marked [EN] / [IT] / [ES] in the transcript.", "Reconoce inglés, italiano y español y sigue cada cambio solo, en la pausa siguiente. Cada cambio queda marcado [EN] / [IT] / [ES] en el texto.")
                    : L("Only this language. Pick Auto if the talk may switch.", "Solo este idioma. Elige Auto si puede cambiar el idioma.")}</p>
              </div>
              {mode === "private" && shareOk && (
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" className="mt-1" checked={withSound} onChange={(e) => setWithSound(e.target.checked)} />
                  <span>{L("Also record the meeting's sound (Teams, Meet, Zoom on this computer)", "Grabar también el audio de la reunión (Teams, Meet, Zoom en esta computadora)")}
                    <span className="block text-[11px] text-muted">{L("The browser asks what to share: pick the meeting's window or tab and turn on \"Share audio\". Headphones are fine.", "El navegador pregunta qué compartir: elige la ventana o pestaña de la reunión y activa \"Compartir audio\". Los audífonos están bien.")}</span>
                  </span>
                </label>
              )}
              {kind === "call" && <p className="rounded-lg bg-stone-50 p-2 text-xs text-stone-700">{L("Phone call: put the call on speaker, come back to this screen and tap Start. Phones don't let any app record the call line itself.", "Llamada: pon el altavoz, vuelve a esta pantalla y toca Iniciar. Los celulares no permiten a las apps grabar la línea.")}</p>}
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
                <p className="text-xs font-medium text-amber-900">{L("Ask first. Read this out:", "Pregunta primero. Lee en voz alta:")}</p>
                <p className="mt-1 text-sm text-amber-950">“{CONSENT_LINE[(talk === "auto" ? lang : talk) === "it" ? "it" : "en"]}”</p>
                <p className="mt-1 text-[11px] text-amber-800">{L("Florida, Illinois, California and several other states require everyone's OK. If they say no, don't record.", "Grabar a alguien sin su permiso no está bien. Si dicen que no, no grabes.")}</p>
              </div>
              {msg && <p className="text-xs text-red-700">{msg}</p>}
              <div className="flex justify-end gap-2">
                <Button type="button" variant="secondary" onClick={close}>{L("Cancel", "Cancelar")}</Button>
                <Button type="button" onClick={() => void begin()}><Mic size={15} className="mr-1 inline" />{L("They agreed, start", "Aceptaron, iniciar")}</Button>
              </div>
            </div>
          )}

          {stage === "recording" && (
            <div className="mt-3 space-y-3">
              {rec.current.quick && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
                  <p className="text-xs font-medium text-amber-900">{L("Read this out in the call first:", "Lee esto primero en la llamada:")}</p>
                  <p className="mt-1 text-sm text-amber-950">“{CONSENT_LINE[(talk === "auto" ? lang : talk) === "it" ? "it" : "en"]}”</p>
                  <p className="mt-1 text-[11px] text-amber-800">{L("If anyone says no, tap Discard below. It stops by itself when you close the meeting.", "Si alguien dice que no, toca Descartar abajo. Se detiene solo cuando cierras la reunión.")}</p>
                </div>
              )}
              <div className="flex items-center gap-2">
                <span className="h-3 w-3 animate-pulse rounded-full bg-red-600" />
                <span className="font-mono text-lg tabular-nums">{clock(secs)}</span>
                <span className="text-xs text-muted">{mode === "private" ? L("Recording. It types out as it goes.", "Grabando. Transcribe sobre la marcha.") : L("Listening and typing.", "Escucho y transcribo.")}</span>
              </div>
              {mode === "private" && (typed.dl >= 0 || typed.blocks > 0) && (
                <p className="text-xs text-muted">{typed.dl >= 0 ? L(`Getting the speech model ready (first time only): ${typed.dl}%`, `Preparando el modelo de voz (solo la primera vez): ${typed.dl}%`) : L(`Typed out so far: ${Math.round(typed.secs / 60)} min`, `Transcrito hasta ahora: ${Math.round(typed.secs / 60)} min`)}</p>
              )}
              {warn && <p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-900">{warn}</p>}
              {msg && <p className="text-xs text-red-700">{msg}</p>}
              {mode === "live" && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs text-muted">{L("Now speaking", "Ahora se habla")}:</span>
                  {(["en", "it", "es"] as Lang3[]).map((l) => <button key={l} type="button" className={chip(liveLang === l)} onClick={() => switchLive(l)}>{{ en: "English", it: "Español", es: "Español" }[l]}</button>)}
                </div>
              )}
              {mode === "live" && (
                <div className="max-h-60 overflow-auto rounded-lg border border-line bg-stone-50 p-2 text-sm whitespace-pre-wrap">
                  {transcript || live ? <>{transcript}{live && <span className="text-muted">{transcript ? "\n" : ""}{live}</span>}</> : <span className="text-muted">{L("Words appear here as people talk.", "Las palabras aparecen aquí mientras se habla.")}</span>}
                </div>
              )}
              <p className="text-[11px] text-muted">{L("No time limit. Keep this tab open (you can switch to the meeting); on a phone keep the screen on.", "Sin límite de tiempo. Mantén abierta esta pestaña (puedes pasar a la reunión); en el celular mantén la pantalla encendida.")}</p>
              <div className="flex justify-end gap-2">
                {rec.current.quick && <Button type="button" variant="secondary" onClick={close}>{L("Discard", "Descartar")}</Button>}
                <Button type="button" onClick={() => void finish()}><Square size={14} className="mr-1 inline" />{L("Stop", "Detener")}</Button>
              </div>
            </div>
          )}

          {stage === "working" && (progress || typed.total > 0) && (() => {
            // Typed as it went: only the blocks still waiting are left. Recorded first (old browsers): Whisper's own progress.
            const asWent = typed.total > 0;
            const pct = asWent ? Math.round((typed.blocks / Math.max(1, typed.total)) * 100) : progress!.stage === "done" ? 100 : progress!.percent;
            const dl = asWent ? typed.dl >= 0 : progress!.stage === "download";
            return (
              <div className="mt-4 space-y-3">
                <p className="text-sm">{dl ? L("Getting the speech model ready (first time only, about 1-2 minutes)…", "Preparando el modelo de voz (solo la primera vez, 1-2 minutos)…") : L("Typing out the last part of the conversation on this device…", "Transcribiendo la última parte de la conversación en este dispositivo…")}</p>
                <div className="h-2 overflow-hidden rounded-full bg-stone-100"><div className="h-full bg-brand-600 transition-all" style={{ width: `${Math.max(3, pct)}%` }} /></div>
                <p className="text-[11px] text-muted">{asWent ? L(`${typed.blocks} of ${typed.total} parts typed (about 5 minutes each). Most of a long call is already done by now.`, `${typed.blocks} de ${typed.total} partes transcritas (unos 5 minutos cada una). Gran parte de una llamada larga ya está lista.`) : L("A 30-minute meeting takes a few minutes. You can keep using the CRM in another tab.", "Una reunión de 30 minutos toma unos minutos. Puedes usar el CRM en otra pestaña.")}</p>
                <div className="flex justify-end"><Button type="button" variant="secondary" onClick={close}>{L("Cancel", "Cancelar")}</Button></div>
              </div>
            );
          })()}

          {stage === "review" && (
            <div className="mt-3 space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                <div>
                  <div className="flex items-center justify-between">
                    <label htmlFor="rec-sum" className="text-sm font-medium">{L("Summary", "Resumen")}</label>
                    <button type="button" onClick={() => { setSummary(bullets(summarize(transcript))); setSteps(findSteps(transcript)); }} className="inline-flex items-center gap-1 text-xs text-brand-700"><RefreshCw size={12} /> {L("Read again", "Revisar")}</button>
                  </div>
                  <Textarea id="rec-sum" rows={8} value={summary} maxLength={4000} onChange={(e) => setSummary(e.target.value)} placeholder={L("The key points. Type or fix them here.", "Los puntos clave. Escríbelos o corrígelos aquí.")} />
                  <p className="mt-1 text-[11px] text-muted">{L("Picked from what was said (key sentences, no AI). Fix or shorten before saving.", "Frases clave tomadas de lo dicho (sin IA). Corrige o acorta antes de guardar.")}</p>
                </div>
                <div>
                  <p className="text-sm font-medium">{L("Next steps for My day", "Próximos pasos para Mi día")}</p>
                  {!steps.length && <p className="mt-1 text-xs text-muted">{L("No promises or dates heard. Add a step if there is one.", "No se escucharon compromisos ni fechas. Agrega un paso si hace falta.")}</p>}
                  <ul className="mt-1.5 space-y-2">
                    {steps.map((s) => (
                      <li key={s.key} className={`rounded-lg border p-2 ${s.keep ? "border-line" : "border-dashed border-line opacity-60"}`}>
                        <div className="flex items-start gap-2">
                          <input type="checkbox" aria-label={L("Keep", "Mantener")} className="mt-2" checked={s.keep} onChange={(e) => setStep(s.key, { keep: e.target.checked })} />
                          <input value={s.title} maxLength={200} onChange={(e) => setStep(s.key, { title: e.target.value })} className="min-w-0 flex-1 rounded-md border border-line px-2 py-1.5 text-sm" />
                          <button type="button" aria-label={L("Remove", "Quitar")} onClick={() => setSteps((all) => all.filter((x) => x.key !== s.key))} className="mt-1.5 text-muted hover:text-red-700"><Trash2 size={14} /></button>
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 pl-6">
                          {STEP_CHIPS.map((c) => {
                            const d = chipDate(dateIn(0), c.days);
                            return <button key={c.key} type="button" onClick={() => setStep(s.key, { date: d, guessedDate: false })} className={chip(s.date === d)}>{lang === "it" ? c.it : c.en}</button>;
                          })}
                          <DateInput size="sm" value={s.date} future clearable={false} label={L("Pick a date", "Elige una fecha")} onChange={(v) => v && setStep(s.key, { date: v, guessedDate: false })} />
                          {s.time && <span className="text-xs text-muted">{s.time}</span>}
                          {s.guessedDate && <span className="text-xs text-amber-700">{L("no day said: pick one", "no se dijo un día: elige uno")}</span>}
                        </div>
                      </li>
                    ))}
                  </ul>
                  <button type="button" onClick={() => setSteps((all) => [...all, { title: "", date: chipDate(dateIn(0), 7), time: null, guessedDate: false, keep: true, key: Date.now() }])} className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-brand-700"><Plus size={12} /> {L("Add a step", "Agregar un paso")}</button>
                </div>
              </div>
              <div className="rounded-lg border border-line">
                <button type="button" onClick={() => setShowFull((v) => !v)} aria-expanded={showFull} className="flex w-full items-center justify-between px-3 py-2 text-left text-sm font-medium">
                  <span>{showFull ? L("Hide full transcript", "Ocultar transcripción completa") : L("Show full transcript", "Mostrar transcripción completa")} <span className="font-normal text-muted">· {transcript.split(/\s+/).filter(Boolean).length} {L("words", "palabras")}</span></span>
                  <ChevronDown size={16} className={`text-muted transition-transform ${showFull ? "rotate-180" : ""}`} />
                </button>
                {showFull && <div className="border-t border-line p-2"><Textarea id="rec-text" rows={10} value={transcript} maxLength={MAX_MEETING_NOTES - 6000} onChange={(e) => setTranscript(e.target.value)} /></div>}
              </div>
              <p className="text-[11px] text-muted">{L("Only the text is saved, on this account. The audio is thrown away.", "Solo se guarda el texto, en este cliente. El audio se elimina.")}</p>
              {msg && <p className="text-xs text-red-700">{msg}</p>}
              <div className="flex justify-end gap-2">
                <Button type="button" variant="secondary" onClick={close}>{L("Discard", "Descartar")}</Button>
                <Button type="button" onClick={save} disabled={pending || (!transcript.trim() && !summary.trim() && !kept.length)}>{pending ? L("Saving…", "Guardando…") : kept.length ? L(`Save + ${kept.length} task${kept.length === 1 ? "" : "s"}`, `Guardar + ${kept.length} tareas`) : L("Save", "Guardar")}</Button>
              </div>
            </div>
          )}

          {stage === "saved" && (
            <div className="mt-3 space-y-3">
              <p className="text-sm">{L("Saved on the account under Meeting notes: summary and next steps on top, full transcript folded underneath.", "Guardado en el cliente en Notas de reunión: resumen y próximos pasos arriba, transcripción completa abajo, cerrada.")}{savedTasks ? ` ${L(`${savedTasks} follow-up${savedTasks === 1 ? "" : "s"} added to My day.`, `${savedTasks} ${savedTasks === 1 ? "recontacto agregado" : "recontactos agregados"} a Mi día.`)}` : ""}</p>
              <div className="flex justify-end"><Button type="button" onClick={() => { setOpen(false); setStage("setup"); setTranscript(""); setSteps([]); }}>{L("Done", "Hecho")}</Button></div>
            </div>
          )}
        </Modal>
      )}
    </>
  );
}
