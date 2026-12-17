/**
 * Read a business card photo in the browser, start to finish. Used by the
 * "Scan a business card" button, and by the browser test of the scanner.
 *
 * Steps: clean the photo two ways and read both; if nothing card-like was read,
 * try the photo turned a quarter both ways; otherwise zoom in on the text (a
 * card photographed from far away) and read again. The clearest reading wins;
 * fields where the two clean-ups of that photo disagree are flagged.
 * Everything runs on the phone with the reader's files served by our own site.
 */
import { crossCheck, looksForeign, mergeSides, parseCard, type CardFields } from "@/lib/card-parse";
import { readFramedFlow } from "@/lib/card-read-flow";
import { straightenCard } from "@/lib/card-geometry";
import { cropToText, pickBest, prepareCard, readingScore, rotate90, textFromBlocks, type Box, type Img } from "@/lib/card-image";

/** The photo as pixels, at most 2400px on the long side (enough for small print, light on memory). */
async function loadPixels(file: Blob): Promise<Img> {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" } as ImageBitmapOptions);
  const scale = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return { data, width: canvas.width, height: canvas.height };
}

function toBlob(im: Img): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = im.width;
  canvas.height = im.height;
  canvas.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(im.data), im.width, im.height), 0, 0);
  return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("blob"))), "image/png"));
}

interface Reading { label: string; turn: string; text: string; weak: string[]; box: Box | null; w: number; h: number; conf: number }

type Worker = Awaited<ReturnType<typeof import("tesseract.js")["createWorker"]>>;

/** Read one side of a card with an open reader. `tick(done, total)` reports passes. */
async function readSide(worker: Worker, file: Blob, tick: (done: number, total: number) => void, framed = false): Promise<{ fields: CardFields; raw: string }> {
  const photo = await loadPixels(file);
  if (framed) return readFramed(worker, photo, tick);
  // A photo taken any old way: find the card in it and flatten it (or level its text) first.
  const pixels = straightenCard(photo).image;
  let pass = 0, passes = 2;
  const readAll = async (im: Img, turn: string): Promise<Reading[]> => {
    const out: Reading[] = [];
    for (const c of prepareCard(im)) {
      const { data } = await worker.recognize(await toBlob(c.image), {}, { blocks: true, text: true });
      const seg = textFromBlocks(data.blocks as never);
      out.push({ label: c.label, turn, text: seg?.text ?? data.text, weak: seg?.weak ?? [], box: seg?.box ?? null, w: c.image.width, h: c.image.height, conf: data.confidence });
      tick(++pass, passes);
    }
    return out;
  };
  let readings = await readAll(pixels, "full");
  const first = pickBest(readings);
  if (readingScore(first) < 75) {
    passes += 4;
    for (const dir of [1, -1] as const) readings = readings.concat(await readAll(rotate90(pixels, dir), `turn${dir}`));
  } else {
    const crop = cropToText(pixels, first.box, first.w, first.h);
    if (crop) { passes += 2; readings = readings.concat(await readAll(crop, "zoom")); }
  }
  const best = pickBest(readings);
  const twin = readings.filter((r) => r !== best && r.turn === best.turn).sort((a, b) => readingScore(b) - readingScore(a))[0];
  const fields = crossCheck(parseCard(best.text, { weak: best.weak }), twin ? [parseCard(twin.text, { weak: twin.weak })] : []);
  return { fields, raw: best.text };
}

/**
 * A photo from the framed camera: the card fills the picture and is the right way up,
 * so there is no need to look for it or turn it. Read twice (two clean-ups) and
 * cross-checked: see card-read-flow.ts.
 */
async function readFramed(worker: Worker, pixels: Img, tick: (done: number, total: number) => void): Promise<{ fields: CardFields; raw: string }> {
  return readFramedFlow(pixels, async (im) => {
    const { data } = await worker.recognize(await toBlob(im), {}, { blocks: true, text: true });
    const seg = textFromBlocks(data.blocks as never);
    return { text: seg?.text ?? data.text, weak: seg?.weak ?? [], conf: data.confidence };
  }, tick);
}

// The reader takes a few seconds to start on a phone. The camera starts it while the
// rep lines up the card, and it stays ready for the next card for a few minutes.
// Two readers: English only (fast, used first), and English plus Spanish, Italian,
// French, German and Portuguese, used only when the card turns out to be European or
// Latin American, so accents (é, ñ, ü, ç, ã) and foreign words read right. These six also
// cover Dutch, Catalan and the other Latin-alphabet languages well.
const FAST_LANGS = "eng";
const ALL_LANGS = "eng+spa+ita+fra+deu+por";
const workers = new Map<string, Promise<Worker>>();
let idle: ReturnType<typeof setTimeout> | null = null;
let onRecognize: ((p: number) => void) | null = null;
function getWorker(langs: string): Promise<Worker> {
  if (idle) { clearTimeout(idle); idle = null; }
  let w = workers.get(langs);
  if (!w) {
    w = (async () => {
      const { createWorker } = await import("tesseract.js");
      const base = `${window.location.origin}/tesseract`;
      return createWorker(langs, 1, {
        workerPath: `${base}/worker.min.js`,
        corePath: base,
        langPath: base,
        gzip: false,
        logger: (m: { status: string; progress: number }) => { if (m.status === "recognizing text") onRecognize?.(m.progress); },
      });
    })();
    w.catch(() => { workers.delete(langs); });
    workers.set(langs, w);
  }
  return w;
}
function releaseWorkerLater() {
  if (idle) clearTimeout(idle);
  idle = setTimeout(() => {
    const all = [...workers.values()];
    workers.clear();
    for (const w of all) void w.then((x) => x.terminate()).catch(() => {});
  }, 3 * 60_000);
}
/**
 * Start the reader early (called when the camera opens). The English reader first;
 * the six-language one loads after it, in the background, so it is ready if needed.
 */
export function warmCardReader() {
  void getWorker(FAST_LANGS).then(() => getWorker(ALL_LANGS)).then(releaseWorkerLater, () => {});
}

/**
 * Read a card: one photo, or the front and the back. The back fills what the
 * front lacks; details printed differently on the two sides are flagged.
 */
/** How much a reading found: a name, a way to reach them, a company. */
const useful = (f: CardFields) => Number(!!f.first_name) + Number(!!(f.email || f.phone || f.mobile)) + Number(!!f.company) * 0.5 - f.flags.length * 0.1;

/** A contact card (vCard/MECARD) in a QR code printed on the card, if there is one. */
async function qrOnCard(sides: Blob[]): Promise<CardFields | null> {
  const { decodeCode } = await import("@/lib/qr-image");
  const { parseQr } = await import("@/lib/qr-payload");
  for (const side of sides) {
    const px = await loadPixels(side);
    const text = await decodeCode(px, false);
    if (!text) continue;
    const r = parseQr(text);
    if (r.kind === "contact" && (r.fields.first_name || r.fields.email)) return { ...r.fields, flags: [], reasons: {} };
  }
  return null;
}

export async function readCardPhoto(file: Blob | Blob[], onProgress?: (pct: number) => void, opts: { framed?: boolean } = {}): Promise<{ fields: CardFields; raw: string }> {
  const sides = (Array.isArray(file) ? file : [file]).slice(0, 2);
  let current = { side: 0, frac: 0 };
  const report = () => onProgress?.(Math.min(99, Math.round(((current.side + current.frac) / sides.length) * 100)));
  let within = { done: 0, total: 2 };
  onRecognize = (p) => { current.frac = Math.min(1, (within.done + p) / within.total); report(); };
  const worker = await getWorker(FAST_LANGS);
  try {
    const results: { fields: CardFields; raw: string }[] = [];
    for (let i = 0; i < sides.length; i++) {
      current = { side: i, frac: 0 };
      within = { done: 0, total: 2 };
      const tick = (done: number, total: number) => { within = { done, total }; };
      let r = await readSide(worker, sides[i], tick, opts.framed);
      // A European or Latin American card: read it again with the six-language reader.
      if (looksForeign(r.raw, r.fields)) {
        const multi = await getWorker(ALL_LANGS).catch(() => null);
        if (multi) {
          within = { done: 0, total: 1 };
          const again = await readSide(multi, sides[i], tick, opts.framed);
          if (useful(again.fields) >= useful(r.fields)) r = again;
        }
      }
      results.push(r);
    }
    onProgress?.(100);
    const [front, back] = results;
    const [a, b] = back && useful(back.fields) > useful(front.fields) ? [back, front] : [front, back];
    const read = { fields: mergeSides(a.fields, b?.fields ?? null), raw: b ? `${a.raw}\n--- back ---\n${b.raw}` : a.raw };
    // Many cards carry a QR code with the whole contact card in it (vCard): exact, so it wins,
    // and the printed text fills anything the code lacks.
    const code = await qrOnCard(sides).catch(() => null);
    if (code) return { fields: mergeSides(code, read.fields), raw: `${read.raw}\n--- QR code on the card: contact card read exactly ---` };
    return read;
  } finally {
    onRecognize = null;
    releaseWorkerLater();
  }
}
