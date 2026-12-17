// The Excel sales order customer service receives (Renee, 14 Dec 2026). It merges her template
// (purchase-order layout: order details, ship-to / bill-to side by side, order items with item #,
// summary, notes and an authorization block CS signs) with the CRM's clean order (one look, case
// pack, weight, Regular/Promotion per line, nothing to fill in by the rep).
// Line totals and the summary are real Excel formulas, so CS can change a quantity and see the total.

import type ExcelJSType from "exceljs";
import { priceTypeText, shippingText, splitAddress, usDate, type CleanOrder, type OrderEmailInfo } from "./orders";

const RED = "FF095A61";
const BAND = "FF8F1D1D";
const HEAD = "FFF5F0EB";
const SOFT = "FFFAFAF9";
const FILL_IN = "FFFFF8E1"; // cells customer service fills in
const LINE = "FFD6D3D1";
const MUTED = "FF78716C";

const fill = (argb: string) => ({ type: "pattern" as const, pattern: "solid" as const, fgColor: { argb } });
const thin = { style: "thin" as const, color: { argb: LINE } };
const box = { top: thin, left: thin, bottom: thin, right: thin };
const MONEY = '"$"#,##0.00';

export async function orderWorkbook(o: CleanOrder, info: OrderEmailInfo): Promise<Uint8Array> {
  const ExcelJS = (await import("exceljs")).default as unknown as typeof ExcelJSType;
  const wb = new ExcelJS.Workbook();
  wb.creator = "Tudela Draws CRM";
  wb.created = new Date();
  const ws = wb.addWorksheet("Sales Order", {
    pageSetup: { orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 } },
    views: [{ showGridLines: false }],
  });
  // A margin, then: #, Item #, Description, Case pack, Cases, Weight, Unit price, Price, Line total
  ws.columns = [
    { width: 2 }, { width: 5 }, { width: 11 }, { width: 44 }, { width: 18 }, { width: 8 }, { width: 11 }, { width: 13 }, { width: 11 }, { width: 14 }, { width: 2 },
  ];
  const C = { n: "B", item: "C", desc: "D", pack: "E", qty: "F", lb: "G", price: "H", type: "I", total: "J" };
  const font = (bold = false, size = 10, color?: string) => ({ name: "Arial", size, bold, ...(color ? { color: { argb: color } } : {}) });

  const set = (ref: string, value: ExcelJSType.CellValue, opts: { bold?: boolean; size?: number; color?: string; fill?: string; align?: "left" | "right" | "center"; fmt?: string; border?: boolean; wrap?: boolean } = {}) => {
    const c = ws.getCell(ref);
    c.value = value;
    c.font = font(opts.bold, opts.size ?? 10, opts.color);
    if (opts.fill) c.fill = fill(opts.fill);
    c.alignment = { horizontal: opts.align ?? "left", vertical: "middle", wrapText: !!opts.wrap };
    if (opts.fmt) c.numFmt = opts.fmt;
    if (opts.border) c.border = box;
    return c;
  };
  const merge = (range: string) => ws.mergeCells(range);
  const band = (row: number, from: string, to: string, title: string) => {
    merge(`${from}${row}:${to}${row}`);
    set(`${from}${row}`, title, { bold: true, color: "FFFFFFFF", fill: BAND, size: 10 });
    ws.getRow(row).height = 18;
  };
  const field = (row: number, labelCol: string, valueFrom: string, valueTo: string, label: string, value: string | null, fillIn = false) => {
    set(`${labelCol}${row}`, label, { bold: true, color: MUTED, size: 9 });
    if (valueFrom !== valueTo) merge(`${valueFrom}${row}:${valueTo}${row}`);
    set(`${valueFrom}${row}`, value ?? "", { fill: fillIn ? FILL_IN : SOFT, border: true });
  };

  const no = info.orderNo ?? "Assigned when sent";
  // Header
  merge("B2:E2"); set("B2", "Tudela Draws", { bold: true, size: 18, color: RED });
  merge("F2:J2"); set("F2", "SALES ORDER", { bold: true, size: 18, align: "right" });
  ws.getRow(2).height = 28;
  merge("B3:E3"); set("B3", "1674 W Garden Rd, Vineland, NJ 08360 · 732-901-0949 · Sent from Tudela Draws CRM", { size: 9, color: MUTED });
  merge("F3:J3"); set("F3", `No. ${no}`, { bold: true, align: "right" });
  merge("F4:J4"); set("F4", `Date ${usDate(info.date) ?? ""}`, { align: "right" });

  // Under the minimum order (joe, 14 Dec 2026): a warning block on top, so customer service sees it first.
  let top = 6;
  const warn = o.warnings ?? [];
  if (warn.length) {
    band(top, "B", "J", "BELOW MINIMUM ORDER: sent anyway by the Account Executive, please review");
    ws.getCell(`B${top}`).fill = fill("FFD97706");
    for (const w of warn) {
      top++;
      merge(`B${top}:J${top}`);
      set(`B${top}`, `⚠ ${w.en}`, { wrap: true, fill: "FFFFFBEB", color: "FF78350F", size: 9 });
      ws.getRow(top).height = w.en.length > 110 ? 28 : 16;
    }
    top += 2;
  }

  // Customer and order details
  band(top, "B", "E", "CUSTOMER");
  band(top, "G", "J", "ORDER DETAILS");
  const buyer = [info.contact, info.contactPhone].filter(Boolean).join(" · ") || null;
  const left: [string, string | null][] = [
    ["Account", info.account],
    ["Customer code", info.customerCode],
    ["Buyer", buyer],
    ["Buyer email", info.contactEmail ?? null],
    ["Price list", info.priceList],
    ["Account Executive", info.rep],
    ["Account Executive email", info.repEmail],
  ];
  const right: [string, string | null][] = [
    ["SO number", no],
    ["Order date", usDate(info.date)],
    ["Customer PO", o.po_number],
    ["Required by", usDate(o.delivery_date)],
    ["Payment terms", o.payment_terms ?? "Account's usual terms"],
    ["Shipping", shippingText(o, info.priceList)],
    ["Total cases", o.total_cases ? String(o.total_cases) : null],
  ];
  left.forEach(([k, v], i) => field(top + 1 + i, "B", "C", "E", k, v));
  right.forEach(([k, v], i) => field(top + 1 + i, "G", "H", "J", k, v));

  // Ship to / bill to (Renee's order: ship-to on the left)
  let r = top + 1 + left.length + 1;
  band(r, "B", "E", "SHIP TO");
  band(r, "G", "J", "BILL TO");
  const sameShip = !o.ship_to || o.ship_to === o.bill_to;
  const shipA = splitAddress(sameShip ? o.bill_to : o.ship_to);
  const billA = splitAddress(o.bill_to);
  const addrRows: [string, string | null, string | null][] = [
    ["Name / Company", info.account, info.account],
    ["Address", shipA.street || null, billA.street || null],
    ["City / State / ZIP", shipA.cityLine || null, billA.cityLine || null],
    ["Contact / Phone", buyer, buyer],
  ];
  addrRows.forEach(([k, s, b], i) => { field(r + 1 + i, "B", "C", "E", k, s); field(r + 1 + i, "G", "H", "J", k, b); });
  r += addrRows.length + 2;

  // Order items
  band(r, "B", "J", "ORDER ITEMS");
  r++;
  const heads: [string, string, "left" | "right" | "center"][] = [
    [C.n, "#", "center"], [C.item, "Item #", "left"], [C.desc, "Description", "left"], [C.pack, "Case pack", "left"], [C.qty, "Cases", "right"],
    [C.lb, "Weight lb", "right"], [C.price, "Unit price", "right"], [C.type, "Price", "center"], [C.total, "Line total", "right"],
  ];
  for (const [col, h, al] of heads) set(`${col}${r}`, h, { bold: true, fill: HEAD, border: true, align: al, size: 9 });
  ws.getRow(r).height = 18;
  const first = r + 1;
  o.lines.forEach((l, i) => {
    const row = first + i;
    const perLb = l.price_unit === "lb";
    set(`${C.n}${row}`, i + 1, { border: true, align: "center" });
    set(`${C.item}${row}`, l.sku ?? "", { border: true });
    set(`${C.desc}${row}`, l.description, { border: true, wrap: true });
    set(`${C.pack}${row}`, l.pack ?? "", { border: true, size: 9 });
    set(`${C.qty}${row}`, l.qty, { border: true, align: "right", bold: true });
    // Weight follows the cases when the case weight is known.
    const caseLb = l.lbs != null && l.qty ? Math.round((l.lbs / l.qty) * 100000) / 100000 : null;
    set(`${C.lb}${row}`, caseLb != null ? { formula: `${C.qty}${row}*${caseLb}`, result: l.lbs ?? 0 } : "", { border: true, align: "right", fmt: "#,##0.0" });
    set(`${C.price}${row}`, l.unit_price ?? "price list", { border: true, align: "right", fmt: perLb ? `${MONEY}" /lb"` : `${MONEY}" /cs"` });
    set(`${C.type}${row}`, priceTypeText(l), { border: true, align: "center", size: 9, bold: l.price_type === "promo", color: l.price_type === "promo" ? "FF92400E" : undefined, fill: l.price_type === "promo" ? "FFFEF3C7" : undefined });
    const f = l.unit_price == null ? null : perLb ? (caseLb != null ? `${C.lb}${row}*${C.price}${row}` : null) : `${C.qty}${row}*${C.price}${row}`;
    set(`${C.total}${row}`, f ? { formula: `ROUND(${f},2)`, result: l.amount ?? 0 } : "", { border: true, align: "right", fmt: MONEY });
    ws.getRow(row).height = l.description.length > 48 ? 28 : 18;
  });
  const last = first + Math.max(o.lines.length, 1) - 1;
  r = last + 1;
  merge(`${C.n}${r}:${C.pack}${r}`);
  set(`${C.n}${r}`, "Totals", { bold: true, align: "right", fill: HEAD, border: true });
  set(`${C.qty}${r}`, { formula: `SUM(${C.qty}${first}:${C.qty}${last})`, result: o.total_cases }, { bold: true, align: "right", fill: HEAD, border: true });
  set(`${C.lb}${r}`, { formula: `SUM(${C.lb}${first}:${C.lb}${last})`, result: o.lines.reduce((a, l) => a + (l.lbs ?? 0), 0) }, { bold: true, align: "right", fill: HEAD, border: true, fmt: "#,##0.0" });
  set(`${C.price}${r}`, "", { fill: HEAD, border: true });
  set(`${C.type}${r}`, "", { fill: HEAD, border: true });
  set(`${C.total}${r}`, { formula: `SUM(${C.total}${first}:${C.total}${last})`, result: o.total ?? 0 }, { bold: true, align: "right", fill: HEAD, border: true, fmt: MONEY });
  const totalRow = r;
  r += 1;
  const notes: string[] = [];
  if (o.estimated) notes.push("Per-lb items: weight and line total are estimated from the case weight; bill on actual weight.");
  if (o.lines.some((l) => l.unit_price == null)) notes.push("Lines marked \"price list\": use the customer's price list.");
  for (const n of notes) { merge(`B${r}:J${r}`); set(`B${r}`, n, { size: 8, color: MUTED }); r++; }
  r++;

  // Notes and order summary
  band(r, "B", "E", "NOTES / SPECIAL INSTRUCTIONS");
  band(r, "G", "J", "ORDER SUMMARY");
  merge(`B${r + 1}:E${r + 4}`);
  set(`B${r + 1}`, o.notes ?? "", { wrap: true, border: true, fill: SOFT }).alignment = { vertical: "top", horizontal: "left", wrapText: true };
  const sum: [string, ExcelJSType.CellValue, boolean][] = [
    ["Subtotal", { formula: `${C.total}${totalRow}`, result: o.total ?? 0 }, false],
    ["Discount", "", true],
    ["Shipping & handling", "", true],
    ["TOTAL DUE", { formula: `${C.total}${r + 1}-${C.total}${r + 2}+${C.total}${r + 3}`, result: o.total ?? 0 }, false],
  ];
  sum.forEach(([k, v, fillIn], i) => {
    const row = r + 1 + i;
    merge(`G${row}:I${row}`);
    const top = k === "TOTAL DUE";
    set(`G${row}`, k, { bold: true, color: top ? "FFFFFFFF" : undefined, fill: top ? RED : undefined, align: "right" });
    set(`${C.total}${row}`, v, { bold: top, border: true, align: "right", fmt: MONEY, fill: top ? "FFFDECEA" : fillIn ? FILL_IN : SOFT });
  });
  r += 6;

  // Authorization (Renee's block): the rep prepared it, customer service approves it.
  band(r, "B", "J", "AUTHORIZATION");
  field(r + 1, "B", "C", "E", "Prepared by", info.rep);
  field(r + 1, "G", "H", "J", "Date", usDate(info.date));
  field(r + 2, "B", "C", "E", "Approved by (CS)", null, true);
  field(r + 2, "G", "H", "J", "Date", null, true);
  merge(`B${r + 4}:J${r + 4}`);
  set(`B${r + 4}`, "Yellow cells are for customer service. Change a quantity and the line and order totals update.", { size: 8, color: MUTED });

  ws.pageSetup.printArea = `A1:K${r + 4}`;
  const buf = await wb.xlsx.writeBuffer();
  return new Uint8Array(buf as ArrayBuffer);
}

export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
