// The Excel customer service receives for a sample request (Maurizio, 14 Dec 2026): the same
// layout as the team's "Sample Request Form" (instructions, request details, the internal
// processing block customer service fills in, then the SAMPLES table), with only the items picked.

import type ExcelJSType from "exceljs";
import { catalogsText, deliveryText, labelsText, LABEL_TEXT, PICKUP_SITES, usDay, type CleanSample, type SampleInfo, type SampleRow } from "./sample-request";
import { formatAddress } from "./orders";

const RED = "FF8F1D1D";
const HEAD = "FFF5F0EB";
const FILL_IN = "FFFFF8E1";
const LINE = "FFD6D3D1";
const MUTED = "FF78716C";
const fill = (argb: string) => ({ type: "pattern" as const, pattern: "solid" as const, fgColor: { argb } });
const thin = { style: "thin" as const, color: { argb: LINE } };
const box = { top: thin, left: thin, bottom: thin, right: thin };
const tick = (on: boolean) => (on ? "☒" : "☐");

export async function sampleWorkbook(s: CleanSample, rows: SampleRow[], info: SampleInfo): Promise<Uint8Array> {
  const ExcelJS = (await import("exceljs")).default as unknown as typeof ExcelJSType;
  const wb = new ExcelJS.Workbook();
  wb.creator = "Tudela Draws CRM";
  wb.created = new Date();
  const year = info.date.slice(0, 4);
  const ws = wb.addWorksheet(`${year} Sample Request Form`.slice(0, 31), {
    pageSetup: { orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 } },
    views: [{ showGridLines: false }],
  });
  // Same columns as the paper form: section, Item Name, Item #, Net weight, Units/box, Box/pallet, Units, Production Site
  ws.columns = [{ width: 18 }, { width: 46 }, { width: 13 }, { width: 13 }, { width: 10 }, { width: 11 }, { width: 9 }, { width: 20 }];
  const font = (bold = false, size = 10, color?: string) => ({ name: "Arial", size, bold, ...(color ? { color: { argb: color } } : {}) });
  const set = (ref: string, value: ExcelJSType.CellValue, o: { bold?: boolean; size?: number; color?: string; fill?: string; align?: "left" | "right" | "center"; wrap?: boolean; border?: boolean } = {}) => {
    const c = ws.getCell(ref);
    c.value = value;
    c.font = font(o.bold, o.size ?? 10, o.color);
    if (o.fill) c.fill = fill(o.fill);
    c.alignment = { horizontal: o.align ?? "left", vertical: "middle", wrapText: !!o.wrap };
    if (o.border) c.border = box;
    return c;
  };
  const merge = (r: string) => ws.mergeCells(r);
  const field = (row: number, label: string, value: string, o: { fillIn?: boolean; height?: number } = {}) => {
    merge(`A${row}:B${row}`);
    set(`A${row}`, label, { bold: true, size: 9, color: MUTED });
    merge(`C${row}:H${row}`);
    set(`C${row}`, value, { fill: o.fillIn ? FILL_IN : undefined, border: true, wrap: true });
    if (o.height) ws.getRow(row).height = o.height;
  };

  set("B1", `${year} SAMPLES REQUEST FORM`, { bold: true, size: 16, color: RED });
  ws.getRow(1).height = 26;
  set("B2", "Sample Request Form – Instructions", { bold: true });
  const steps = [
    "A lead time of one (1) week is required from the receipt of a fully completed request form. This timeframe is necessary to allow for product preparation, transfer to the shipping facility, consolidation, and shipment.",
    "Only the items requested are listed below.",
    "Any additional comments or clarifications are in the “Notes” section of the form.",
    "Requests for new items are listed at the end of the form, in the New item section.",
  ];
  steps.forEach((txt, i) => { const r = 3 + i; set(`A${r}`, `${i + 1})`, { size: 9, align: "right" }); merge(`B${r}:H${r}`); set(`B${r}`, txt, { size: 9, wrap: true, color: MUTED }); ws.getRow(r).height = i === 0 ? 26 : 14; });

  let r = 8;
  if (s.rush) { merge(`A${r}:H${r}`); set(`A${r}`, "RUSH: must arrive in less than one week", { bold: true, color: "FF78350F", fill: "FFFEF3C7" }); r++; }
  field(r++, "SALES REP REQUESTING SAMPLE NAME:", info.rep);
  field(r++, "SAMPLE REQUEST ID NAME:", [s.request_name, info.account && !s.request_name.includes(info.account) ? `(${info.account})` : ""].filter(Boolean).join(" "));
  field(r++, "MUST ARRIVE DATE:", `by ${usDay(s.needed_by)}`);
  field(r++, "SHIP TO ADDRESS:", s.delivery === "ship" ? `Attn: ${s.recipient}\n${formatAddress(s.ship)}` : "-", { height: s.delivery === "ship" ? 30 : undefined });
  field(r++, "CONTACT NAME:", s.recipient);
  field(r++, "PHONE NUMBER:", s.phone);
  field(r++, "FOR PICK-UP, Specify Date, Time and Location:", s.delivery === "pickup" ? `${PICKUP_SITES.map((p) => `${tick(s.pickup_site === p)} ${p}`).join("   ")}   ·   Date ${usDay(s.needed_by)}` : `${PICKUP_SITES.map((p) => `☐ ${p}`).join("   ")}`);
  field(r++, "ITEMS LABELING OPTIONS:", [...(Object.keys(LABEL_TEXT) as (keyof typeof LABEL_TEXT)[]).map((k) => `${tick(s.labels.includes(k))} ${LABEL_TEXT[k].en}`), s.label_other && `Other: ${s.label_other}`].filter(Boolean).join("   "));
  field(r++, "CATALOGS:", [...["Toallas", "Polos", "Gorras", "Mouse pads"].map((c) => `${tick(s.catalogs.includes(c))} ${c}`), s.catalog_other && `Other: ${s.catalog_other}`].filter(Boolean).join("   "));
  field(r++, "NOTES:", s.note, { height: s.note ? Math.min(90, 16 + Math.ceil(s.note.length / 90) * 13) : 30 });

  r++;
  merge(`A${r}:H${r}`); set(`A${r}`, "PROCESSING INFO (Internal Use Only)", { bold: true, color: "FFFFFFFF", fill: RED }); r++;
  field(r++, "LOCATION OF SHIPMENT:", "☐ Miraflores   ☐ Barranco", { fillIn: true });
  field(r++, "DATE OF SHIPMENT:", "MM/DD/YY", { fillIn: true });
  field(r++, "SHIPPING VECTOR:", "☐ UPS Overnight   ☐ UPS 2 Days   ☐ UPS Ground   ☐ Customer PO   Specify:", { fillIn: true });
  field(r++, "Cost of Shipment:", "$", { fillIn: true });

  r++;
  merge(`A${r}:H${r}`); set(`A${r}`, "SAMPLES", { bold: true, color: "FFFFFFFF", fill: RED }); r++;
  const heads = ["", "Item Name", "Item #", "Net weight", "Units/box", "Box/pallet", "Units", "Production Site (Internal Use Only)"];
  heads.forEach((h, i) => set(`${"ABCDEFGH"[i]}${r}`, h, { bold: true, size: 9, fill: HEAD, border: true, wrap: true, align: i >= 3 && i <= 6 ? "center" : "left" }));
  ws.getRow(r).height = 26;
  r++;
  let last = "";
  for (const row of rows) {
    const vals: ExcelJSType.CellValue[] = [row.group === last ? "" : row.group, row.name, row.sku, row.weight, row.perBox, row.perPallet, row.units, ""];
    vals.forEach((v, i) => set(`${"ABCDEFGH"[i]}${r}`, v ?? "", { border: true, bold: i === 0 || i === 6, size: i === 0 ? 9 : 10, align: i >= 3 && i <= 6 ? "center" : "left", fill: i === 7 ? FILL_IN : undefined, wrap: i === 1 }));
    last = row.group;
    r++;
  }
  merge(`A${r}:F${r}`); set(`A${r}`, "Total units", { bold: true, align: "right" });
  set(`G${r}`, rows.reduce((a, x) => a + x.units, 0), { bold: true, align: "center", border: true });
  r += 2;
  merge(`A${r}:H${r}`); set(`A${r}`, `Sent from Tudela Draws CRM on ${usDay(info.date)} by ${info.rep}${info.repEmail ? ` (${info.repEmail})` : ""} · ${deliveryText(s)} · Labels: ${labelsText(s) || "-"} · Catalogs: ${catalogsText(s) || "-"}`, { size: 8, color: MUTED, wrap: true });
  ws.getRow(r).height = 24;

  const buf = await wb.xlsx.writeBuffer();
  return new Uint8Array(buf as ArrayBuffer);
}
