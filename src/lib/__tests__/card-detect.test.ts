import { describe, expect, it } from "vitest";
import { cardReady, lookForCard, movement, glareShare } from "@/lib/card-detect";

const W = 200, H = 120, F = { x0: 30, y0: 18, x1: 170, y1: 102 };
/** A grey desk, optionally with a white card (and dark text lines) inside the frame. */
function scene(card: boolean, shrink = 0) {
  const g = new Uint8ClampedArray(W * H).fill(90);
  if (!card) return g;
  for (let y = F.y0 + 3 + shrink; y < F.y1 - 3 - shrink; y++) for (let x = F.x0 + 4 + shrink; x < F.x1 - 4 - shrink; x++) g[y * W + x] = 240;
  for (let line = 0; line < 4; line++) for (let x = F.x0 + 20; x < F.x0 + 90; x++) if (x % 4) for (let k = 0; k < 2; k++) g[(F.y0 + 22 + line * 12 + k) * W + x] = 30;
  return g;
}

describe("card detection", () => {
  it("sees nothing on an empty desk", () => {
    const l = lookForCard(scene(false), W, H, F);
    expect(l.sides).toBe(0);
    expect(cardReady(l, 0, 5000)).toBe(false);
  });
  it("finds a card in the frame, even held a little small", () => {
    for (const shrink of [0, 8]) {
      const l = lookForCard(scene(true, shrink), W, H, F);
      expect(l.sides).toBe(4);
      expect(cardReady(l, 1, 200)).toBe(true);
    }
  });
  it("waits while the phone moves", () => {
    const l = lookForCard(scene(true), W, H, F);
    expect(cardReady(l, 20, 0)).toBe(false);
    expect(movement(scene(false), scene(true))).toBeGreaterThan(20);
  });
});

describe("crispness", () => {
  /** Black text strokes on white, optionally smeared (out of focus). */
  const print = (smear: number) => {
    const w = 300, h = 120, g = new Float32Array(w * h).fill(235);
    for (let y = 30; y < 90; y++) for (let x = 20; x < 280; x++) if (((x / 6) | 0) % 2 && y % 20 < 12) g[y * w + x] = 25;
    for (let k = 0; k < smear; k++) {
      const c = g.slice();
      for (let i = w + 1; i < g.length - w - 1; i++) g[i] = (c[i - 1] + c[i + 1] + c[i - w] + c[i + w] + c[i] * 2) / 6;
    }
    return { g, w, h };
  };
  it("tells sharp print from a blurred one", async () => {
    const { crispness, CRISP_MIN } = await import("@/lib/card-detect");
    const sharp = print(0), soft = print(30);
    expect(crispness(sharp.g, sharp.w, sharp.h)).toBeGreaterThan(CRISP_MIN * 2);
    expect(crispness(soft.g, soft.w, soft.h)).toBeLessThan(CRISP_MIN);
  });
});

describe("glare on the card", () => {
  const frame = { x0: 10, y0: 10, x1: 190, y1: 110 };
  const card = (paper: number, spot: boolean) => {
    const g = new Uint8ClampedArray(200 * 120).fill(90);
    for (let y = 10; y < 110; y++) for (let x = 10; x < 190; x++) g[y * 200 + x] = (x + y) % 9 === 0 ? 40 : paper;
    if (spot) for (let y = 30; y < 50; y++) for (let x = 120; x < 160; x++) g[y * 200 + x] = 255;
    return g;
  };
  it("sees a bright reflection on a cream card", () => expect(glareShare(card(215, true), 200, 120, frame)).toBeGreaterThan(0));
  it("no glare on a plain card", () => expect(glareShare(card(215, false), 200, 120, frame)).toBe(0));
  it("a white card in bright light is not glare", () => expect(glareShare(card(252, false), 200, 120, frame)).toBe(0));
});
