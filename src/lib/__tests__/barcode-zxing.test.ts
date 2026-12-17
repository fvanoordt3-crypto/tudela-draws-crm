/**
 * Show badges and harder QR pictures: the ZXing reader (zxing-wasm) against the small reader (jsQR).
 * Codes are made with ZXing's own writer, drawn small, faded, speckled, blurred and turned.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { setZxingWasm, zxingRead } from "@/lib/barcode-zxing";
import { decodeCode, decodeQr } from "@/lib/qr-image";
import { parseQr } from "@/lib/qr-payload";

let seed = 11;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

let fullReady = false;
type Sym = { data: Uint8ClampedArray; width: number; height: number };
async function make(text: string, format: string): Promise<Sym> {
  const full = await import("zxing-wasm/full");
  if (!fullReady) {
    const bin = readFileSync(path.resolve(__dirname, "../../../node_modules/zxing-wasm/dist/full/zxing_full.wasm"));
    await full.prepareZXingModule({ overrides: { wasmBinary: bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength) }, fireImmediately: true } as never);
    fullReady = true;
  }
  const r = await full.writeBarcode(text, { format: format as never, scale: 1 });
  if (r.error) throw new Error(r.error);
  return r.symbol as unknown as Sym;
}
/** Draw a symbol: `scale` px a module, quiet zone, fading, specks, a soft blur, optional half turn. */
function draw(s: Sym, o: { scale: number; contrast: number; noise: number; blur: boolean; flip: boolean }) {
  const q = 6, W = (s.width + q * 2) * o.scale, H = (s.height + q * 2) * o.scale;
  const g = new Float32Array(W * H);
  const dark = 127 - o.contrast * 127, light = 128 + o.contrast * 127;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let mx = Math.floor(x / o.scale) - q, my = Math.floor(y / o.scale) - q;
    if (o.flip) { mx = s.width - 1 - mx; my = s.height - 1 - my; }
    const on = mx >= 0 && my >= 0 && mx < s.width && my < s.height && s.data[my * s.width + mx] < 128;
    g[y * W + x] = on ? dark : light;
  }
  const out = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let v = g[y * W + x];
    if (o.blur && x > 0 && y > 0 && x < W - 1 && y < H - 1) v = (g[y * W + x] * 2 + g[y * W + x - 1] + g[y * W + x + 1] + g[(y - 1) * W + x] + g[(y + 1) * W + x]) / 6;
    if (rnd() < o.noise) v = 255 - v;
    const i = (y * W + x) * 4;
    out[i] = out[i + 1] = out[i + 2] = v; out[i + 3] = 255;
  }
  return { data: out, width: W, height: H };
}

beforeAll(() => {
  const bin = readFileSync(path.resolve(__dirname, "../../../public/zxing/zxing_reader.wasm"));
  setZxingWasm(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength));
});

describe("show badge codes that are not QR", () => {
  const badge = "Anna^Rossi^Buyer^Gourmet Foods Inc^anna.rossi@gourmetfoods.com^+1 305 555 0142";
  for (const format of ["PDF417", "DataMatrix", "Aztec"]) {
    it(`reads a ${format} badge and fills the contact from it`, async () => {
      const im = draw(await make(badge, format), { scale: 3, contrast: 0.8, noise: 0.01, blur: true, flip: false });
      const text = await zxingRead(im);
      expect(text).toBe(badge);
      const r = parseQr(text!);
      expect(r.fields).toMatchObject({ first_name: "Anna", last_name: "Rossi", email: "anna.rossi@gourmetfoods.com" });
    });
  }
  it("reads a Code 128 badge number", async () => {
    const im = draw(await make("BADGE-0042817", "Code128"), { scale: 3, contrast: 0.9, noise: 0, blur: false, flip: false });
    expect(await zxingRead(im)).toBe("BADGE-0042817");
  });
});

describe("hard QR pictures: both readers together", () => {
  it("120 faded, speckled, soft, small or upside-down codes: read at least as many as before, never wrong", async () => {
    let both = 0, before = 0, zx = 0, wrong = 0;
    const n = 120;
    for (let k = 0; k < n; k++) {
      const text = `https://www.linkedin.com/in/person-${k}-${Math.floor(rnd() * 1e6).toString(36)}`;
      const o = { scale: [2, 2, 3, 4][k % 4], contrast: [0.35, 0.5, 0.7][k % 3], noise: [0, 0.01, 0.04][k % 3], blur: k % 2 === 0, flip: k % 5 === 0 };
      const im = draw(await make(text, "QRCode"), o);
      const a = await decodeCode(im, true), b = decodeQr(im, true), z = await zxingRead(im, true);
      if (a === text) both++; else if (a) wrong++;
      if (b === text) before++; else if (b) wrong++;
      if (z === text) zx++; else if (z) wrong++;
    }
    console.log(`hard QR pictures: together ${both}/${n} (jsQR alone ${before}, ZXing alone ${zx})`);
    expect(wrong).toBe(0);
    expect(both).toBeGreaterThanOrEqual(before);
  }, 120_000);
});
