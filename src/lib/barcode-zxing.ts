/**
 * The barcode reader used by the big scanning apps' free core: ZXing-C++ (the engine behind most
 * Android scanner apps), compiled to run in the browser (zxing-wasm). Its file is served by our own
 * site (public/zxing), so nothing is sent anywhere. Compared with the small reader we had (jsQR) it:
 *  - reads show-badge codes that are not QR: PDF417 (the long stacked code on many US badges),
 *    Data Matrix, Aztec, Code 128 / Code 39 badge numbers, Micro QR;
 *  - copes with damaged, faded, tilted, mirrored or white-on-dark codes and phone screens
 *    (several ways of turning the picture black and white, rotations, smaller copies).
 * jsQR stays as the fallback if this can't load.
 */
type Px = { data: Uint8ClampedArray; width: number; height: number };
type Reader = typeof import("zxing-wasm/reader");

export const BADGE_FORMATS = ["QRCode", "MicroQRCode", "RMQRCode", "PDF417", "DataMatrix", "Aztec", "Code128", "Code39"] as const;

let mod: Promise<Reader | null> | null = null;
/** Where the reader's .wasm file comes from: our site in the browser; tests pass the file itself. */
let wasmBinary: ArrayBuffer | null = null;
export function setZxingWasm(bin: ArrayBuffer) { wasmBinary = bin; mod = null; }

function load(): Promise<Reader | null> {
  mod ??= (async () => {
    try {
      const z = await import("zxing-wasm/reader");
      await z.prepareZXingModule({
        overrides: wasmBinary
          ? { wasmBinary }
          : { locateFile: (path: string, prefix: string) => (path.endsWith(".wasm") ? "/zxing/zxing_reader.wasm" : prefix + path) },
        fireImmediately: true,
      } as Parameters<Reader["prepareZXingModule"]>[0]);
      return z;
    } catch {
      return null;
    }
  })();
  return mod;
}

/** Start loading early (when a camera opens). */
export function warmZxing() { void load(); }

/** The text of the first code found, or null. `thorough`: slower passes for photos and files. */
export async function zxingRead(px: Px, thorough = true): Promise<string | null> {
  const z = await load();
  if (!z) return null;
  const IData = (globalThis as unknown as { ImageData?: new (d: Uint8ClampedArray, w: number, h: number) => ImageData }).ImageData;
  const img = IData ? new IData(new Uint8ClampedArray(px.data), px.width, px.height) : ({ data: px.data, width: px.width, height: px.height, colorSpace: "srgb" } as unknown as ImageData);
  // Two ways of turning the picture black and white (as Dynamsoft and Scandit do): by the local
  // average first (uneven light, phone screens), then by the whole picture's spread (speckled,
  // grainy photos), with a clean-up of specks on the slow pass.
  const tries: { binarizer: "LocalAverage" | "GlobalHistogram"; tryDenoise: boolean }[] = thorough
    ? [{ binarizer: "LocalAverage", tryDenoise: false }, { binarizer: "LocalAverage", tryDenoise: true }, { binarizer: "GlobalHistogram", tryDenoise: true }]
    : [{ binarizer: "LocalAverage", tryDenoise: false }];
  for (const t of tries) {
    try {
      const out = await z.readBarcodes(img, {
        formats: [...BADGE_FORMATS],
        tryHarder: thorough,
        tryRotate: true,
        tryInvert: true,
        tryDownscale: true,
        maxNumberOfSymbols: 1,
        ...t,
      });
      const hit = out.find((r) => r.isValid && r.text);
      if (hit) return hit.text;
    } catch {
      return null;
    }
  }
  return null;
}
