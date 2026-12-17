/**
 * Charts for downloaded reports (PDF and Excel).
 *
 * Two halves:
 *  1. `chartsFor(sheet)` decides which charts fit a table: the page can name them (`sheet.charts`), otherwise a
 *     sensible one is picked from the columns (a time line for weeks/months/years, a donut for a few slices,
 *     ranked bars for everything else). Pure logic, unit tested.
 *  2. `chartPng(chart)` draws one chart on a canvas in the browser and returns a PNG. The same picture goes into
 *     the PDF and the Excel file. No server work, no paid service; the page never runs this, only a download click.
 *
 * Colours: Tudela Draws red first, then a categorical set checked for colour-blind separation
 * (dataviz validate_palette: all checks pass on white). Text always stays in the text inks.
 */
import type { Cell, ReportColumn, ReportSheet } from "./report";

export type ChartType = "bar" | "column" | "line" | "donut";

/** What a page can ask for. Column numbers count from 0, like `columns`. */
export interface ReportChart {
  type: ChartType;
  /** Category column (or several, joined with a space, e.g. show + year). Default: the first text column. */
  label?: number | number[];
  /** Columns to plot. Use one unit per chart (never dollars next to counts). */
  values: number[];
  stacked?: boolean;
  /** Heading over the chart. Default: the plotted column name(s). */
  title?: string;
  /** Most categories to draw (the rest folds into "Other" for donuts, is dropped for bars). Default 12 bars / 6 slices. */
  top?: number;
  /** Keep the table order (stages, months). Default: bars sort biggest first, time charts keep order. */
  keepOrder?: boolean;
}

export interface ChartSeries { name: string; values: number[] }
export interface ResolvedChart {
  type: ChartType;
  title: string;
  labels: string[];
  series: ChartSeries[];
  stacked: boolean;
  money: boolean;
  pct: boolean;
  /** "Total" / "Totale" under the donut's figure */
  totalWord: string;
  /** label of the folded slice, "Other" / "Altro" */
  otherWord: string;
}

/** Tudela Draws red, then blue, amber, aqua, violet, pink: validated order, never cycled. */
export const SERIES_COLORS = ["#0b717a", "#257de0", "#f2a600", "#00b894", "#6a4ce2", "#ee7fac"];
export const OTHER_COLOR = "#b9b4ae";
const INK = "#191919", INK2 = "#666666", GRID = "#ebe7e2", SURFACE = "#ffffff";

const isNumKind = (c: ReportColumn) => c.kind === "num" || c.kind === "money" || c.kind === "pct";
/** Columns that are not a quantity worth charting (ages, rhythms, years, codes). */
const NOT_A_QUANTITY = /day|giorn|every|ogni|year|anno|since|dall|due in|tra \(|code|sigla|%/i;
const MONTHS = /^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|gen|mag|giu|lug|ago|set|ott|dic)/i;
const isTimeLabel = (s: string) => /^\d{4}(-\d{2}(-\d{2})?)?$/.test(s.trim()) || MONTHS.test(s.trim());

const num = (v: Cell): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const text = (v: Cell) => (v === null || v === undefined ? "" : String(v));

function labelsOf(sheet: ReportSheet, label: number | number[]): string[] {
  const cols = Array.isArray(label) ? label : [label];
  return sheet.rows.map((r) => cols.map((c) => text(r[c])).filter(Boolean).join(" "));
}

function resolve(sheet: ReportSheet, spec: ReportChart, it: boolean): ResolvedChart | null {
  const other = it ? "Otro" : "Other";
  const label = spec.label ?? sheet.columns.findIndex((c) => !isNumKind(c));
  if (label === -1 || !spec.values.length) return null;
  let labels = labelsOf(sheet, label);
  let series = spec.values.filter((i) => sheet.columns[i]).map((i) => ({ name: sheet.columns[i].label, values: sheet.rows.map((r) => num(r[i]) ?? 0) }));
  // drop rows with no name
  // rows with no name, and (for bars and donuts) rows that are zero everywhere, add nothing to a picture
  const keep = labels.map((l, i) => !!l && (spec.type === "column" || spec.type === "line" || series.some((s) => s.values[i] !== 0)));
  labels = labels.filter((_, i) => keep[i]);
  series = series.map((s) => ({ ...s, values: s.values.filter((_, i) => keep[i]) }));
  if (labels.length < 2 && spec.type !== "donut") return null;
  if (!series.length || series.every((s) => s.values.every((v) => v === 0))) return null;

  const first = sheet.columns[spec.values[0]];
  const sorts = spec.type === "bar" && !spec.keepOrder;
  if (sorts) {
    const total = (i: number) => series.reduce((a, s) => a + s.values[i], 0);
    const order = labels.map((_, i) => i).sort((a, b) => total(b) - total(a));
    labels = order.map((i) => labels[i]);
    series = series.map((s) => ({ ...s, values: order.map((i) => s.values[i]) }));
  }
  if (spec.type === "donut") {
    // biggest slices, the rest as "Other"; negatives make no sense in a donut
    const s = series[0];
    const order = labels.map((_, i) => i).filter((i) => s.values[i] > 0).sort((a, b) => s.values[b] - s.values[a]);
    const top = spec.top ?? 6;
    const head = order.slice(0, order.length > top ? top - 1 : top);
    const rest = order.slice(head.length).reduce((a, i) => a + s.values[i], 0);
    labels = [...head.map((i) => labels[i]), ...(rest ? [other] : [])];
    series = [{ name: s.name, values: [...head.map((i) => s.values[i]), ...(rest ? [rest] : [])] }];
    if (!labels.length) return null;
  } else {
    const top = spec.top ?? (spec.type === "bar" ? 12 : 36);
    if (labels.length > top) {
      // time charts keep the latest points; ranked bars keep the biggest
      const from = spec.type === "bar" ? 0 : labels.length - top;
      labels = labels.slice(from, from + top);
      series = series.map((x) => ({ ...x, values: x.values.slice(from, from + top) }));
    }
  }
  return {
    type: spec.type,
    title: spec.title ?? series.map((s) => s.name).join(" · "),
    labels, series,
    stacked: !!spec.stacked && series.length > 1,
    money: first?.kind === "money",
    pct: first?.kind === "pct",
    totalWord: it ? "Total" : "Total",
    otherWord: other,
  };
}

/** A chart that suits the table when the page did not name one. */
export function autoChart(sheet: ReportSheet): ReportChart | null {
  if (sheet.rows.length < 2) return null;
  const label = sheet.columns.findIndex((c) => !isNumKind(c));
  if (label === -1) return null;
  const qty = sheet.columns.map((c, i) => ({ c, i })).filter(({ c }) => (c.kind === "num" || c.kind === "money") && !NOT_A_QUANTITY.test(c.label));
  if (!qty.length) return null;
  const labels = labelsOf(sheet, label).filter(Boolean);
  if (new Set(labels).size < labels.length) return null; // repeated names (e.g. one show in two years): the page must say how
  const money = qty.find(({ c }) => c.kind === "money");
  if (labels.length >= 3 && labels.every(isTimeLabel)) {
    const same = qty.filter(({ c }) => c.kind === (money ? "money" : "num")).slice(0, 1);
    return { type: labels.length > 14 ? "line" : "column", label, values: same.map(({ i }) => i), keepOrder: true };
  }
  const pick = (money ?? qty[0]).i;
  const values = sheet.rows.map((r) => num(r[pick]) ?? 0);
  if (values.some((v) => v < 0)) return { type: "bar", label, values: [pick] };
  if (labels.length <= 6) return { type: "donut", label, values: [pick] };
  return { type: "bar", label, values: [pick] };
}

/** The charts drawn for a sheet: the page's own, or one picked automatically; none when `charts: false`. */
export function chartsFor(sheet: ReportSheet, lang: "en" | "it" = "en"): ResolvedChart[] {
  if (sheet.charts === false) return [];
  const specs = sheet.charts?.length ? sheet.charts : [autoChart(sheet)].filter((x): x is ReportChart => !!x);
  return specs.map((s) => resolve(sheet, s, lang === "it")).filter((x): x is ResolvedChart => !!x);
}

/** Short number for chart labels: $12.5k, 1.2M, 85%. */
export function shortNumber(v: number, money = false, pct = false): string {
  const a = Math.abs(v);
  const r = (x: number) => (x >= 100 ? Math.round(x).toString() : (Math.round(x * 10) / 10).toString());
  const s = a >= 1e6 ? `${r(a / 1e6)}M` : a >= 1e4 ? `${r(a / 1e3)}k` : a >= 1000 && money ? `${r(a / 1e3)}k` : (Math.round(a * 10) / 10).toLocaleString("en-US");
  return `${v < 0 ? "−" : ""}${money ? "$" : ""}${s}${pct ? "%" : ""}`;
}

/** A tidy axis: about `n` steps of 1, 2, 2.5 or 5 × 10^k. */
export function niceTicks(max: number, n = 4): number[] {
  if (!(max > 0)) return [0, 1];
  const raw = max / n, p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw) ?? raw;
  const top = Math.ceil(max / step) * step;
  const out: number[] = [];
  for (let v = 0; v <= top + step / 2; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}

/** Height (in points) a chart wants at a given width. */
export function chartHeight(c: ResolvedChart, width: number): number {
  const legend = c.series.length > 1 ? 18 : 0;
  if (c.type === "bar") return Math.min(330, legend + 14 + c.labels.length * (c.series.length > 1 && !c.stacked ? 12 + 7 * c.series.length : 19));
  if (c.type === "donut") return Math.max(130, Math.min(190, 24 + c.labels.length * 18));
  return Math.min(210, Math.max(150, width * 0.36)) + legend;
}

const FONT = "Helvetica, Arial, sans-serif";

function roundBar(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, end: "right" | "top") {
  r = Math.max(0, Math.min(r, end === "right" ? w : h, end === "right" ? h / 2 : w / 2));
  ctx.beginPath();
  if (end === "right") {
    ctx.moveTo(x, y); ctx.lineTo(x + w - r, y); ctx.arcTo(x + w, y, x + w, y + r, r); ctx.lineTo(x + w, y + h - r); ctx.arcTo(x + w, y + h, x + w - r, y + h, r); ctx.lineTo(x, y + h);
  } else {
    ctx.moveTo(x, y + h); ctx.lineTo(x, y + r); ctx.arcTo(x, y, x + r, y, r); ctx.lineTo(x + w - r, y); ctx.arcTo(x + w, y, x + w, y + r, r); ctx.lineTo(x + w, y + h);
  }
  ctx.closePath(); ctx.fill();
}

function fitText(ctx: CanvasRenderingContext2D, t: string, w: number): string {
  if (ctx.measureText(t).width <= w) return t;
  let s = t;
  while (s.length > 1 && ctx.measureText(`${s}…`).width > w) s = s.slice(0, -1);
  return `${s}…`;
}

function legend(ctx: CanvasRenderingContext2D, c: ResolvedChart, x: number, y: number, maxW: number) {
  if (c.series.length < 2) return;
  ctx.font = `10px ${FONT}`; ctx.textBaseline = "middle";
  let cx = x;
  c.series.forEach((s, i) => {
    const t = fitText(ctx, s.name, 160);
    const w = 14 + ctx.measureText(t).width + 14;
    if (cx + w > x + maxW) return;
    ctx.fillStyle = SERIES_COLORS[i % SERIES_COLORS.length];
    ctx.beginPath(); ctx.roundRect(cx, y - 4, 9, 9, 2); ctx.fill();
    ctx.fillStyle = INK2; ctx.fillText(t, cx + 13, y + 0.5);
    cx += w;
  });
}

/** Draw a chart into a context sized w × h (in points; the canvas is scaled for print sharpness). */
export function drawChart(ctx: CanvasRenderingContext2D, c: ResolvedChart, w: number, h: number) {
  ctx.fillStyle = SURFACE; ctx.fillRect(0, 0, w, h);
  const fmt = (v: number) => shortNumber(v, c.money, c.pct);
  const top = c.series.length > 1 && c.type !== "donut" ? 18 : 4;
  legend(ctx, c, 0, 7, w);
  const color = (i: number) => SERIES_COLORS[i % SERIES_COLORS.length];

  if (c.type === "donut") {
    const vals = c.series[0].values, total = vals.reduce((a, b) => a + b, 0);
    const R = Math.min(h / 2 - 6, w * 0.22), r0 = R * 0.6, cx = R + 8, cy = h / 2;
    let a = -Math.PI / 2;
    vals.forEach((v, i) => {
      const da = (v / total) * Math.PI * 2;
      ctx.fillStyle = c.labels[i] === c.otherWord ? OTHER_COLOR : color(i);
      ctx.beginPath(); ctx.arc(cx, cy, R, a, a + da); ctx.arc(cx, cy, r0, a + da, a, true); ctx.closePath(); ctx.fill();
      if (vals.length > 1) { ctx.strokeStyle = SURFACE; ctx.lineWidth = 2; ctx.stroke(); }
      a += da;
    });
    ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillStyle = INK;
    ctx.font = `bold ${Math.max(11, Math.round(R * 0.3))}px ${FONT}`; ctx.fillText(fmt(total), cx, cy - 4);
    ctx.font = `9px ${FONT}`; ctx.fillStyle = INK2; ctx.fillText(c.totalWord, cx, cy + R * 0.22);
    // legend with value and share
    const lx = cx + R + 22, rowH = Math.min(20, (h - 8) / vals.length), ly0 = cy - (rowH * vals.length) / 2 + rowH / 2;
    ctx.textAlign = "left";
    const right = Math.min(w - 4, lx + 270);
    vals.forEach((v, i) => {
      const y = ly0 + i * rowH;
      ctx.fillStyle = c.labels[i] === c.otherWord ? OTHER_COLOR : color(i);
      ctx.beginPath(); ctx.roundRect(lx, y - 5, 10, 10, 2); ctx.fill();
      ctx.font = `10.5px ${FONT}`; ctx.fillStyle = INK;
      const valT = `${fmt(v)}  ·  ${Math.round((v / total) * 100)}%`;
      ctx.font = `bold 10.5px ${FONT}`; const vw = ctx.measureText(valT).width;
      ctx.textAlign = "right"; ctx.fillText(valT, right, y + 0.5);
      ctx.textAlign = "left"; ctx.font = `10.5px ${FONT}`;
      ctx.fillText(fitText(ctx, c.labels[i], right - vw - 12 - (lx + 16)), lx + 16, y + 0.5);
    });
    return;
  }

  if (c.type === "bar") {
    ctx.font = `10px ${FONT}`;
    const labelW = Math.min(w * 0.32, Math.max(...c.labels.map((l) => ctx.measureText(l).width)) + 8);
    const totals = c.labels.map((_, i) => (c.stacked ? c.series.reduce((a, s) => a + Math.max(0, s.values[i]), 0) : Math.max(...c.series.map((s) => s.values[i]))));
    const max = Math.max(...totals, 0) || 1;
    ctx.font = `bold 10px ${FONT}`;
    const valW = Math.max(...totals.map((t) => ctx.measureText(fmt(t)).width)) + 8;
    const x0 = labelW + 6, plotW = w - x0 - valW;
    const n = c.labels.length, band = (h - top - 4) / n;
    const groups = c.stacked ? 1 : c.series.length;
    const barH = Math.min(14, (band - 5) / groups);
    c.labels.forEach((l, i) => {
      const yb = top + i * band + (band - barH * groups - (groups - 1) * 2) / 2;
      ctx.fillStyle = INK; ctx.font = `10px ${FONT}`; ctx.textAlign = "right"; ctx.textBaseline = "middle";
      ctx.fillText(fitText(ctx, l, labelW - 4), labelW, top + i * band + band / 2);
      let xs = x0;
      c.series.forEach((s, k) => {
        const v = Math.max(0, s.values[i]);
        const bw = (v / max) * plotW;
        ctx.fillStyle = color(k);
        const y = c.stacked ? yb : yb + k * (barH + 2);
        if (bw > 0) roundBar(ctx, c.stacked ? xs : x0, y, Math.max(1.5, bw - (c.stacked && k < c.series.length - 1 ? 1 : 0)), barH, k === c.series.length - 1 || !c.stacked ? 3 : 0, "right");
        if (!c.stacked) { ctx.fillStyle = INK2; ctx.font = `bold 9.5px ${FONT}`; ctx.textAlign = "left"; ctx.fillText(fmt(s.values[i]), x0 + bw + 4, y + barH / 2 + 0.5); }
        if (c.stacked) xs += bw;
      });
      if (c.stacked) { ctx.fillStyle = INK2; ctx.font = `bold 9.5px ${FONT}`; ctx.textAlign = "left"; ctx.fillText(fmt(totals[i]), xs + 4, yb + barH / 2 + 0.5); }
    });
    return;
  }

  // column and line: one y axis, light grid
  const totals = c.labels.map((_, i) => (c.stacked ? c.series.reduce((a, s) => a + Math.max(0, s.values[i]), 0) : Math.max(...c.series.map((s) => s.values[i]))));
  const ticks = niceTicks(Math.max(...totals, 0));
  const tmax = ticks[ticks.length - 1] || 1;
  ctx.font = `9px ${FONT}`;
  const axisW = Math.max(...ticks.map((t) => ctx.measureText(fmt(t)).width)) + 8;
  const x0 = axisW, plotW = w - x0 - 4, bottom = h - 18, plotH = bottom - top - 8;
  const yOf = (v: number) => bottom - (v / tmax) * plotH;
  ctx.textAlign = "right"; ctx.textBaseline = "middle";
  for (const t of ticks) {
    ctx.strokeStyle = GRID; ctx.lineWidth = 0.6; ctx.beginPath(); ctx.moveTo(x0, yOf(t)); ctx.lineTo(w - 4, yOf(t)); ctx.stroke();
    ctx.fillStyle = INK2; ctx.fillText(fmt(t), x0 - 5, yOf(t));
  }
  const n = c.labels.length, band = plotW / n;
  // x labels: as many as fit
  ctx.font = `9px ${FONT}`; ctx.textAlign = "center"; ctx.textBaseline = "top";
  let xl = c.labels;
  if (Math.max(...xl.map((l) => ctx.measureText(l).width)) + 6 > band && xl.every((l) => MONTHS.test(l))) xl = xl.map((l) => l.slice(0, 3));
  const widest = Math.max(...xl.map((l) => ctx.measureText(l).width)) + 6;
  const every = Math.max(1, Math.ceil(widest / band));
  xl.forEach((l, i) => { if (i % every === 0 || i === n - 1) { ctx.fillStyle = INK2; ctx.fillText(fitText(ctx, l, band * every - 2), x0 + band * (i + 0.5), bottom + 5); } });

  if (c.type === "column") {
    const groups = c.stacked ? 1 : c.series.length;
    const bw = Math.min(34, (band * 0.72 - (groups - 1) * 2) / groups);
    c.labels.forEach((_, i) => {
      const left = x0 + band * i + (band - bw * groups - (groups - 1) * 2) / 2;
      let base = 0;
      c.series.forEach((s, k) => {
        const v = Math.max(0, s.values[i]);
        const x = c.stacked ? left : left + k * (bw + 2);
        const y1 = yOf(c.stacked ? base + v : v), y0 = yOf(c.stacked ? base : 0);
        ctx.fillStyle = color(k);
        if (y0 - y1 > 0) roundBar(ctx, x, y1, bw, Math.max(1.5, y0 - y1 - (c.stacked && k < c.series.length - 1 ? 1 : 0)), !c.stacked || k === c.series.length - 1 ? 3 : 0, "top");
        base += v;
      });
      // value on top for a single series when there is room
      if (groups === 1 && n <= 16 && totals[i]) {
        ctx.fillStyle = INK2; ctx.font = `bold 9px ${FONT}`; ctx.textAlign = "center"; ctx.textBaseline = "bottom";
        ctx.fillText(fmt(totals[i]), left + bw / 2, yOf(totals[i]) - 2);
      }
    });
  } else {
    c.series.forEach((s, k) => {
      ctx.strokeStyle = color(k); ctx.lineWidth = 2; ctx.lineJoin = "round"; ctx.beginPath();
      s.values.forEach((v, i) => { const x = x0 + band * (i + 0.5), y = yOf(Math.max(0, v)); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
      ctx.stroke();
      if (n <= 24) s.values.forEach((v, i) => {
        ctx.fillStyle = color(k); ctx.strokeStyle = SURFACE; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(x0 + band * (i + 0.5), yOf(Math.max(0, v)), 3, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      });
    });
    // label the last point of each line
    ctx.font = `bold 9px ${FONT}`; ctx.textAlign = "right"; ctx.textBaseline = "bottom";
    c.series.forEach((s, k) => { const v = s.values[n - 1]; ctx.fillStyle = INK; ctx.fillText(fmt(v), x0 + band * (n - 0.5), yOf(Math.max(0, v)) - 5 - k * 0); });
  }
  ctx.strokeStyle = "#cfc9c2"; ctx.lineWidth = 0.8; ctx.beginPath(); ctx.moveTo(x0, bottom); ctx.lineTo(w - 4, bottom); ctx.stroke();
}

/** The chart as a PNG data URL, drawn at `scale` × for sharp print. Null where there is no canvas (tests, old phones). */
export function chartPng(c: ResolvedChart, w: number, h: number, scale = 3): string | null {
  if (typeof document === "undefined") return null;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx || typeof ctx.roundRect !== "function") return null;
    ctx.scale(scale, scale);
    drawChart(ctx, c, w, h);
    return canvas.toDataURL("image/png");
  } catch {
    return null;
  }
}
