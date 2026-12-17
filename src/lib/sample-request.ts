// Sample request to customer service (Maurizio, 14 Dec 2026): replaces the "Sample Request Form"
// spreadsheet reps filled in by hand. The rep picks who gets them, where they go (the account's
// address, another address such as the buyer's home, or pick-up at a plant), the must-arrive date,
// the items and units from the catalog, labels, catalogs to include and a note. Customer service
// receives an email with the form attached as Excel in the same layout, only the rows picked.

import { addDays } from "@/lib/dates";
import { addressProblems, formatAddress, toAddr, type Addr } from "@/lib/orders";
import { brandLineOf, compareByFormatThenSku, formatOf, type ProductFormat } from "@/lib/catalog-format";

/** Customer service needs one week from a complete form (instruction 1 on the paper form). */
export const SAMPLE_LEAD_DAYS = 7;
export const PICKUP_SITES = ["Miraflores", "Barranco"] as const;
export type PickupSite = (typeof PICKUP_SITES)[number];
export const LABEL_OPTIONS = ["front", "back", "none"] as const;
export type LabelOption = (typeof LABEL_OPTIONS)[number];
export const LABEL_TEXT: Record<LabelOption, { en: string; it: string }> = {
  front: { en: "Front label", it: "Etiqueta frontal" },
  back: { en: "SAMPLE back label", it: "Etiqueta trasera MUESTRA" },
  none: { en: "No labels", it: "Sin etiquetas" },
};
export const CATALOG_OPTIONS = ["Toallas", "Polos", "Gorras", "Mouse pads"] as const;
const MAX_UNITS = 99;

export interface SampleItem { sku: string; name: string; units: number }
export interface SampleDraft {
  company_id: string | null;
  contact_id: string | null;
  deal_id: string | null;
  /** "Sample request ID name" on the paper form, e.g. "Nduja Barsella BEK" */
  request_name: string;
  recipient: string;
  phone: string;
  delivery: "ship" | "pickup";
  /** ship to the account's address, or another one (home, a branch); only "account" can be saved on the account */
  ship_kind: "account" | "other";
  ship: Addr;
  pickup_site: PickupSite | "";
  needed_by: string;
  labels: LabelOption[];
  label_other: string;
  catalogs: string[];
  catalog_other: string;
  items: SampleItem[];
  note: string;
  /** "How did the samples go?" day for the rep (default 10 days out) */
  follow_up_on: string;
}

export interface CleanSample extends Omit<SampleDraft, "ship"> { ship: Addr | null; rush: boolean }
type Msg = { en: string; it: string };
const t = (s: unknown, max = 300) => (typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, max) : "");
const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Checks a request; `today` is the rep's YYYY-MM-DD. Rush (under a week) is allowed, but flagged. */
export function validateSample(d: SampleDraft, today: string): { ok: true; sample: CleanSample } | { ok: false; problems: Msg[] } {
  const problems: Msg[] = [];
  const recipient = t(d.recipient, 120);
  if (!recipient) problems.push({ en: "Who should receive the samples? Add a name.", it: "¿Quién recibe las muestras? Agrega un nombre." });
  const needed = t(d.needed_by, 10);
  if (!ISO.test(needed)) problems.push({ en: "Pick the date the samples must arrive by.", it: "Elige la fecha en que deben llegar." });
  else if (needed < today) problems.push({ en: "The must-arrive date is in the past.", it: "La fecha de llegada ya pasó." });
  const items = (d.items ?? [])
    .map((i) => ({ sku: t(i.sku, 40), name: t(i.name, 200), units: Math.round(Number(i.units)) }))
    .filter((i) => i.name && i.units > 0);
  if (!items.length) problems.push({ en: "Pick at least one item from the catalog.", it: "Elige al menos un artículo del catálogo." });
  if (items.some((i) => i.units > MAX_UNITS)) problems.push({ en: `Samples are up to ${MAX_UNITS} units per item. For more, send a sales order.`, it: `Máximo ${MAX_UNITS} unidades por artículo. Para más, envía un pedido.` });
  const delivery = d.delivery === "pickup" ? "pickup" : "ship";
  let ship: Addr | null = null;
  if (delivery === "ship") {
    ship = toAddr(d.ship);
    ship.state = ship.state.trim().toUpperCase();
    problems.push(...addressProblems(ship, { en: "ship-to", it: "envío" }));
  } else if (!(PICKUP_SITES as readonly string[]).includes(d.pickup_site)) {
    problems.push({ en: "Pick-up: choose Miraflores or Barranco.", it: "Recojo: elige el punto de recojo." });
  }
  const follow = ISO.test(d.follow_up_on ?? "") && d.follow_up_on >= today ? d.follow_up_on : addDays(today, 10);
  if (problems.length) return { ok: false, problems };
  const labels = LABEL_OPTIONS.filter((l) => (d.labels ?? []).includes(l));
  return {
    ok: true,
    sample: {
      company_id: d.company_id || null, contact_id: d.contact_id || null, deal_id: d.deal_id || null,
      request_name: t(d.request_name, 120) || recipient,
      recipient, phone: t(d.phone, 40), delivery, ship_kind: d.ship_kind === "other" ? "other" : "account", ship,
      pickup_site: delivery === "pickup" ? d.pickup_site : "",
      needed_by: needed, labels: labels.includes("none") ? ["none"] : labels, label_other: t(d.label_other, 120),
      catalogs: (CATALOG_OPTIONS as readonly string[]).filter((c) => (d.catalogs ?? []).includes(c)), catalog_other: t(d.catalog_other, 120),
      items, note: (typeof d.note === "string" ? d.note.trim() : "").slice(0, 1500), follow_up_on: follow,
      rush: needed < addDays(today, SAMPLE_LEAD_DAYS),
    },
  };
}

/** "10 × 3 oz · 1.87 lb case" → units per box 10, net weight "3 oz". */
export function parsePack(pack: string | null | undefined): { perBox: number | null; weight: string } {
  const m = (pack ?? "").match(/^\s*(\d+(?:\.\d+)?)\s*[×x/]\s*([\d.]+\s*(?:oz|lbs?))/i);
  if (!m) return { perBox: null, weight: "" };
  return { perBox: Number(m[1]), weight: m[2].replace(/\s+/g, " ").replace(/lbs$/i, "lb") };
}

/** The section of the paper form an item sits in (Slow-cured bulk, Pre-sliced retail, Food service, …). */
export function sampleGroup(p: { sku?: string | null; name?: string | null; category?: string | null; brand?: string | null; format?: string | null }): string {
  const f: ProductFormat = formatOf(p);
  const heritage = brandLineOf(p) === "italian_heritage";
  const fresh = brandLineOf(p) === "fresh_slice";
  if (/nduja/i.test(p.name ?? "") && f !== "chub") return "NDUJA";
  if (/\bMIA\b|plant[-\s]*based/i.test(`${p.name} ${p.brand}`)) return "MIA VEGAN";
  if (f === "bulk") return heritage ? "DOMESTIC LINE" : /cotto|mortadella|cotta/i.test(p.name ?? "") ? "SLOW-COOKED" : "SLOW-CURED";
  if (f === "chub") return "CHUBS";
  if (f === "strips") return "STRIPS";
  if (fresh) return "FRESH SLICE";
  if (heritage) return "PRE-SLICED DOMESTIC LINE";
  if (/antipast|tapas|snack|solo/i.test(p.name ?? "")) return "ANTIPASTI & SNACKS";
  if (f === "food_service") return "FOOD SERVICE";
  return "PRE-SLICED RETAIL";
}

export interface SampleRow { group: string; sku: string; name: string; weight: string; perBox: number | null; perPallet: number | null; units: number }

/** The picked items as rows of the form, grouped like the paper form, item code order inside a group. */
export function sampleRows(items: SampleItem[], catalog: { sku: string | null; name: string; category?: string | null; brand?: string | null; format?: string | null; pack_size?: string | null; cases_per_pallet?: number | null }[]): SampleRow[] {
  const bySku = new Map(catalog.filter((p) => p.sku).map((p) => [p.sku!.toUpperCase(), p]));
  const rows = items.map((i) => {
    const p = i.sku ? bySku.get(i.sku.toUpperCase()) : undefined;
    const pk = parsePack(p?.pack_size);
    return { p: p ?? { sku: i.sku || null, name: i.name }, row: { group: p ? sampleGroup(p) : "NEW ITEM", sku: p?.sku ?? i.sku, name: p?.name ?? i.name, weight: pk.weight, perBox: pk.perBox, perPallet: p?.cases_per_pallet ?? null, units: i.units } };
  });
  const order = (g: string) => GROUP_ORDER.indexOf(g) === -1 ? 99 : GROUP_ORDER.indexOf(g);
  return rows.sort((a, b) => order(a.row.group) - order(b.row.group) || compareByFormatThenSku(a.p, b.p)).map((x) => x.row);
}
const GROUP_ORDER = ["SLOW-CURED", "SLOW-COOKED", "PRE-SLICED RETAIL", "FOOD SERVICE", "ANTIPASTI & SNACKS", "STRIPS", "CHUBS", "MIA VEGAN", "FRESH SLICE", "DOMESTIC LINE", "PRE-SLICED DOMESTIC LINE", "NDUJA", "NEW ITEM"];

export interface SampleInfo { account: string | null; rep: string; repEmail: string | null; date: string }

export const usDay = (iso: string) => (ISO.test(iso) ? `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}` : iso);

export function deliveryText(s: CleanSample): string {
  return s.delivery === "pickup" ? `Pick-up at ${s.pickup_site}` : formatAddress(s.ship);
}

export function labelsText(s: Pick<CleanSample, "labels" | "label_other">): string {
  return [...s.labels.map((l) => LABEL_TEXT[l].en), s.label_other && `Other: ${s.label_other}`].filter(Boolean).join(", ");
}
export function catalogsText(s: Pick<CleanSample, "catalogs" | "catalog_other">): string {
  return [...s.catalogs, s.catalog_other && `Other: ${s.catalog_other}`].filter(Boolean).join(", ");
}

/** One line for the activity log and the follow-up task: "SA0022 Nduja 6.53oz × 2; …". */
export function sampleSummary(items: SampleItem[]): string {
  return items.map((i) => `${i.sku ? `${i.sku} ` : ""}${i.name} × ${i.units}`).join("; ");
}

export function sampleFileName(s: Pick<CleanSample, "request_name">, date: string): string {
  const name = s.request_name.replace(/[\\/:*?"<>|\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
  return `Sample request ${date} - ${name || "samples"}.xlsx`;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The email customer service receives, in English (customer service works in English). */
export function sampleEmail(s: CleanSample, rows: SampleRow[], info: SampleInfo): { subject: string; text: string; html: string } {
  const subject = `${s.rush ? "[RUSH] " : ""}Sample request: ${s.request_name}${info.account && !s.request_name.includes(info.account) ? ` (${info.account})` : ""} - arrive by ${usDay(s.needed_by)}`;
  const fields: [string, string][] = [
    ["Account Executive", info.rep],
    ["Sample request", s.request_name],
    ...(info.account ? [["Account", info.account] as [string, string]] : []),
    ["Must arrive by", `${usDay(s.needed_by)}${s.rush ? " (less than one week: rush)" : ""}`],
    [s.delivery === "pickup" ? "Pick-up" : "Ship to", s.delivery === "pickup" ? s.pickup_site : `Attn: ${s.recipient}, ${formatAddress(s.ship)}`],
    ["Contact", s.recipient],
    ["Phone", s.phone || "-"],
    ["Labels", labelsText(s) || "-"],
    ["Catalogs", catalogsText(s) || "-"],
  ];
  const lines = rows.map((r) => `- ${r.sku ? `${r.sku} ` : ""}${r.name}: ${r.units} unit${r.units === 1 ? "" : "s"}`);
  const text = [
    "Hi,", "", "Please prepare these samples. The full request form is attached (Excel).", "",
    ...fields.map(([k, v]) => `${k}: ${v}`), "", "Samples:", ...lines,
    ...(s.note ? ["", `Notes: ${s.note}`] : []), "", `Thank you,`, info.rep, "", "Sent from Tudela Draws CRM",
  ].join("\n");
  const td = "padding:4px 10px;border-bottom:1px solid #e7e5e4;font:13px Arial,sans-serif";
  const html = `<div style="font:14px Arial,sans-serif;color:#1c1917">
<p>Hi,</p><p>Please prepare these samples. The full request form is attached (Excel).</p>
${s.rush ? `<p style="background:#fef3c7;padding:6px 10px;border-radius:6px"><b>Rush:</b> needed in less than one week.</p>` : ""}
<table style="border-collapse:collapse;margin:8px 0">${fields.map(([k, v]) => `<tr><td style="${td};color:#78716c;font-weight:bold">${esc(k)}</td><td style="${td}">${esc(v)}</td></tr>`).join("")}</table>
<table style="border-collapse:collapse;margin:8px 0"><tr style="background:#f5f0eb"><th style="${td};text-align:left">Item #</th><th style="${td};text-align:left">Item</th><th style="${td};text-align:right">Units</th></tr>
${rows.map((r) => `<tr><td style="${td}">${esc(r.sku || "")}</td><td style="${td}">${esc(r.name)}</td><td style="${td};text-align:right"><b>${r.units}</b></td></tr>`).join("")}</table>
${s.note ? `<p><b>Notes:</b> ${esc(s.note).replace(/\n/g, "<br>")}</p>` : ""}
<p>Thank you,<br>${esc(info.rep)}</p><p style="color:#a8a29e;font-size:12px">Sent from Tudela Draws CRM</p></div>`;
  return { subject, text, html };
}
