// Runs the real speech worker's code against a stand-in Whisper, to check the Auto-language steering:
// each stretch gets the language Whisper rates highest among EN / IT / ES, the language just heard gets
// a head start on unclear stretches, and the transcribe + no-timestamps tokens are forced after it.
import { describe, expect, it } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { WORKER_SRC } from "@/lib/whisper";

const LANG_ID: Record<string, number> = { "<|en|>": 10, "<|it|>": 11, "<|es|>": 12, "<|fr|>": 13 };
const MOCK = `
export const env = {};
export async function pipeline() {
  const gc = { lang_to_id: ${JSON.stringify(LANG_ID)}, task_to_id: { transcribe: 20, translate: 21 }, no_timestamps_token_id: 30, decoder_start_token_id: 1 };
  const asr = async () => ({ text: "fixed language text" });
  asr.processor = async (audio) => ({ input_features: audio });
  asr.model = { generation_config: gc, async generate({ input_features, decoder_input_ids, logits_processor }) {
    // The stand-in's "opinion" of the language is written into the first samples: [en, it, es, fr] scores.
    const ids = [...decoder_input_ids];
    for (let step = 0; step < 3; step++) {
      const data = new Float32Array(40);
      if (step === 0) { data[10] = input_features[0]; data[11] = input_features[1]; data[12] = input_features[2]; data[13] = input_features[3]; data[5] = 99; }
      else data[5] = 99; // the model would rather say something else; steering must win
      let logits = [{ data }];
      for (const p of logits_processor) logits = p([ids.map(BigInt)], logits) ?? logits;
      let best = 0; for (let k = 1; k < 40; k++) if (data[k] > data[best]) best = k;
      ids.push(best);
    }
    return ids;
  } };
  asr.tokenizer = { batch_decode: (ids) => ["lang=" + ids[1] + " task=" + ids[2] + " nots=" + ids[3]] };
  return asr;
}`;

async function runWorker(msg: Record<string, unknown>) {
  const dir = mkdtempSync(join(tmpdir(), "wk-"));
  writeFileSync(join(dir, "mock.mjs"), MOCK);
  const src = WORKER_SRC.replace(/import\("https:[^"]+"\)/, `import(${JSON.stringify(pathToFileURL(join(dir, "mock.mjs")).href)})`);
  const posted: Record<string, unknown>[] = [];
  const self = { postMessage: (m: Record<string, unknown>) => posted.push(m), onmessage: null as null | ((e: unknown) => Promise<void>) };
  writeFileSync(join(dir, "worker.mjs"), `export default function (self) {\n${src}\n}`);
  const mod = await import(/* @vite-ignore */ pathToFileURL(join(dir, "worker.mjs")).href);
  mod.default(self);
  await self.onmessage!({ data: msg });
  return posted;
}
const seg = (en: number, it: number, es: number, fr: number, secs = 5) => { const a = new Float32Array(16000 * secs); a.set([en, it, es, fr]); return a; };

describe("speech worker, Auto language", () => {
  it("picks each stretch's language among EN/IT/ES and forces transcribe", async () => {
    const out = await runWorker({ id: 1, segments: [seg(9, 1, 1, 0), seg(1, 9, 2, 0), seg(1, 2, 9, 0)], device: "wasm", f16: false, models: ["m"], language: null, langs: ["en", "it", "es"], prefer: null });
    const res = out.find((m) => m.type === "result") as { parts: { lang: string; text: string }[] };
    expect(res.parts.map((p) => p.lang)).toEqual(["en", "it", "es"]);
    expect(res.parts[1].text).toBe("lang=11 task=20 nots=30");
    expect(out.filter((m) => m.type === "segment")).toHaveLength(3);
  });
  it("never picks a language outside the three (French ranked highest -> best of EN/IT/ES)", async () => {
    const out = await runWorker({ id: 2, segments: [seg(1, 3, 2, 20)], device: "wasm", f16: false, models: ["m"], language: null, langs: ["en", "it", "es"], prefer: null });
    expect((out.at(-1) as { parts: { lang: string }[] }).parts[0].lang).toBe("it");
  });
  it("a close call stays in the language just spoken; a clear switch still switches", async () => {
    const out = await runWorker({ id: 3, segments: [seg(5, 5.5, 0, 0), seg(1, 9, 0, 0), seg(5.4, 5, 0, 0)], device: "wasm", f16: false, models: ["m"], language: null, langs: ["en", "it", "es"], prefer: "en" });
    expect((out.at(-1) as { parts: { lang: string }[] }).parts.map((p) => p.lang)).toEqual(["en", "it", "it"]);
  });
  it("short bits lean harder on the language just heard", async () => {
    const out = await runWorker({ id: 4, segments: [seg(1, 3.5, 0, 0, 1)], device: "wasm", f16: false, models: ["m"], language: null, langs: ["en", "it", "es"], prefer: "en" });
    expect((out.at(-1) as { parts: { lang: string }[] }).parts[0].lang).toBe("en");
  });
  it("a picked language types the block as before", async () => {
    const out = await runWorker({ id: 5, audio: new Float32Array(16000), device: "wasm", f16: false, models: ["m"], language: "italian" });
    expect(out.at(-1)).toEqual({ id: 5, type: "result", parts: [{ lang: null, text: "fixed language text" }] });
  });
});

describe("speech worker safety net", () => {
  it("falls back to the plain pipeline if steering throws", async () => {
    const posted: Record<string, unknown>[] = [];
    const dir = mkdtempSync(join(tmpdir(), "wk-"));
    writeFileSync(join(dir, "mock.mjs"), `export const env = {};
export async function pipeline() { const asr = async (a, o) => ({ text: "plain " + o.language }); asr.processor = async () => { throw new Error("no"); }; asr.model = { generation_config: { lang_to_id: {}, task_to_id: {} } }; return asr; }`);
    const src = WORKER_SRC.replace(/import\("https:[^"]+"\)/, `import(${JSON.stringify(pathToFileURL(join(dir, "mock.mjs")).href)})`);
    writeFileSync(join(dir, "worker.mjs"), `export default function (self) {\n${src}\n}`);
    const self = { postMessage: (m: Record<string, unknown>) => posted.push(m), onmessage: null as null | ((e: unknown) => Promise<void>) };
    (await import(/* @vite-ignore */ pathToFileURL(join(dir, "worker.mjs")).href)).default(self);
    await self.onmessage!({ data: { id: 9, segments: [new Float32Array(16000)], device: "wasm", models: ["m"], language: null, langs: ["en", "it", "es"], prefer: "it" } });
    expect(posted.at(-1)).toEqual({ id: 9, type: "result", parts: [{ lang: "it", text: "plain it" }] });
  });
});
