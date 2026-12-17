/**
 * How a framed card photo is read, kept free of browser code so the test bench runs the exact
 * same steps as the phone (see __tests__/card-ocr.bench.test.ts).
 *
 * The photo is always read twice, with two different clean-ups. Where the two readings disagree
 * on a field ("Creat Lakes" / "Great Lakes", "2916" / "2216"), the reader can't be sure, so the
 * field is flagged for the rep instead of being saved. This costs about a second more per card
 * and is what keeps wrong details out of the CRM.
 */
import { crossCheck, parseCard, type CardFields } from "@/lib/card-parse";
import { prepareCard, readingScore, type Img } from "@/lib/card-image";
import { straightenCard } from "@/lib/card-geometry";

export interface OcrResult { text: string; weak: string[]; conf: number }
export type Recognize = (im: Img) => Promise<OcrResult>;

/** Text height that reads well and fast for a card filling the picture. */
export const FRAMED_TARGET = 1600;

export async function readFramedFlow(pixels: Img, recognize: Recognize, tick?: (done: number, total: number) => void): Promise<{ fields: CardFields; raw: string }> {
  // Flatten a card held at an angle (or level its text) first: straight lines read far better.
  const flat = straightenCard(pixels).image;
  const [local, plain] = prepareCard(flat, ["local", "plain"], FRAMED_TARGET);
  const first = await recognize(local.image);
  tick?.(1, 2);
  const second = await recognize(plain.image);
  tick?.(2, 2);
  const [best, twin] = readingScore(second) > readingScore(first) ? [second, first] : [first, second];
  return { fields: crossCheck(parseCard(best.text, { weak: best.weak }), [parseCard(twin.text, { weak: twin.weak })]), raw: best.text };
}
