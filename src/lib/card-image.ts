/**
 * Clean up a phone photo of a business card before the text reader sees it.
 * Pure pixel code (no browser APIs), so the same steps run on the phone and in
 * the test bench that checks them against hundreds of cards.
 *
 * What it fixes, in the order that mattered most in testing:
 * - Small or far-away photos: upscaled so letters are big enough to read.
 * - Dark cards and coloured bands (white text on black, gold on green): any
 *   area with a dark background is flipped to dark-on-light, area by area.
 * - Grey or faded print and uneven light: contrast is stretched locally.
 */

export interface Img { data: Uint8ClampedArray; width: number; height: number }
export interface Candidate { label: string; image: Img }

/** Luminance 0..255, one byte per pixel. */
function gray(im: Img): Uint8Array {
  const out = new Uint8Array(im.width * im.height);
  const d = im.data;
  for (let i = 0, j = 0; j < out.length; i += 4, j++) out[j] = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;
  return out;
}

/** Bilinear resize of a grey image. */
function resize(src: Uint8Array, w: number, h: number, nw: number, nh: number): Uint8Array {
  const out = new Uint8Array(nw * nh);
  const sx = (w - 1) / Math.max(1, nw - 1), sy = (h - 1) / Math.max(1, nh - 1);
  for (let y = 0; y < nh; y++) {
    const fy = y * sy, y0 = Math.floor(fy), y1 = Math.min(h - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < nw; x++) {
      const fx = x * sx, x0 = Math.floor(fx), x1 = Math.min(w - 1, x0 + 1), tx = fx - x0;
      const a = src[y0 * w + x0], b = src[y0 * w + x1], c = src[y1 * w + x0], e = src[y1 * w + x1];
      out[y * nw + x] = (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + e * tx) * ty;
    }
  }
  return out;
}

/** Box mean over a (2r+1)² window, using an integral image. */
function boxMean(src: Uint8Array | Float32Array, w: number, h: number, r: number, square = false): Float32Array {
  const W = w + 1;
  const ii = new Float64Array(W * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      const v = src[y * w + x];
      row += square ? v * v : v;
      ii[(y + 1) * W + x + 1] = ii[y * W + x + 1] + row;
    }
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      const s = ii[y1 * W + x1] - ii[y0 * W + x1] - ii[y1 * W + x0] + ii[y0 * W + x0];
      out[y * w + x] = s / ((y1 - y0) * (x1 - x0));
    }
  }
  return out;
}

function percentile(src: Uint8Array, p: number): number {
  const hist = new Uint32Array(256);
  for (let i = 0; i < src.length; i += 3) hist[src[i]]++;
  const total = Math.ceil(src.length / 3);
  let acc = 0;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= total * p) return v; }
  return 255;
}

function toImg(g: Uint8Array, w: number, h: number): Img {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let j = 0, i = 0; j < g.length; j++, i += 4) { data[i] = data[i + 1] = data[i + 2] = g[j]; data[i + 3] = 255; }
  return { data, width: w, height: h };
}

/** Stretch so the darkest 1% is black and the lightest 1% is white. */
function stretch(g: Uint8Array): Uint8Array {
  const lo = percentile(g, 0.01), hi = percentile(g, 0.99);
  const k = 255 / Math.max(24, hi - lo);
  const out = new Uint8Array(g.length);
  for (let i = 0; i < g.length; i++) out[i] = Math.max(0, Math.min(255, (g[i] - lo) * k));
  return out;
}

/**
 * Flip dark-background areas to light, then even out the light: each pixel is
 * compared with its neighbourhood, so text on a dark band, a shadowed corner or
 * faded grey print all come out as dark text on white.
 */
function localNormalize(g: Uint8Array, w: number, h: number): Uint8Array {
  const r = Math.max(8, Math.round(Math.min(w, h) / 14)); // a bit larger than a line of text
  // The background is what most of the window looks like: its median is close
  // to the mean on text areas, so the mean of a blurred copy is a good guess.
  const mean = boxMean(g, w, h, r);
  const mean2 = boxMean(g, w, h, r, true);
  const out = new Uint8Array(g.length);
  for (let i = 0; i < g.length; i++) {
    const m = mean[i];
    const sd = Math.sqrt(Math.max(0, mean2[i] - m * m));
    const dark = m < 110; // dark background: text is lighter than its surroundings
    let v = dark ? 255 - g[i] : g[i];
    const mm = dark ? 255 - m : m;
    // Push the background to white and anything clearly darker towards black.
    const s = Math.max(14, sd);
    v = 235 + ((v - mm) / s) * 70;
    out[i] = v < 0 ? 0 : v > 255 ? 255 : v;
  }
  return out;
}

/** Black and white: below the local average is ink. */
function binarize(g: Uint8Array, w: number, h: number): Uint8Array {
  const r = Math.max(10, Math.round(Math.min(w, h) / 20));
  const mean = boxMean(g, w, h, r);
  const out = new Uint8Array(g.length);
  for (let i = 0; i < g.length; i++) out[i] = g[i] < mean[i] - 12 ? 0 : 255;
  return out;
}

/** Unsharp mask, for slightly blurred photos. */
function sharpen(g: Uint8Array, w: number, h: number): Uint8Array {
  const blur = boxMean(g, w, h, 2);
  const out = new Uint8Array(g.length);
  for (let i = 0; i < g.length; i++) { const v = g[i] + 1.2 * (g[i] - blur[i]); out[i] = v < 0 ? 0 : v > 255 ? 255 : v; }
  return out;
}

/** Long side the reader works best at for a card that fills the photo. */
const TARGET = 2000;

/**
 * Up to two cleaned versions of the photo. The reader runs on each and the
 * one it reads most confidently wins (see pickBest).
 */
export function prepareCard(im: Img, variants: string[] = ["local", "plain"], target = TARGET): Candidate[] {
  let g = gray(im);
  let w = im.width, h = im.height;
  const scale = target / Math.max(w, h);
  if (scale > 1.15 || scale < 0.85) {
    const s = Math.min(3, scale);
    const nw = Math.round(w * s), nh = Math.round(h * s);
    g = resize(g, w, h, nw, nh);
    w = nw; h = nh;
  }
  const plain = stretch(g);
  // Mostly dark photo (dark card): flip the whole thing for the plain version too.
  const mid = percentile(plain, 0.5);
  const flat = mid < 110 ? plain.map((v) => 255 - v) : plain;
  const make: Record<string, () => Uint8Array> = {
    local: () => localNormalize(g, w, h),
    plain: () => flat as Uint8Array,
    binary: () => binarize(localNormalize(g, w, h), w, h),
    sharp: () => sharpen(flat as Uint8Array, w, h),
  };
  return variants.filter((v) => make[v]).map((v) => ({ label: v, image: toImg(make[v](), w, h) }));
}

export interface Reading { label: string; text: string; conf: number }

/** How much card-like information a reading holds: emails, phones, words. */
export function readingScore(r: { text: string; conf: number }): number {
  const t = r.text;
  const email = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(t) ? 12 : 0;
  // US numbers and international ones ("+34 612 345 678", "0521 123456").
  const phones = Math.min(2, (t.match(/\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}|(?:\+|\b0)\d{1,4}(?:[\s.-]?\d{2,4}){2,4}/g) ?? []).length) * 6;
  // Accented letters (é, ñ, ü, ç) are letters, not specks.
  const words = (t.match(/\p{L}{3,}/gu) ?? []).length;
  const junk = (t.match(/[^\p{L}\p{N}\s@.,:;()&'’+\-/|#_]/gu) ?? []).length;
  return r.conf + email + phones + Math.min(words, 25) * 0.4 - junk * 0.8;
}

export function pickBest<T extends { text: string; conf: number }>(readings: T[]): T {
  return readings.reduce((a, b) => (readingScore(b) > readingScore(a) ? b : a));
}

interface OcrWord { text: string; confidence: number; bbox: { x0: number; y0: number; x1: number; y1: number } }
interface OcrBlock { paragraphs?: { lines?: { words?: OcrWord[] }[] }[] }

/**
 * Rebuild the text from the reader's word positions. Cards often have two
 * columns (name on the left, phone on the right) that the reader joins into
 * one line; a wide gap between two words means they belong to different
 * columns, so they go on separate lines. Also returns the words the reader was
 * unsure of, so the fields that contain them can be flagged for a check.
 */
export interface Box { x0: number; y0: number; x1: number; y1: number }

export function textFromBlocks(blocks: OcrBlock[] | null | undefined): { text: string; weak: string[]; box: Box | null } | null {
  if (!blocks?.length) return null;
  const lines: string[] = [];
  const weak: string[] = [];
  let box: Box | null = null;
  for (const b of blocks) for (const p of b.paragraphs ?? []) for (const l of p.lines ?? []) {
    const words = (l.words ?? []).filter((w) => w.text.trim());
    if (!words.length) continue;
    const heights = words.map((w) => w.bbox.y1 - w.bbox.y0).sort((a, b) => a - b);
    const lh = heights[Math.floor(heights.length / 2)] || 20;
    let cur: string[] = [];
    words.forEach((w, k) => {
      if (k > 0 && w.bbox.x0 - words[k - 1].bbox.x1 > lh * 1.6) { lines.push(cur.join(" ")); cur = []; }
      cur.push(w.text);
      if (w.confidence < 75) weak.push(w.text);
      // Where the readable text is: used to zoom in on a card photographed from far away.
      if (w.confidence >= 60 && w.text.replace(/[^A-Za-z0-9]/g, "").length >= 2) {
        box = box ? { x0: Math.min(box.x0, w.bbox.x0), y0: Math.min(box.y0, w.bbox.y0), x1: Math.max(box.x1, w.bbox.x1), y1: Math.max(box.y1, w.bbox.y1) } : { ...w.bbox };
      }
    });
    lines.push(cur.join(" "));
  }
  return { text: lines.join("\n"), weak, box };
}

/**
 * The card was photographed from far away when its text fills only a small part
 * of the photo. Cut the photo down to the text (plus a margin), so the next
 * reading sees bigger letters. `box` is in the coordinates of an image of size
 * fromW x fromH (the cleaned-up copy the reader saw). Returns null when the text
 * already fills most of the photo.
 */
export function cropToText(src: Img, box: Box | null, fromW: number, fromH: number): Img | null {
  if (!box) return null;
  const fx = src.width / fromW, fy = src.height / fromH;
  const bw = (box.x1 - box.x0) * fx, bh = (box.y1 - box.y0) * fy;
  if (bw * bh > src.width * src.height * 0.45 || bw < 40 || bh < 20) return null;
  const pad = Math.max(bw, bh) * 0.08;
  const x0 = Math.max(0, Math.floor(box.x0 * fx - pad)), y0 = Math.max(0, Math.floor(box.y0 * fy - pad));
  const x1 = Math.min(src.width, Math.ceil(box.x1 * fx + pad)), y1 = Math.min(src.height, Math.ceil(box.y1 * fy + pad));
  const w = x1 - x0, h = y1 - y0;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) data.set(src.data.subarray(((y0 + y) * src.width + x0) * 4, ((y0 + y) * src.width + x1) * 4), y * w * 4);
  return { data, width: w, height: h };
}

/** Turn the photo a quarter turn: dir 1 = clockwise, -1 = anticlockwise. */
export function rotate90(im: Img, dir: 1 | -1): Img {
  const { width: w, height: h, data } = im;
  const out = new Uint8ClampedArray(data.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const nx = dir === 1 ? h - 1 - y : y;
    const ny = dir === 1 ? x : w - 1 - x;
    const s = (y * w + x) * 4, d = (ny * h + nx) * 4;
    out[d] = data[s]; out[d + 1] = data[s + 1]; out[d + 2] = data[s + 2]; out[d + 3] = data[s + 3];
  }
  return { data: out, width: h, height: w };
}
