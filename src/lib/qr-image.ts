/**
 * Reading a QR code from pixels with the free reader (jsQR), with extra passes for hard pictures:
 * a dense contact-card code (vCard) in a grainy photo, a faded print, or white-on-dark codes.
 *  1. as is (dark-on-light and light-on-dark);
 *  2. contrast stretched to full black/white;
 *  3. a small median filter (removes speckle from dim show halls and phone screens);
 *  4. half size, averaged (smooths grain on big photos);
 *  5. small codes blown up 2x, then filtered.
 * Runs on the phone only; nothing is sent anywhere.
 */
import jsQR from "jsqr";

type Pixels = { data: Uint8ClampedArray; width: number; height: number };

const read = ({ data, width, height }: Pixels) => jsQR(data, width, height, { inversionAttempts: "attemptBoth" })?.data ?? null;

function gray({ data, width, height }: Pixels): Uint8ClampedArray {
  const g = new Uint8ClampedArray(width * height);
  for (let i = 0, j = 0; j < g.length; i += 4, j++) g[j] = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
  return g;
}
function toRgba(g: Uint8ClampedArray, width: number, height: number): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let j = 0, i = 0; j < g.length; j++, i += 4) { data[i] = data[i + 1] = data[i + 2] = g[j]; data[i + 3] = 255; }
  return { data, width, height };
}
function stretch(g: Uint8ClampedArray): Uint8ClampedArray {
  // 2nd and 98th percentile, so a few specks don't decide the range.
  const hist = new Uint32Array(256);
  for (const v of g) hist[v]++;
  const cut = g.length * 0.02;
  let lo = 0, hi = 255, acc = 0;
  for (; lo < 255 && (acc += hist[lo]) < cut; lo++);
  acc = 0;
  for (; hi > 0 && (acc += hist[hi]) < cut; hi--);
  if (hi - lo < 10) return g;
  const out = new Uint8ClampedArray(g.length);
  for (let i = 0; i < g.length; i++) out[i] = ((g[i] - lo) * 255) / (hi - lo);
  return out;
}
function median3(g: Uint8ClampedArray, w: number, h: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(g.length);
  const win = new Uint8Array(9);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let k = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const yy = Math.min(h - 1, Math.max(0, y + dy)), xx = Math.min(w - 1, Math.max(0, x + dx));
      win[k++] = g[yy * w + xx];
    }
    win.sort();
    out[y * w + x] = win[4];
  }
  return out;
}
function double(g: Uint8ClampedArray, w: number, h: number): Uint8ClampedArray {
  const W = w * 2, out = new Uint8ClampedArray(W * h * 2);
  for (let y = 0; y < h * 2; y++) for (let x = 0; x < W; x++) out[y * W + x] = g[(y >> 1) * w + (x >> 1)];
  return out;
}
function half(g: Uint8ClampedArray, w: number, h: number): { g: Uint8ClampedArray; w: number; h: number } {
  const W = w >> 1, H = h >> 1, out = new Uint8ClampedArray(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = 2 * y * w + 2 * x;
    out[y * W + x] = (g[i] + g[i + 1] + g[i + w] + g[i + w + 1]) >> 2;
  }
  return { g: out, w: W, h: H };
}

/** The text in the QR code, or null. `thorough` adds the slower clean-up passes (photos, files). */
export function decodeQr(px: Pixels, thorough = true): string | null {
  const first = read(px);
  if (first || !thorough) return first;
  const { width: w, height: h } = px;
  const s = stretch(gray(px));
  const passes: (() => Pixels)[] = [
    () => toRgba(s, w, h),
    () => toRgba(median3(s, w, h), w, h),
    () => { const m = median3(median3(s, w, h), w, h); return toRgba(m, w, h); },
    () => { const x = half(median3(s, w, h), w, h); return toRgba(x.g, x.w, x.h); },
    // A small, far-away code: blow it up first so the filter doesn't eat the squares.
    ...(w * h <= 1200 * 1200 ? [() => toRgba(median3(double(s, w, h), w * 2, h * 2), w * 2, h * 2)] : []),
  ];
  for (const p of passes) {
    const text = read(p());
    if (text) return text;
  }
  return null;
}

/**
 * Any code a badge or card can carry, with every reader we have, quickest first: jsQR as is
 * (most QR codes), then ZXing (PDF417, Data Matrix, Aztec, barcodes, damaged or tilted QR),
 * then jsQR's slower clean-ups (speckled, grainy pictures, where jsQR is strongest).
 */
export async function decodeCode(px: Pixels, thorough = true): Promise<string | null> {
  const quick = read(px);
  if (quick) return quick;
  const { zxingRead } = await import("@/lib/barcode-zxing");
  const z = await zxingRead(px, thorough);
  if (z) return z;
  return thorough ? decodeQr(px, true) : null;
}
