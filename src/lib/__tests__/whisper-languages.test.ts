import { describe, expect, it } from "vitest";
import { joinParts, langsIn, pickModels, speechSegments, stripLangMarks, WHISPER_MODEL, WHISPER_MODEL_SMALL } from "@/lib/whisper";
import { findMeetingSteps, sentences } from "@/lib/meeting-steps";
import { cleanDictation } from "@/lib/dictation-clean";

const RATE = 16000;
/** Fake audio: "talk" = a loud 200 Hz tone with a little noise, "quiet" = room noise. */
function audio(plan: [("talk" | "quiet"), number][]): Float32Array {
  const total = plan.reduce((t, [, s]) => t + s, 0) * RATE;
  const out = new Float32Array(total);
  let o = 0, seed = 1;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
  for (const [k, s] of plan) {
    for (let i = 0; i < s * RATE; i++) out[o + i] = k === "talk" ? 0.3 * Math.sin((2 * Math.PI * 200 * i) / RATE) + 0.01 * rnd() : 0.002 * rnd();
    o += s * RATE;
  }
  return out;
}
const secs = (segs: [number, number][]) => segs.map(([a, b]) => [Math.round((a / RATE) * 10) / 10, Math.round((b / RATE) * 10) / 10]);

describe("speechSegments (Auto language: one language per stretch of speech)", () => {
  it("cuts at a turn-length pause, leaves silence out", () => {
    const s = speechSegments(audio([["quiet", 2], ["talk", 6], ["quiet", 1.5], ["talk", 5], ["quiet", 3]]));
    expect(s).toHaveLength(2);
    const [[a1, b1], [a2, b2]] = secs(s);
    expect(a1).toBeGreaterThanOrEqual(1.7); expect(a1).toBeLessThanOrEqual(2);
    expect(b1).toBeGreaterThan(8); expect(b1).toBeLessThan(9.5);
    expect(a2).toBeGreaterThanOrEqual(9.2); expect(b2).toBeLessThan(15);
  });
  it("keeps short breaths inside one stretch until it is long enough", () => {
    // 1 s of talk then a 0.4 s breath: too short to tell the language, stays together.
    const s = speechSegments(audio([["talk", 1], ["quiet", 0.4], ["talk", 4], ["quiet", 2]]));
    expect(s).toHaveLength(1);
  });
  it("never runs past Whisper's 30-second window", () => {
    const s = speechSegments(audio([["talk", 70]]));
    expect(s.length).toBeGreaterThanOrEqual(3);
    for (const [a, b] of s) expect((b - a) / RATE).toBeLessThanOrEqual(28.1);
    expect(s[0][0]).toBe(0);
    expect(s.at(-1)![1]).toBe(70 * RATE);
  });
  it("finds nothing in silence", () => {
    expect(speechSegments(audio([["quiet", 20]]))).toEqual([]);
  });
});

describe("joinParts / language marks", () => {
  it("one language: plain text, no marks", () => {
    expect(joinParts([{ lang: "it", text: "Allora," }, { lang: "it", text: " i prezzi." }])).toBe("Allora, i prezzi.");
  });
  it("switches: a new line with the language each time it changes", () => {
    const t = joinParts([
      { lang: "en", text: "Good morning." }, { lang: "en", text: "How are you?" },
      { lang: "it", text: "Allora, parliamo dei prezzi." },
      { lang: "es", text: "Te mando las muestras el viernes." },
      { lang: "en", text: "Great." },
    ]);
    expect(t).toBe("[EN] Good morning. How are you?\n[IT] Allora, parliamo dei prezzi.\n[ES] Te mando las muestras el viernes.\n[EN] Great.");
    expect(langsIn(t)).toEqual(["en", "it", "es"]);
    expect(stripLangMarks(t)).not.toMatch(/\[(EN|IT|ES)\]/);
  });
  it("a CRM note (no language) stays in place", () => {
    const t = joinParts([{ lang: "en", text: "Hi." }, { lang: null, text: "[a part could not be typed out here]" }, { lang: "it", text: "Ciao." }]);
    expect(t).toBe("[EN] Hi. [a part could not be typed out here]\n[IT] Ciao.");
  });
  it("marks never end up in sentences, summary or next steps", () => {
    expect(sentences("[EN] Good morning to you.\n[IT] Ti mando il listino venerdì.")).toEqual(["Good morning to you.", "Ti mando il listino venerdì."]);
  });
});

describe("model choice", () => {
  it("bigger model only on a laptop with WebGPU, base as fallback", () => {
    expect(pickModels(true, false)).toEqual([WHISPER_MODEL_SMALL, WHISPER_MODEL]);
    expect(pickModels(true, true)).toEqual([WHISPER_MODEL]);
    expect(pickModels(false, false)).toEqual([WHISPER_MODEL]);
  });
});

describe("Spanish next steps", () => {
  it("finds a Spanish promise with its weekday", () => {
    const steps = findMeetingSteps("[ES] Bueno, te mando las muestras el viernes.", "2026-12-16", "en");
    expect(steps).toHaveLength(1);
    expect(steps[0].title).toBe("Te mando las muestras el viernes.");
    expect(steps[0].date).toBe("2026-12-18");
    expect(steps[0].guessedDate).toBe(false);
  });
  it("le envío la cotización", () => {
    expect(findMeetingSteps("Le envío la cotización mañana sin falta.", "2026-12-16", "en")).toHaveLength(1);
  });
});

describe("Spanish dictation", () => {
  it("spoken punctuation", () => {
    expect(cleanDictation("hola coma te llamo mañana punto", { lang: "es" })).toBe("Hola, te llamo mañana.");
    expect(cleanDictation("punto de venta nuevo", { lang: "es" })).toBe("Punto de venta nuevo");
    expect(cleanDictation("mario arroba gmail punto com", { lang: "es", kind: "email" })).toBe("mario@gmail.com");
  });
});
