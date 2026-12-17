// Is there a business card in the frame, steady and sharp enough to read?
// Runs on the phone several times a second on a small grey copy of the camera
// picture around the frame. No outside service, no machine-learning model:
// a card shows up as straight edges along the frame's sides with text inside.

export interface Look {
  /** How many of the 4 card edges were found near the frame's sides. */
  sides: number;
  /** Share of each side's length where an edge was seen (left, right, top, bottom). */
  cover: [number, number, number, number];
  /** Share of the inside that looks like print (letters, logo). */
  ink: number;
  /** How crisp the strongest details are (0-255): low means blurred or out of focus. */
  sharp: number;
}

/** Edge strength at each pixel (simple horizontal and vertical differences). */
function gradients(g: ArrayLike<number>, w: number, h: number) {
  const gx = new Float32Array(w * h), gy = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      gx[i] = Math.abs((g[i + 1] + g[i + 1 - w] + g[i + 1 + w]) - (g[i - 1] + g[i - 1 - w] + g[i - 1 + w])) / 3;
      gy[i] = Math.abs((g[i + w] + g[i + w - 1] + g[i + w + 1]) - (g[i - w] + g[i - w - 1] + g[i - w + 1])) / 3;
    }
  }
  return { gx, gy };
}

/**
 * Look at a grey picture `g` (w x h). The frame sits at x0..x1, y0..y1 inside it.
 * An edge counts when, along most of a side, there is a sharp change in brightness
 * somewhere close to where the frame's side is (a card held a little small or
 * large, or slightly tilted, still counts).
 */
export function lookForCard(g: ArrayLike<number>, w: number, h: number, f: { x0: number; y0: number; x1: number; y1: number }, edge = 14): Look {
  const { gx, gy } = gradients(g, w, h);
  const fw = f.x1 - f.x0, fh = f.y1 - f.y0;
  const clampX = (x: number) => Math.max(1, Math.min(w - 2, Math.round(x)));
  const clampY = (y: number) => Math.max(1, Math.min(h - 2, Math.round(y)));

  // Best line near a vertical side: for each candidate column, the share of rows with
  // an edge within 2 px of it (allows a small tilt). Inward search is deeper, since a
  // card held a little far away sits inside the frame.
  const vSide = (x: number, dir: 1 | -1) => {
    const from = x - dir * fw * 0.07, to = x + dir * fw * 0.2;
    const ys = clampY(f.y0 + fh * 0.18), ye = clampY(f.y1 - fh * 0.18);
    let best = 0;
    for (let c = Math.min(from, to); c <= Math.max(from, to); c += 1) {
      const cx = clampX(c);
      let hit = 0, n = 0;
      for (let y = ys; y <= ye; y++) {
        n++;
        let m = 0;
        for (let k = -2; k <= 2; k++) m = Math.max(m, gx[y * w + clampX(cx + k)]);
        if (m > edge) hit++;
      }
      best = Math.max(best, n ? hit / n : 0);
    }
    return best;
  };
  const hSide = (y: number, dir: 1 | -1) => {
    const from = y - dir * fh * 0.07, to = y + dir * fh * 0.22;
    const xs = clampX(f.x0 + fw * 0.15), xe = clampX(f.x1 - fw * 0.15);
    let best = 0;
    for (let r = Math.min(from, to); r <= Math.max(from, to); r += 1) {
      const ry = clampY(r);
      let hit = 0, n = 0;
      for (let x = xs; x <= xe; x++) {
        n++;
        let m = 0;
        for (let k = -2; k <= 2; k++) m = Math.max(m, gy[clampY(ry + k) * w + x]);
        if (m > edge) hit++;
      }
      best = Math.max(best, n ? hit / n : 0);
    }
    return best;
  };
  const cover: [number, number, number, number] = [vSide(f.x0, 1), vSide(f.x1, -1), hSide(f.y0, 1), hSide(f.y1, -1)];
  const sides = cover.filter((c) => c >= 0.72).length;

  // Inside the card: print, and how crisp it is.
  const ix0 = clampX(f.x0 + fw * 0.1), ix1 = clampX(f.x1 - fw * 0.1), iy0 = clampY(f.y0 + fh * 0.12), iy1 = clampY(f.y1 - fh * 0.12);
  let ink = 0, n = 0;
  const strong: number[] = [];
  for (let y = iy0; y <= iy1; y++) {
    for (let x = ix0; x <= ix1; x++) {
      const v = Math.max(gx[y * w + x], gy[y * w + x]);
      n++;
      if (v > 30) ink++;
      if (v > 12) strong.push(v);
    }
  }
  strong.sort((a, b) => b - a);
  const sharp = strong.length ? strong[Math.floor(strong.length * 0.05)] : 0;
  return { sides, cover, ink: n ? ink / n : 0, sharp };
}

/** Average brightness change between two grey pictures of the same size (0-255). */
export function movement(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length || !a.length) return 255;
  let s = 0;
  for (let i = 0; i < a.length; i += 2) s += Math.abs(a[i] - b[i]);
  return s / Math.ceil(a.length / 2);
}

/** Ready to shoot: the card is there, the phone is steady and the picture is crisp. */
export function cardReady(l: Look, moved: number, steadyMs: number): boolean {
  const printed = l.ink > 0.012 && l.ink < 0.45;
  if (!printed || moved > 6 || l.sharp < 45) return false;
  if (l.sides >= 3) return true;
  // White card on a white desk: the edges barely show. Accept two clear edges, or none,
  // once the phone has been held still on printed text for a moment.
  return (l.sides >= 2 && steadyMs > 1200) || steadyMs > 2600;
}

/**
 * How crisp the print is, from a grey picture of the card at reading size
 * (about 900 px wide): the steepest brightness changes compared with the
 * picture's contrast. Sharp text changes from paper to ink within a pixel or two
 * (about 0.3 and up); an out-of-focus card spreads it over many (below 0.2),
 * which the reader can't read. Works the same in dim or bright light.
 */
export function crispness(g: ArrayLike<number>, w: number, h: number): number {
  const y0 = Math.floor(h * 0.2), y1 = Math.floor(h * 0.8);
  // Histograms instead of sorting: this runs several times a second on a phone.
  const steps = new Uint32Array(256), vals = new Uint32Array(256);
  let n = 0, m = 0;
  for (let y = y0; y < y1 - 1; y++) {
    for (let x = 0; x < w - 1; x++) {
      const i = y * w + x;
      steps[Math.min(255, Math.round(Math.max(Math.abs(g[i + 1] - g[i]), Math.abs(g[i + w] - g[i]))))]++;
      n++;
      if ((x & 3) === 0) { vals[Math.min(255, Math.max(0, Math.round(g[i])))]++; m++; }
    }
  }
  if (!n) return 0;
  const pct = (hist: Uint32Array, total: number, p: number) => {
    const target = total * p;
    let acc = 0;
    for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= target) return v; }
    return 255;
  };
  const contrast = Math.max(20, pct(vals, m, 0.98) - pct(vals, m, 0.02));
  return pct(steps, n, 0.995) / contrast;
}

/** Below this the photo is too soft to read: keep waiting (and say so). */
export const CRISP_MIN = 0.2;

/**
 * Glare: a lamp's or window's reflection on a glossy card burns part of the print to pure white,
 * and the text under it is lost (Adobe Scan and Microsoft Lens warn about it). Counted as pixels at
 * full white on a card whose paper is not itself full white, inside the frame. Returns the share
 * of the card that is glare (0 = none). A plain white card in bright light is not glare.
 */
export function glareShare(g: ArrayLike<number>, w: number, h: number, f: { x0: number; y0: number; x1: number; y1: number }): number {
  const x0 = Math.max(0, Math.round(f.x0)), x1 = Math.min(w, Math.round(f.x1)), y0 = Math.max(0, Math.round(f.y0)), y1 = Math.min(h, Math.round(f.y1));
  const hist = new Uint32Array(256);
  let n = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { hist[Math.min(255, Math.max(0, Math.round(g[y * w + x])))]++; n++; }
  if (!n) return 0;
  // The paper: the brightness most of the card has (60th percentile).
  let acc = 0, paper = 255;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= n * 0.6) { paper = v; break; } }
  if (paper >= 238) return 0;
  let burnt = 0;
  for (let v = 250; v < 256; v++) burnt += hist[v];
  const share = burnt / n;
  return share >= 0.004 ? share : 0;
}
