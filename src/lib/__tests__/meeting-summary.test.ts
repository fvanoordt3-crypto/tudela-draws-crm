import { describe, expect, it } from "vitest";
import { appendRecording, chipDate, joinNotes, notesBlock, splitNotes, summarize, summarySize, TRANSCRIPT_MARK } from "@/lib/meeting-summary";
import { BlockGatherer, makeDownsampler } from "@/lib/whisper";

const call = [
  "Hi Lucia, thanks for making time today.",
  "So the weather in New York has been terrible this week.",
  "Your stores sold through the antipasto trays faster than we planned for the holiday season.",
  "For January we would like to reorder about forty cases of the antipasto trays for twelve stores.",
  "The price on the antipasto trays went up two percent with the new freight costs.",
  "My kids are on holiday next week so things are quiet.",
  "Our buyer Marco has to approve any new listing before the spring reset.",
  "Can you send me the new price list and two samples of the bresaola by Friday?",
  "Sure, I will send the price list and the samples by Friday.",
  "OK great, talk soon.",
].join(" ");

describe("meeting summary", () => {
  it("picks the sentences about the business, in the order they were said", () => {
    const s = summarize(call, 3);
    expect(s).toHaveLength(3);
    expect(s.join(" ")).toMatch(/antipasto/);
    expect(s.join(" ")).not.toMatch(/weather|kids/);
    const order = s.map((x) => call.indexOf(x));
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("sizes the summary to the meeting: 3 to 7 sentences", () => {
    expect(summarySize(2)).toBe(2);
    expect(summarySize(10)).toBe(3);
    expect(summarySize(50)).toBe(5);
    expect(summarySize(900)).toBe(7);
  });

  it("an hour-long transcript still gives a short summary, quickly", () => {
    const long = Array.from({ length: 1200 }, (_, i) => `Sentence number ${i} talks about the order of ${i % 7} cases and the price list.`).join(" ");
    const t0 = Date.now();
    expect(summarize(long).length).toBeLessThanOrEqual(7);
    expect(Date.now() - t0).toBeLessThan(2000);
  });

  it("saves summary and next steps first, the transcript folded under them", () => {
    const block = notesBlock("• Reorder 40 cases", [{ title: "Send price list", date: "2026-12-18" }], "en");
    expect(block).toBe("Summary\n• Reorder 40 cases\n\nNext steps\n• Send price list (Fri, Dec 18)");
    const saved = joinNotes(block, "full words");
    expect(splitNotes(saved)).toEqual({ notes: block, transcript: "full words" });
    expect(splitNotes("just typed notes")).toEqual({ notes: "just typed notes", transcript: "" });
    expect(joinNotes("notes", "  ")).toBe("notes");
  });

  it("a second recording on the same meeting keeps both", () => {
    const first = joinNotes("Summary\n• one", "first call");
    const both = appendRecording(first, "Summary\n• two", "second call");
    const p = splitNotes(both);
    expect(p.notes).toBe("Summary\n• one\n\nSummary\n• two");
    expect(p.transcript).toContain("first call");
    expect(p.transcript).toContain("second call");
    expect(both.split(TRANSCRIPT_MARK)).toHaveLength(2);
  });

  it("date chips: tomorrow, weeks and a calendar month, never a weekend", () => {
    expect(chipDate("2026-12-15", 1)).toBe("2026-12-16");
    expect(chipDate("2026-12-15", 7)).toBe("2026-12-22");
    expect(chipDate("2026-12-15", 14)).toBe("2026-12-29");
    expect(chipDate("2026-12-15", 0)).toBe("2027-01-15");
    expect(chipDate("2027-01-31", 0)).toBe("2027-03-01"); // 28 Feb 2027 is a Sunday -> Monday
  });
});

describe("long recordings", () => {
  it("48 kHz sound becomes 16 kHz, piece by piece, without losing samples", () => {
    const down = makeDownsampler(48000);
    let n = 0;
    for (let i = 0; i < 100; i++) n += down(new Float32Array(16384).fill(0.5)).length;
    expect(Math.abs(n - (100 * 16384) / 3)).toBeLessThanOrEqual(1);
    const down44 = makeDownsampler(44100);
    let m = 0;
    for (let i = 0; i < 50; i++) m += down44(new Float32Array(16384)).length;
    expect(Math.abs(m - (50 * 16384 * 16000) / 44100)).toBeLessThanOrEqual(2);
  });

  it("90 minutes come out as ~5-minute blocks, nothing lost", () => {
    const g = new BlockGatherer();
    const rate = 16000, piece = rate; // 1 s at a time
    const blocks: Float32Array[] = [];
    for (let s = 0; s < 90 * 60; s++) {
      const x = new Float32Array(piece);
      for (let i = 0; i < piece; i++) x[i] = Math.sin((s * piece + i) / 50) * (s % 7 === 0 && i < 4000 ? 0 : 0.3);
      blocks.push(...g.push(x));
    }
    const rest = g.flush();
    if (rest) blocks.push(rest);
    const total = blocks.reduce((t, b) => t + b.length, 0);
    expect(total).toBe(90 * 60 * rate);
    expect(blocks.length).toBeGreaterThanOrEqual(17);
    expect(blocks.length).toBeLessThanOrEqual(19);
    for (const b of blocks.slice(0, -1)) expect(Math.abs(b.length / rate - 300)).toBeLessThanOrEqual(3.1);
  });
});
