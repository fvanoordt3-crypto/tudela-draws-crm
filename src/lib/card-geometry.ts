/**
 * Straighten a photo of a business card before it is read, like the "document" mode of
 * Microsoft Lens, Adobe Scan or CamCard: find the card's four corners, then flatten it to a
 * straight rectangle (a card held at an angle, or tilted towards the phone, has a far edge that
 * looks shorter and lines of text that slope). Text that is straight and level reads far better.
 * When the card's edges can't be found for sure (white card on a white desk), the text's own
 * slope is measured instead and the photo is turned level.
 *
 * Pure pixel code (no browser APIs), so the test bench runs exactly what the phone runs.
 * Nothing leaves the phone.
 */
import type { Img } from "@/lib/card-image";

export type Pt = { x: number; y: number };
export interface Straightened { image: Img; how: "flattened" | "levelled" | "as-is"; corners?: Pt[]; angle?: number }

/* ---------- small helpers ---------- */

/** Shrink to at most `max` px on the long side (box average): RGB, 3 bytes a pixel. */
function shrinkRgb(im: Img, max: number): { rgb: Float32Array; w: number; h: number; s: number } {
  const s = Math.min(1, max / Math.max(im.width, im.height));
  const w = Math.max(1, Math.round(im.width * s)), h = Math.max(1, Math.round(im.height * s));
  const rgb = new Float32Array(w * h * 3);
  const cnt = new Float32Array(w * h);
  const d = im.data;
  for (let y = 0; y < im.height; y++) {
    const yy = Math.min(h - 1, Math.floor(y * s));
    for (let x = 0; x < im.width; x++) {
      const xx = Math.min(w - 1, Math.floor(x * s));
      const j = yy * w + xx, i = (y * im.width + x) * 4;
      rgb[j * 3] += d[i]; rgb[j * 3 + 1] += d[i + 1]; rgb[j * 3 + 2] += d[i + 2];
      cnt[j]++;
    }
  }
  for (let j = 0; j < w * h; j++) { const c = cnt[j] || 1; rgb[j * 3] /= c; rgb[j * 3 + 1] /= c; rgb[j * 3 + 2] /= c; }
  return { rgb, w, h, s };
}

function median(a: number[]): number {
  if (!a.length) return 0;
  const b = [...a].sort((p, q) => p - q);
  return b[Math.floor(b.length / 2)];
}

/** Otsu's threshold on values 0..255. */
function otsu(v: Float32Array): number {
  const hist = new Float64Array(256);
  for (let i = 0; i < v.length; i++) hist[Math.max(0, Math.min(255, Math.round(v[i])))]++;
  let sum = 0;
  for (let t = 0; t < 256; t++) sum += t * hist[t];
  let wB = 0, sumB = 0, best = 0, thr = 0;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = v.length - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) { best = between; thr = t; }
  }
  return thr;
}

/* ---------- finding the card ---------- */

/**
 * The card's four corners (top-left, top-right, bottom-right, bottom-left) in the photo's pixels,
 * or null when they can't be found for sure. The desk is learnt from the photo's outer ring; the
 * card is the large patch in the middle that looks different from it.
 */
export function findCardCorners(im: Img): Pt[] | null {
  const { rgb, w, h, s } = shrinkRgb(im, 360);
  if (w < 40 || h < 40) return null;
  // The desk's colour: the middle value of the outer ring (a card held a little large still
  // leaves most of the ring to the desk).
  const ring = Math.max(2, Math.round(Math.min(w, h) * 0.03));
  const rs: number[] = [], gs: number[] = [], bs: number[] = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (x >= ring && x < w - ring && y >= ring && y < h - ring) continue;
    const j = (y * w + x) * 3;
    rs.push(rgb[j]); gs.push(rgb[j + 1]); bs.push(rgb[j + 2]);
  }
  const br = median(rs), bg = median(gs), bb = median(bs);
  // How different each pixel looks from the desk, smoothed so the card's print doesn't make holes.
  const dist = new Float32Array(w * h);
  for (let j = 0; j < w * h; j++) dist[j] = Math.min(255, (Math.abs(rgb[j * 3] - br) + Math.abs(rgb[j * 3 + 1] - bg) + Math.abs(rgb[j * 3 + 2] - bb)) / 1.5);
  const sm = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let t = 0, n = 0;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const yy = y + dy, xx = x + dx;
      if (yy < 0 || yy >= h || xx < 0 || xx >= w) continue;
      t += dist[yy * w + xx]; n++;
    }
    sm[y * w + x] = t / n;
  }
  const thr = Math.max(28, otsu(sm));
  const mask = new Uint8Array(w * h);
  for (let j = 0; j < w * h; j++) mask[j] = sm[j] > thr ? 1 : 0;

  // The patch that holds the middle of the photo.
  const lab = new Int32Array(w * h).fill(-1);
  let seed = -1;
  const cx = Math.floor(w / 2), cy = Math.floor(h / 2);
  for (let r = 0; r < Math.min(w, h) * 0.2 && seed < 0; r++) {
    for (let dy = -r; dy <= r && seed < 0; dy++) for (let dx = -r; dx <= r; dx++) {
      const j = (cy + dy) * w + cx + dx;
      if (mask[j]) { seed = j; break; }
    }
  }
  if (seed < 0) return null;
  const stack = [seed];
  lab[seed] = 1;
  let area = 0;
  const xs: number[] = [], ys: number[] = [];
  while (stack.length) {
    const j = stack.pop()!;
    area++;
    const x = j % w, y = (j / w) | 0;
    let edge = false;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const xx = x + dx, yy = y + dy;
      if (xx < 0 || xx >= w || yy < 0 || yy >= h) { edge = true; continue; }
      const k = yy * w + xx;
      if (!mask[k]) { edge = true; continue; }
      if (lab[k] < 0) { lab[k] = 1; stack.push(k); }
    }
    if (edge) { xs.push(x); ys.push(y); }
  }
  // Too small or the whole photo: nothing to straighten.
  if (area < w * h * 0.18 || area > w * h * 0.97) return null;

  // First guess at the corners: the outline's points furthest towards each corner.
  const pts = xs.map((x, i) => ({ x, y: ys[i] }));
  const pick = (f: (p: Pt) => number) => pts.reduce((a, b) => (f(b) > f(a) ? b : a));
  let corners = [pick((p) => -p.x - p.y), pick((p) => p.x - p.y), pick((p) => p.x + p.y), pick((p) => -p.x + p.y)];

  // Then a straight line along each side through the outline's points (rounded corners and a
  // finger on the edge don't move it), and the corners where the lines meet.
  const lines: { a: number; b: number; c: number }[] = [];
  for (let k = 0; k < 4; k++) {
    const p = corners[k], q = corners[(k + 1) % 4];
    const len = Math.hypot(q.x - p.x, q.y - p.y);
    if (len < 10) return null;
    const nx = -(q.y - p.y) / len, ny = (q.x - p.x) / len;
    // Points near this side and between its corners (skip the 12% at each end: rounded corners).
    let near = pts.filter((t) => {
      const along = ((t.x - p.x) * (q.x - p.x) + (t.y - p.y) * (q.y - p.y)) / (len * len);
      return along > 0.12 && along < 0.88 && Math.abs((t.x - p.x) * nx + (t.y - p.y) * ny) < Math.max(4, len * 0.06);
    });
    if (near.length < len * 0.35) return null; // this side isn't a clean straight edge
    let line = fitLine(near);
    for (let it = 0; it < 2; it++) {
      const d = near.map((t) => Math.abs(line.a * t.x + line.b * t.y + line.c));
      const cut = Math.max(1.5, median(d) * 2.5);
      near = near.filter((_, i) => d[i] <= cut);
      line = fitLine(near);
    }
    lines.push(line);
  }
  const meet = (l: { a: number; b: number; c: number }, m: { a: number; b: number; c: number }): Pt | null => {
    const det = l.a * m.b - m.a * l.b;
    if (Math.abs(det) < 1e-6) return null;
    return { x: (l.b * m.c - m.b * l.c) / det, y: (m.a * l.c - l.a * m.c) / det };
  };
  const out: Pt[] = [];
  for (let k = 0; k < 4; k++) {
    const p = meet(lines[(k + 3) % 4], lines[k]);
    if (!p) return null;
    out.push(p);
  }
  corners = out;
  if (!plausibleCard(corners, w, h, area)) return null;
  return corners.map((p) => ({ x: Math.max(0, Math.min(im.width - 1, p.x / s)), y: Math.max(0, Math.min(im.height - 1, p.y / s)) }));
}

/** Least-squares straight line a·x + b·y + c = 0 (a² + b² = 1). */
function fitLine(p: Pt[]): { a: number; b: number; c: number } {
  let mx = 0, my = 0;
  for (const t of p) { mx += t.x; my += t.y; }
  mx /= p.length; my /= p.length;
  let sxx = 0, syy = 0, sxy = 0;
  for (const t of p) { const dx = t.x - mx, dy = t.y - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
  // Direction of the line = main axis of the points; normal is at right angles to it.
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const a = -Math.sin(th), b = Math.cos(th);
  return { a, b, c: -(a * mx + b * my) };
}

/** Do the four corners look like a card seen at an angle? Strict: a wrong guess would spoil the read. */
function plausibleCard(c: Pt[], w: number, h: number, area: number): boolean {
  for (const p of c) if (p.x < -w * 0.03 || p.x > w * 1.03 || p.y < -h * 0.03 || p.y > h * 1.03) return false;
  // Convex, with corners between 55 and 125 degrees.
  let sign = 0;
  for (let k = 0; k < 4; k++) {
    const a = c[(k + 3) % 4], b = c[k], d = c[(k + 1) % 4];
    const ux = a.x - b.x, uy = a.y - b.y, vx = d.x - b.x, vy = d.y - b.y;
    const cross = ux * vy - uy * vx;
    if (sign && Math.sign(cross) !== sign) return false;
    sign = Math.sign(cross);
    const ang = (Math.acos((ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy))) * 180) / Math.PI;
    if (ang < 55 || ang > 125) return false;
  }
  // Its area matches the patch found (not a shape cut by the photo's edge).
  let a2 = 0;
  for (let k = 0; k < 4; k++) a2 += c[k].x * c[(k + 1) % 4].y - c[(k + 1) % 4].x * c[k].y;
  const quad = Math.abs(a2) / 2;
  if (quad < area * 0.88 || quad > area * 1.18) return false;
  // Card-like shape: business cards are 1.4 to 2.0 times as wide as tall (either way up).
  const wd = (Math.hypot(c[1].x - c[0].x, c[1].y - c[0].y) + Math.hypot(c[2].x - c[3].x, c[2].y - c[3].y)) / 2;
  const ht = (Math.hypot(c[3].x - c[0].x, c[3].y - c[0].y) + Math.hypot(c[2].x - c[1].x, c[2].y - c[1].y)) / 2;
  const r = Math.max(wd, ht) / Math.max(1, Math.min(wd, ht));
  return r > 1.15 && r < 2.4;
}

/* ---------- flattening ---------- */

/** The 3x3 map that takes the output rectangle's corners to the four corners in the photo. */
function homography(dst: Pt[], src: Pt[]): number[] {
  // Solve for h (8 unknowns) with x' = (h0 x + h1 y + h2) / (h6 x + h7 y + 1) ...
  const A: number[][] = [], B: number[] = [];
  for (let k = 0; k < 4; k++) {
    const { x, y } = dst[k], { x: u, y: v } = src[k];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); B.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); B.push(v);
  }
  // Gaussian elimination.
  for (let i = 0; i < 8; i++) {
    let p = i;
    for (let r = i + 1; r < 8; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    [A[i], A[p]] = [A[p], A[i]]; [B[i], B[p]] = [B[p], B[i]];
    for (let r = 0; r < 8; r++) {
      if (r === i) continue;
      const f = A[r][i] / A[i][i];
      for (let c = i; c < 8; c++) A[r][c] -= f * A[i][c];
      B[r] -= f * B[i];
    }
  }
  return [...B.map((b, i) => b / A[i][i]), 1];
}

/** Flatten the card inside `corners` to a straight rectangle (bilinear sampling). */
export function flattenCard(im: Img, corners: Pt[], maxSide = 2400): Img {
  const [tl, tr, br, bl] = corners;
  let W = Math.max(Math.hypot(tr.x - tl.x, tr.y - tl.y), Math.hypot(br.x - bl.x, br.y - bl.y));
  let H = Math.max(Math.hypot(bl.x - tl.x, bl.y - tl.y), Math.hypot(br.x - tr.x, br.y - tr.y));
  const k = Math.min(1, maxSide / Math.max(W, H));
  W = Math.max(8, Math.round(W * k)); H = Math.max(8, Math.round(H * k));
  const m = homography([{ x: 0, y: 0 }, { x: W - 1, y: 0 }, { x: W - 1, y: H - 1 }, { x: 0, y: H - 1 }], corners);
  const out = new Uint8ClampedArray(W * H * 4);
  const sw = im.width, sh = im.height, d = im.data;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const z = m[6] * x + m[7] * y + m[8];
    const u = (m[0] * x + m[1] * y + m[2]) / z, v = (m[3] * x + m[4] * y + m[5]) / z;
    const x0 = Math.max(0, Math.min(sw - 2, Math.floor(u))), y0 = Math.max(0, Math.min(sh - 2, Math.floor(v)));
    const fx = Math.max(0, Math.min(1, u - x0)), fy = Math.max(0, Math.min(1, v - y0));
    const i00 = (y0 * sw + x0) * 4, i10 = i00 + 4, i01 = i00 + sw * 4, i11 = i01 + 4;
    const o = (y * W + x) * 4;
    for (let c = 0; c < 3; c++) {
      out[o + c] = (d[i00 + c] * (1 - fx) + d[i10 + c] * fx) * (1 - fy) + (d[i01 + c] * (1 - fx) + d[i11 + c] * fx) * fy;
    }
    out[o + 3] = 255;
  }
  return { data: out, width: W, height: H };
}

/* ---------- levelling by the text ---------- */

/**
 * The slope of the lines of text, in degrees (positive = text rises to the right... turned
 * clockwise on screen), from -12 to 12. Lines of text make the sharpest row-by-row ink pattern
 * when looked at along their own slope.
 */
export function textAngle(im: Img): number {
  const { rgb, w, h } = shrinkRgb(im, 700);
  const g = new Float32Array(w * h);
  for (let j = 0; j < w * h; j++) g[j] = (rgb[j * 3] * 299 + rgb[j * 3 + 1] * 587 + rgb[j * 3 + 2] * 114) / 1000;
  // Ink: clearly darker or lighter than its neighbourhood (works for dark cards too).
  const r = 12, W = w + 1;
  const ii = new Float64Array(W * (h + 1));
  for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += g[y * w + x]; ii[(y + 1) * W + x + 1] = ii[y * W + x + 1] + row; } }
  const ink: number[] = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1), y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    const mean = (ii[y1 * W + x1] - ii[y0 * W + x1] - ii[y1 * W + x0] + ii[y0 * W + x0]) / ((x1 - x0) * (y1 - y0));
    if (Math.abs(g[y * w + x] - mean) > 28) ink.push(x, y);
  }
  if (ink.length < 400) return 0;
  const score = (deg: number) => {
    const t = (deg * Math.PI) / 180, sn = Math.sin(t), cs = Math.cos(t);
    const off = w + h;
    const hist = new Float32Array(2 * (w + h) + 2);
    for (let i = 0; i < ink.length; i += 2) hist[Math.round(ink[i + 1] * cs - ink[i] * sn + off)]++;
    let s = 0;
    for (let i = 0; i < hist.length; i++) s += hist[i] * hist[i];
    return s;
  };
  let best = 0, bs = -1;
  for (let a = -12; a <= 12; a += 0.5) { const s = score(a); if (s > bs) { bs = s; best = a; } }
  let fine = best;
  for (let a = best - 0.5; a <= best + 0.5; a += 0.1) { const s = score(a); if (s > bs) { bs = s; fine = a; } }
  // Only turn when the slope is clearly better than level: evenly spaced lines can fool the
  // measure at a large angle, and a level photo must never be turned by mistake.
  if (bs < score(0) * 1.04) return 0;
  return Math.round(fine * 10) / 10;
}

/** Turn the photo by `deg` degrees about its middle (same size, edges filled with the nearest pixel). */
export function rotateBy(im: Img, deg: number): Img {
  const t = (deg * Math.PI) / 180, cs = Math.cos(t), sn = Math.sin(t);
  const { width: w, height: h, data: d } = im;
  const cx = (w - 1) / 2, cy = (h - 1) / 2;
  const out = new Uint8ClampedArray(d.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    // Where this output pixel comes from in the input.
    const dx = x - cx, dy = y - cy;
    const u = cs * dx - sn * dy + cx, v = sn * dx + cs * dy + cy;
    const x0 = Math.max(0, Math.min(w - 2, Math.floor(u))), y0 = Math.max(0, Math.min(h - 2, Math.floor(v)));
    const fx = Math.max(0, Math.min(1, u - x0)), fy = Math.max(0, Math.min(1, v - y0));
    const i00 = (y0 * w + x0) * 4, i10 = i00 + 4, i01 = i00 + w * 4, i11 = i01 + 4, o = (y * w + x) * 4;
    for (let c = 0; c < 3; c++) out[o + c] = (d[i00 + c] * (1 - fx) + d[i10 + c] * fx) * (1 - fy) + (d[i01 + c] * (1 - fx) + d[i11 + c] * fx) * fy;
    out[o + 3] = 255;
  }
  return { data: out, width: w, height: h };
}

/**
 * Straighten a card photo: flatten it when its four edges are found, else level the text.
 * Returns the photo untouched when it is already straight.
 */
export function straightenCard(im: Img): Straightened {
  const corners = findCardCorners(im);
  if (corners) {
    const flat = flattenCard(im, corners);
    // Portrait card? Keep as flattened (the reader turns quarter turns itself on chosen photos).
    const a = textAngle(flat);
    return { image: Math.abs(a) >= 0.6 ? rotateBy(flat, a) : flat, how: "flattened", corners, angle: a };
  }
  const a = textAngle(im);
  if (Math.abs(a) >= 0.6) return { image: rotateBy(im, a), how: "levelled", angle: a };
  return { image: im, how: "as-is", angle: a };
}
