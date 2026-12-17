// Whisper speech-to-text running inside the rep's own browser (transformers.js + ONNX), so the
// recording never leaves the laptop or phone and nothing is paid. The first use downloads the model
// once (~80-150 MB from Hugging Face's free CDN); the browser keeps it for next time.
// It runs in a background worker so the page stays usable while it types the meeting out.

const TRANSFORMERS_URL = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2";
/** Multilingual: English, Italian and Spanish in the same model. Used on phones and laptops without WebGPU. */
export const WHISPER_MODEL = "onnx-community/whisper-base";
/**
 * The bigger multilingual model (about 3x more accurate on Italian and Spanish, and much surer about which
 * language is spoken). Only where the laptop's graphics chip can run it (WebGPU); falls back to base.
 */
export const WHISPER_MODEL_SMALL = "onnx-community/whisper-small";
/** Audio is handed over in blocks this long, so the rep sees progress on a long meeting. */
const BLOCK_SECONDS = 300;

/** The languages the CRM listens for when set to Auto: what Tudela Draws's reps and customers speak in the US. */
export type SpokenLang = "en" | "it" | "es";
export const AUTO_LANGS: SpokenLang[] = ["en", "it", "es"];
const NAME_TO_CODE: Record<string, SpokenLang> = { english: "en", italian: "it", spanish: "es" };
/** One stretch of speech in one language. `lang` null = a note from the CRM, not speech. */
export interface SpokenPart { lang: SpokenLang | null; text: string }

export type WhisperProgress =
  | { stage: "download"; percent: number }
  | { stage: "transcribe"; percent: number }
  | { stage: "done" };

// The worker. With a language picked it types the block in that language. On Auto it takes the block one
// stretch of speech at a time (cut at pauses, see speechSegments) and lets Whisper itself say which of
// English / Italian / Spanish each stretch is, before typing it in that language: Whisper's own first
// guess, limited to those three, so a switch mid-meeting is followed at the next pause. The language just
// heard gets a small head start, so one unclear sentence doesn't flip the language back and forth.
export const WORKER_SRC = `
const pipes = {};
async function load(model, device, f16) {
  const key = model + "|" + device;
  if (pipes[key]) return pipes[key];
  const { pipeline, env } = await import(${JSON.stringify(TRANSFORMERS_URL)});
  env.allowLocalModels = false;
  const opts = device === "webgpu"
    ? { device: "webgpu", dtype: { encoder_model: f16 ? "fp16" : "fp32", decoder_model_merged: "q4" } }
    : { device: "wasm", dtype: "q8" };
  pipes[key] = await pipeline("automatic-speech-recognition", model, {
    ...opts,
    progress_callback: (p) => { if (p.status === "progress_total") self.postMessage({ type: "download", percent: p.progress }); },
  });
  return pipes[key];
}
async function loadAny(models, device, f16) {
  let last;
  for (const m of models) for (const d of device === "webgpu" ? ["webgpu", "wasm"] : ["wasm"]) {
    try { return await load(m, d, f16); } catch (err) { last = err; delete pipes[m + "|" + d]; }
  }
  throw last;
}
const JUNK = /^(thanks? (you )?for watching|sottotitoli( creati)? (a cura di|dalla comunit).*|subt[ií]tulos (realizados|por) .*|amara\\.org.*|\\[(music|musica|m[uú]sica|applause)\\]|\\.+)$/i;
async function segment(asr, audio, langs, prefer, bonus) {
  const gc = asr.model.generation_config;
  const ids = langs.map((c) => gc.lang_to_id["<|" + c + "|>"]);
  const task = gc.task_to_id.transcribe, nots = gc.no_timestamps_token_id;
  const pi = prefer ? langs.indexOf(prefer) : -1;
  let pick = 0, conf = 0;
  const steer = (inputIds, logits) => {
    for (let b = 0; b < inputIds.length; b++) {
      const n = inputIds[b].length, d = logits[b].data;
      if (n === 1) {
        const sc = ids.map((t, k) => d[t] + (k === pi ? bonus : 0));
        const top = Math.max(...sc), ex = sc.map((x) => Math.exp(x - top)), sum = ex.reduce((a, x) => a + x, 0);
        pick = sc.indexOf(top); conf = ex[pick] / sum;
        d.fill(-Infinity); d[ids[pick]] = 0;
      } else if (n === 2) { d.fill(-Infinity); d[task] = 0; }
      else if (n === 3 && nots != null) { d.fill(-Infinity); d[nots] = 0; }
    }
    return logits;
  };
  const inputs = await asr.processor(audio);
  const out = await asr.model.generate({ ...inputs, decoder_input_ids: [gc.decoder_start_token_id], logits_processor: [steer], max_new_tokens: 220 });
  const text = (asr.tokenizer.batch_decode(out, { skip_special_tokens: true })[0] || "").replace(/\\s+/g, " ").trim();
  return { lang: langs[pick], conf, text: JUNK.test(text) ? "" : text };
}
self.onmessage = async (e) => {
  const { id, audio, segments, device, f16, models, language, langs, prefer } = e.data;
  try {
    const asr = await loadAny(models, device, f16);
    if (language) {
      const out = await asr(audio, { chunk_length_s: 30, stride_length_s: 5, task: "transcribe", language });
      self.postMessage({ id, type: "result", parts: [{ lang: null, text: (Array.isArray(out) ? out.map((o) => o.text).join(" ") : out.text) || "" }] });
      return;
    }
    const parts = [];
    let last = prefer || null;
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      // Short bits ("sì", "ok") say little about the language: lean harder on the one just spoken.
      const bonus = seg.length < 16000 * 2.5 ? 3 : 1.2;
      let r;
      try { r = await segment(asr, seg, langs, last, bonus); }
      catch {
        // Safety net: if steering ever fails on this browser, type the stretch in the last language heard.
        const o = await asr(seg, { task: "transcribe", language: last || langs[0] });
        r = { lang: last || langs[0], conf: 0, text: ((Array.isArray(o) ? o[0] : o).text || "").trim() };
      }
      if (r.text) { parts.push({ lang: r.lang, text: r.text }); if (r.conf > 0.5 || !last) last = r.lang; }
      self.postMessage({ id, type: "segment", done: i + 1, total: segments.length });
    }
    self.postMessage({ id, type: "result", parts });
  } catch (err) {
    self.postMessage({ id, type: "error", message: String(err && err.message || err) });
  }
};`;

let worker: Worker | null = null;
function getWorker(): Worker {
  if (!worker) worker = new Worker(URL.createObjectURL(new Blob([WORKER_SRC], { type: "text/javascript" })), { type: "module" });
  return worker;
}

/** Frees the model's memory (it stays cached on disk for next time). */
export function releaseWhisper() {
  worker?.terminate();
  worker = null;
}

/** What the device can run: WebGPU (graphics chip) or plain WASM, and whether the chip does half-floats. */
let gpuInfo: Promise<{ webgpu: boolean; f16: boolean }> | null = null;
function gpu(): Promise<{ webgpu: boolean; f16: boolean }> {
  gpuInfo ??= (async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const g = (navigator as any).gpu;
    if (!g) return { webgpu: false, f16: false };
    try { const a = await g.requestAdapter(); return { webgpu: !!a, f16: !!a?.features?.has?.("shader-f16") }; } catch { return { webgpu: false, f16: false }; }
  })();
  return gpuInfo;
}
const isPhone = () => typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches;
/** Bigger model where the laptop's graphics chip can carry it; base otherwise (and as the fallback). */
export function pickModels(webgpu: boolean, phone: boolean): string[] {
  return webgpu && !phone ? [WHISPER_MODEL_SMALL, WHISPER_MODEL] : [WHISPER_MODEL];
}

/** The quietest 100 ms within 3 s of `target`, so a cut never splits a word. */
export function quietCut(audio: Float32Array, target: number, rate = 16000): number {
  const win = Math.round(rate * 0.1);
  let best = target, bestE = Infinity;
  for (let p = Math.max(0, target - 3 * rate); p + win <= Math.min(audio.length, target + 3 * rate); p += win) {
    let e = 0;
    for (let i = p; i < p + win; i++) e += audio[i] * audio[i];
    if (e < bestE) { bestE = e; best = p + Math.round(win / 2); }
  }
  return best;
}

/** Cut long audio into blocks, each ending at the quietest moment near the cut so no word is split. */
export function splitAudio(audio: Float32Array, rate = 16000, block = BLOCK_SECONDS): Float32Array[] {
  const size = block * rate;
  if (audio.length <= size * 1.2) return [audio];
  const out: Float32Array[] = [];
  let start = 0;
  while (audio.length - start > size * 1.2) {
    const best = quietCut(audio, start + size, rate);
    out.push(audio.subarray(start, best));
    start = best;
  }
  out.push(audio.subarray(start));
  return out;
}

/**
 * Turns the microphone's own rate (44.1 or 48 kHz) into Whisper's 16 kHz as the sound comes in,
 * averaging the samples that fall into each 16 kHz step (keeps speech clear, no hiss from folding).
 */
export function makeDownsampler(from: number, to = 16000): (x: Float32Array) => Float32Array {
  const r = from / to;
  let carry = new Float32Array(0);
  let pos = 0;
  return (x) => {
    const buf = new Float32Array(carry.length + x.length);
    buf.set(carry); buf.set(x, carry.length);
    const out = new Float32Array(Math.ceil(buf.length / r) + 1);
    let n = 0;
    for (;;) {
      const s = Math.floor(pos), e = Math.max(s + 1, Math.floor(pos + r));
      if (e > buf.length) break;
      let sum = 0;
      for (let i = s; i < e; i++) sum += buf[i];
      out[n++] = sum / (e - s);
      pos += r;
    }
    const cut = Math.min(Math.floor(pos), buf.length);
    carry = buf.slice(cut);
    pos -= cut;
    return out.subarray(0, n);
  };
}

/**
 * Gathers 16 kHz sound into ~5-minute blocks while the meeting goes on, each cut at a quiet moment.
 * A full block can be typed out straight away, so a 90-minute call never sits in memory whole and
 * most of it is already typed when Stop is tapped.
 */
export class BlockGatherer {
  private parts: Float32Array[] = [];
  private len = 0;
  constructor(private block = BLOCK_SECONDS, private rate = 16000) {}
  /** Adds sound; returns any block that is now complete. */
  push(x: Float32Array): Float32Array[] {
    if (x.length) { this.parts.push(x); this.len += x.length; }
    const size = this.block * this.rate;
    if (this.len < size + 3 * this.rate) return [];
    const all = this.join();
    const cut = quietCut(all, size, this.rate);
    this.parts = [all.slice(cut)];
    this.len = this.parts[0].length;
    return [all.slice(0, cut)];
  }
  /** What is left at Stop. */
  flush(): Float32Array | null {
    const all = this.join();
    this.parts = []; this.len = 0;
    return all.length >= this.rate / 2 ? all : null;
  }
  get seconds() { return this.len / this.rate; }
  private join(): Float32Array {
    if (this.parts.length === 1) return this.parts[0];
    const all = new Float32Array(this.len);
    let o = 0;
    for (const p of this.parts) { all.set(p, o); o += p.length; }
    return all;
  }
}

/**
 * Stretches of speech in a block, cut at pauses, for Auto language: each stretch gets its own language.
 * A stretch ends at a breath-length pause once it is long enough to tell the language (a turn change
 * usually is one), and never runs past Whisper's 30-second window. Silence is left out (it is where
 * Whisper makes up words), so a quiet stretch of a long call costs nothing.
 * Returns [start, end) sample positions.
 */
export function speechSegments(audio: Float32Array, rate = 16000, opts: { min?: number; max?: number } = {}): [number, number][] {
  const min = (opts.min ?? 2.5) * rate, max = (opts.max ?? 28) * rate;
  const win = Math.round(rate * 0.1);
  const n = Math.floor(audio.length / win);
  if (!n) return [];
  const rms = new Float32Array(n);
  for (let f = 0; f < n; f++) {
    let e = 0;
    for (let i = f * win; i < (f + 1) * win; i++) e += audio[i] * audio[i];
    rms[f] = Math.sqrt(e / win);
  }
  const sorted = Array.from(rms).sort((x, y) => x - y);
  const floor = sorted[Math.floor(n * 0.1)];
  const loud = sorted[Math.floor(n * 0.95)];
  // Speech: clearly above the room's own noise. A block that is all quiet has no speech.
  const thr = Math.min(Math.max(floor * 2.5, 0.003, (floor + loud) * 0.12), loud * 0.35);
  if (loud < 0.004) return [];
  const speech = Array.from(rms, (x) => x >= thr);
  const out: [number, number][] = [];
  let f = 0;
  while (f < n) {
    while (f < n && !speech[f]) f++;
    if (f >= n) break;
    const s = Math.max(0, f - 2); // a little lead-in so the first word isn't clipped
    let g = f, quiet = 0, cut = -1, voiced = 0;
    for (; g < n; g++) {
      if (speech[g]) { quiet = 0; voiced++; } else quiet++;
      const len = (g + 1 - s) * win;
      // End at a pause: 0.7 s once long enough to tell the language, 0.3 s once past 10 seconds.
      if ((quiet >= 7 && len - quiet * win >= min) || (quiet >= 3 && len >= 10 * rate)) { cut = g + 1 - Math.floor(quiet / 2); break; }
      if (quiet >= 15) { cut = g + 1 - quiet + 2; break; } // a long silence after a short word: close it
      if (len >= max) {
        // No pause for 28 s: cut at the quietest moment of the last 5 seconds.
        let best = g, bestE = Infinity;
        for (let h = Math.max(s + 1, g - 50); h <= g; h++) if (rms[h] < bestE) { bestE = rms[h]; best = h; }
        cut = best + 1;
        break;
      }
    }
    if (cut < 0) cut = n;
    if (voiced >= 3) out.push([s * win, Math.min(audio.length, cut * win)]);
    f = Math.max(cut, f + 1);
  }
  return out;
}

/**
 * The transcript from its parts. One language: plain text. Several: each switch starts a new line with
 * its language, e.g. "[EN] Good morning…" then "[IT] Allora, i prezzi…", so the rep sees who said what in
 * which language.
 */
export function joinParts(parts: SpokenPart[]): string {
  const langs = new Set(parts.filter((p) => p.lang && p.text.trim()).map((p) => p.lang));
  const tidy = (t: string) => t.replace(/\s+/g, " ").trim();
  if (langs.size <= 1) return tidy(parts.map((p) => p.text).filter((t) => t.trim()).join(" "));
  const lines: string[] = [];
  let cur: SpokenLang | null | undefined;
  for (const p of parts) {
    const t = tidy(p.text);
    if (!t) continue;
    if (p.lang && p.lang !== cur) { lines.push(`[${p.lang.toUpperCase()}] ${t}`); cur = p.lang; }
    else if (lines.length) lines[lines.length - 1] += ` ${t}`;
    else lines.push(t);
  }
  return lines.join("\n");
}
/** Takes the "[IT] " language marks out again (for the summary and next-step finder). */
export const stripLangMarks = (t: string) => t.replace(/(^|\n)\[(EN|IT|ES)\] /g, "$1");
/** Which languages a transcript holds, by its marks. */
export const langsIn = (t: string): SpokenLang[] => Array.from(new Set(Array.from(t.matchAll(/(?:^|\n)\[(EN|IT|ES)\] /g), (m) => m[1].toLowerCase() as SpokenLang)));

/**
 * Types out one block (16 kHz mono). `language` = "english" / "italian" / "spanish", or null for Auto
 * (English, Italian and Spanish, followed as they change). `prefer` = the language heard last, so a
 * meeting typed in blocks carries on in the same language. Download progress goes to `onDownload`.
 */
let seq = 0;
export async function transcribeParts(audio: Float32Array, language: string | null, onDownload: (percent: number) => void, signal?: AbortSignal, prefer?: SpokenLang | null, onSegment?: (done: number, total: number) => void): Promise<SpokenPart[]> {
  if (signal?.aborted) throw new DOMException("Stopped", "AbortError");
  const { webgpu, f16 } = await gpu();
  const device = webgpu ? "webgpu" : "wasm";
  const models = pickModels(webgpu, !!isPhone());
  const w = getWorker();
  const id = ++seq;
  const segments = language ? [] : speechSegments(audio).map(([a, b]) => audio.slice(a, b));
  if (!language && !segments.length) return [];
  const parts = await new Promise<SpokenPart[]>((resolve, reject) => {
    const onMsg = (e: MessageEvent) => {
      const d = e.data;
      if (d.type === "download") { onDownload(Math.round(d.percent)); return; }
      if (d.id !== id) return;
      if (d.type === "segment") { onSegment?.(d.done, d.total); return; }
      w.removeEventListener("message", onMsg);
      signal?.removeEventListener("abort", onAbort);
      if (d.type === "result") resolve(d.parts); else reject(new Error(d.message));
    };
    const onAbort = () => { w.removeEventListener("message", onMsg); releaseWhisper(); reject(new DOMException("Stopped", "AbortError")); };
    w.addEventListener("message", onMsg);
    signal?.addEventListener("abort", onAbort, { once: true });
    if (language) {
      const copy = audio.slice();
      w.postMessage({ id, audio: copy, device, f16, models, language }, [copy.buffer]);
    } else {
      w.postMessage({ id, segments, device, f16, models, language: null, langs: AUTO_LANGS, prefer: prefer ?? null }, segments.map((x) => x.buffer));
    }
  });
  const fixed = language ? NAME_TO_CODE[language] ?? null : null;
  return parts.map((p) => ({ lang: fixed ?? p.lang, text: p.text.replace(/\s+/g, " ").trim() })).filter((p) => p.text);
}

/** Types out one block as text (see transcribeParts). */
export async function transcribeBlock(audio: Float32Array, language: string | null, onDownload: (percent: number) => void, signal?: AbortSignal): Promise<string> {
  return joinParts(await transcribeParts(audio, language, onDownload, signal));
}

/**
 * Sound tap for the recording: an AudioWorklet that hands over the raw sound (mixed to mono) in
 * small pieces. Runs off the page's main thread, keeps going when the tab is in the background.
 */
export const TAP_WORKLET = `
class Tap extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(16384); this.n = 0;
    this.port.onmessage = () => { this.port.postMessage(this.buf.slice(0, this.n)); this.n = 0; }; }
  process(inputs) {
    const ch = inputs[0];
    if (ch && ch.length) {
      const a = ch[0], b = ch[1];
      for (let i = 0; i < a.length; i++) {
        this.buf[this.n++] = b ? (a[i] + b[i]) / 2 : a[i];
        if (this.n === this.buf.length) { this.port.postMessage(this.buf, [this.buf.buffer]); this.buf = new Float32Array(16384); this.n = 0; }
      }
    }
    return true;
  }
}
registerProcessor("tudela-tap", Tap);`;

/**
 * Types out 16 kHz mono audio. `language` is "english" / "italian" / "spanish", or null for Auto
 * (English, Italian and Spanish, switches followed). Calls `onProgress` while the model downloads
 * (first time only) and as each block is done.
 */
export async function transcribeOnDevice(audio: Float32Array, language: string | null, onProgress: (p: WhisperProgress) => void, signal?: AbortSignal): Promise<string> {
  const blocks = splitAudio(audio);
  const parts: SpokenPart[] = [];
  for (let i = 0; i < blocks.length; i++) {
    onProgress({ stage: "transcribe", percent: Math.round((i / blocks.length) * 100) });
    const prefer = [...parts].reverse().find((p) => p.lang)?.lang ?? null;
    parts.push(...await transcribeParts(blocks[i], language, (percent) => onProgress({ stage: "download", percent }), signal, prefer,
      (d, t) => onProgress({ stage: "transcribe", percent: Math.round(((i + d / t) / blocks.length) * 100) })));
  }
  onProgress({ stage: "done" });
  return joinParts(parts);
}

/** Any recording (webm, mp4, wav) -> 16 kHz mono samples, the way Whisper wants it. */
export async function decodeTo16k(blob: Blob): Promise<Float32Array> {
  const buf = await blob.arrayBuffer();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const AC: typeof AudioContext = window.AudioContext ?? (window as any).webkitAudioContext;
  const ctx = new AC({ sampleRate: 16000 });
  try {
    const decoded = await ctx.decodeAudioData(buf);
    if (decoded.numberOfChannels === 1) return decoded.getChannelData(0).slice();
    const a = decoded.getChannelData(0), b = decoded.getChannelData(1);
    const mono = new Float32Array(a.length);
    for (let i = 0; i < a.length; i++) mono[i] = (a[i] + b[i]) / 2;
    return mono;
  } finally {
    ctx.close().catch(() => {});
  }
}
