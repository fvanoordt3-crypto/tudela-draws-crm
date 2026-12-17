import { describe, expect, it } from "vitest";
import { findCardCorners, flattenCard, straightenCard, textAngle, rotateBy, type Pt } from "@/lib/card-geometry";
import type { Img } from "@/lib/card-image";

/** A card (light, with dark "text" bars) seen at an angle on a striped wooden desk. */
function scene(corners: Pt[], opts: { card?: number[]; desk?: "wood" | "white" } = {}): Img {
  const W = 1200, H = 760, data = new Uint8ClampedArray(W * H * 4);
  const card = opts.card ?? [250, 250, 248];
  const inside = (x: number, y: number) => {
    let s = 0;
    for (let k = 0; k < 4; k++) { const a = corners[k], b = corners[(k + 1) % 4]; const c = (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x); if (s && Math.sign(c) !== s) return false; s = Math.sign(c) || s; }
    return true;
  };
  // Map a point to card coordinates (u, v in 0..1) roughly, for the text bars (bilinear guess).
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    let c: number[];
    if (inside(x, y)) {
      c = card;
      // Text bars: rows parallel to the top edge.
      const [tl, tr] = corners;
      const ang = Math.atan2(tr.y - tl.y, tr.x - tl.x);
      const v = -(x - tl.x) * Math.sin(ang) + (y - tl.y) * Math.cos(ang);
      const u = (x - tl.x) * Math.cos(ang) + (y - tl.y) * Math.sin(ang);
      // Lines of "text" of different heights, lengths and gaps, like a real card.
      const rows = [[80, 112, 470], [132, 150, 330], [176, 194, 560], [236, 256, 290], [300, 316, 610], [372, 390, 410]];
      if (rows.some(([a, b, len]) => v > a && v < b && u > 60 && u < 60 + len) && Math.floor(u / 9) % 4 !== 0) c = [25, 25, 25];
    } else c = opts.desk === "white" ? [246, 246, 244] : (Math.floor(x / 8) % 2 ? [107, 74, 46] : [122, 86, 54]);
    data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; data[i + 3] = 255;
  }
  return { data, width: W, height: H };
}

const near = (a: Pt[], b: Pt[], tol: number) => a.every((p, k) => Math.hypot(p.x - b[k].x, p.y - b[k].y) < tol);

describe("finding and flattening a card in a photo", () => {
  it("finds the corners of a card turned and tilted on a wooden desk", () => {
    const c = [{ x: 150, y: 80 }, { x: 1080, y: 170 }, { x: 1050, y: 700 }, { x: 110, y: 610 }];
    const got = findCardCorners(scene(c));
    expect(got).not.toBeNull();
    expect(near(got!, c, 14)).toBe(true);
  });
  it("finds a dark card too", () => {
    const c = [{ x: 200, y: 120 }, { x: 1000, y: 100 }, { x: 1020, y: 640 }, { x: 180, y: 660 }];
    const got = findCardCorners(scene(c, { card: [20, 33, 61] }));
    expect(got).not.toBeNull();
    expect(near(got!, c, 14)).toBe(true);
  });
  it("gives up (no guess) on a white card on a white desk", () => {
    const c = [{ x: 150, y: 80 }, { x: 1080, y: 170 }, { x: 1050, y: 700 }, { x: 110, y: 610 }];
    expect(findCardCorners(scene(c, { desk: "white" }))).toBeNull();
  });
  it("flattens to a card-shaped rectangle", () => {
    const c = [{ x: 150, y: 80 }, { x: 1080, y: 170 }, { x: 1050, y: 700 }, { x: 110, y: 610 }];
    const flat = flattenCard(scene(c), c);
    expect(flat.width / flat.height).toBeGreaterThan(1.5);
    expect(flat.width / flat.height).toBeLessThan(2);
  });
  it("measures the slope of the text and levels it", () => {
    const c = [{ x: 100, y: 100 }, { x: 1100, y: 100 }, { x: 1100, y: 670 }, { x: 100, y: 670 }];
    const level = scene(c, { desk: "white" });
    expect(Math.abs(textAngle(level))).toBeLessThan(0.6);
    const turned = rotateBy(level, -5);
    expect(Math.abs(textAngle(turned) - 5)).toBeLessThan(0.8);
    const s = straightenCard(turned);
    expect(s.how).toBe("levelled");
  });
});
