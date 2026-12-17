"use client";

import { useState, useTransition } from "react";
import { Upload } from "lucide-react";
import { importOrders, loadDeskHolds, setOrderRules, setOrdersEmail } from "@/app/actions/orders";
import { setSamplesCc } from "@/app/actions/samples";
import type { OrderRules } from "@/lib/moq";
import { parseOrderSheet } from "@/lib/orders";
import { readSheet } from "@/lib/read-sheet";
import { Button, Card, Input } from "@/components/ui";

/** Team page (admin): where New order emails go, and loading past sales into each account's order history. */
export function OrdersSettings({ lang, email, rules, samplesCc = "" }: { lang: "en" | "it"; email: string; rules: OrderRules; samplesCc?: string }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [to, setTo] = useState(email);
  const [msg, setMsg] = useState("");
  const [imp, setImp] = useState("");
  const [holdMsg, setHoldMsg] = useState("");
  /** The order desk's daily holds file (crm-holds.json): orders customer service can't enter yet. */
  const loadHolds = (f: File) => start(async () => {
    try {
      const r = await loadDeskHolds(JSON.parse(await f.text()));
      setHoldMsg(r.error ?? L(`${r.held} order${r.held === 1 ? "" : "s"} put on hold; each Account Executive has an alert.${r.unmatched?.length ? ` Not found in the CRM (sent another way): ${r.unmatched.join(", ")}.` : ""}${r.skipped ? ` ${r.skipped} entries skipped (no reason or no SO/PO).` : ""}`,
        `${r.held} pedidos puestos en espera; cada vendedor tiene un aviso.${r.unmatched?.length ? ` No encontrados en el CRM: ${r.unmatched.join(", ")}.` : ""}`));
    } catch { setHoldMsg(L("That isn't the order desk's holds file (crm-holds.json).", "No es el archivo de pedidos en espera (crm-holds.json).")); }
  });
  const [moq, setMoq] = useState(String(rules.moq));
  const [bulkMin, setBulkMin] = useState(String(rules.bulkMin));
  const [ruleMsg, setRuleMsg] = useState("");
  const saveRules = () => start(async () => { const r = await setOrderRules(Number(moq), Number(bulkMin)); setRuleMsg(r.error ?? L("Saved. Orders under these minimums get a warning.", "Guardado. Los pedidos bajo estos mínimos reciben un aviso.")); });
  const [pending, start] = useTransition();
  const [cc, setCc] = useState(samplesCc);
  const [ccMsg, setCcMsg] = useState("");
  const saveCc = () => start(async () => { const r = await setSamplesCc(cc); setCcMsg(r.error ?? L("Saved. Sample requests copy these addresses.", "Guardado. Las solicitudes de muestras van con copia a estas direcciones.")); });

  const save = () => start(async () => { const r = await setOrdersEmail(to); setMsg(r.error ?? L("Saved. New orders go to these addresses.", "Guardado. Los nuevos pedidos van a estas direcciones.")); });
  const load = (f: File) => start(async () => {
    setImp(L("Reading the file…", "Leyendo el archivo…"));
    try {
      const sheet = await readSheet(f);
      const { orders, skipped, columns } = parseOrderSheet(sheet.headers, sheet.rows);
      if (columns.date < 0 || columns.qty < 0 || (columns.customer < 0 && columns.code < 0)) { setImp(L("Couldn't find the date, customer and quantity columns. Use the sales report by item (one row per invoice line).", "No encuentro las columnas fecha, cliente y cantidad. Usa el reporte de ventas por artículo (una fila por línea de factura).")); return; }
      const r = await importOrders(orders, f.name);
      if (r.error) { setImp(r.error); return; }
      setImp(L(`Loaded ${r.created} orders (${r.lines} lines) from ${f.name}.${skipped ? ` ${skipped} rows skipped (no date, customer or quantity).` : ""}${r.unmatched?.length ? ` Not in the CRM, skipped: ${r.unmatched.join(", ")}.` : ""} Loading the same file again replaces it.`,
        `Se cargaron ${r.created} pedidos (${r.lines} líneas) de ${f.name}.${skipped ? ` ${skipped} filas omitidas (sin fecha, cliente o cantidad).` : ""}${r.unmatched?.length ? ` No están en el CRM, omitidos: ${r.unmatched.join(", ")}.` : ""} Volver a subir el mismo archivo lo reemplaza.`));
    } catch (e) { const m = e instanceof Error ? e.message : String(e); setImp(m === "xls" ? L("That is an old .xls file. Open it in Excel and “Save as” .xlsx (or CSV), then load it again.", "Es un archivo .xls antiguo. Ábrelo en Excel y “Guardar como” .xlsx (o CSV), luego súbelo de nuevo.") : m); }
  });

  return (
    <Card title={L("Orders", "Pedidos")}>
      <div className="space-y-4 text-sm">
        <div className="space-y-1.5">
          <p className="font-medium">{L("Customer service email", "Correo del equipo de pedidos")}</p>
          <p className="text-xs text-muted">{L("Every “New order” an Account Executive sends from an account goes here, from the Account Executive's own mailbox. For more than one address, separate them with commas.", "Cada “Nuevo pedido” que envía un vendedor llega aquí, desde su bandeja de correo. Para varias direcciones, sepáralas con una coma.")}</p>
          <div className="flex flex-wrap gap-2"><Input type="email" multiple value={to} onChange={(e) => setTo(e.target.value)} placeholder="orders@tudeladraws.com, …" className="max-w-md flex-1" /><Button size="sm" disabled={pending} onClick={save}>{L("Save", "Guardar")}</Button></div>
          {msg && <p className="text-xs text-muted">{msg}</p>}
        </div>
        <div className="space-y-1.5">
          <p className="font-medium">{L("Sample requests: copy to", "Solicitudes de muestras: copia a")}</p>
          <p className="text-xs text-muted">{L("Sample requests go to the customer service email above, with these people copied (the sales manager by default). Separate several with commas; leave empty for nobody.", "Las solicitudes de muestras van al correo del equipo de pedidos de arriba, con estas personas en copia (por defecto el encargado de ventas). Separa varias direcciones con una coma; vacío para nadie.")}</p>
          <div className="flex flex-wrap gap-2"><Input type="email" multiple value={cc} onChange={(e) => setCc(e.target.value)} placeholder="manager@tudeladraws.com" className="max-w-md flex-1" /><Button size="sm" disabled={pending} onClick={saveCc}>{L("Save", "Guardar")}</Button></div>
          {ccMsg && <p className="text-xs text-muted">{ccMsg}</p>}
        </div>
        <div className="space-y-1.5">
          <p className="font-medium">{L("Minimum order (MOQ)", "Pedido mínimo")}</p>
          <p className="text-xs text-muted">{L("Below these, the order form and the order customer service receives show a warning. The Account Executive can still send it. Bulk delivered also needs a full pallet (mixed is fine, sizes from the catalog); customer pickup doesn't.", "Bajo estos valores, el formulario de pedido y el pedido que recibe el equipo muestran un aviso. El vendedor igual puede enviarlo.")}</p>
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-xs text-muted">{L("Cases per item", "Unidades por artículo")}<Input inputMode="numeric" value={moq} onChange={(e) => setMoq(e.target.value.replace(/\D/g, "").slice(0, 5))} className="w-24" /></label>
            <label className="text-xs text-muted">{L("Cases per bulk item", "Unidades por artículo al por mayor")}<Input inputMode="numeric" value={bulkMin} onChange={(e) => setBulkMin(e.target.value.replace(/\D/g, "").slice(0, 5))} className="w-24" /></label>
            <Button size="sm" disabled={pending} onClick={saveRules}>{L("Save", "Guardar")}</Button>
          </div>
          {ruleMsg && <p className="text-xs text-muted">{ruleMsg}</p>}
        </div>
        <div className="space-y-1.5">
          <p className="font-medium">{L("Load past sales", "Subir ventas pasadas")}</p>
          <p className="text-xs text-muted">{L("Excel or CSV sales report, one row per invoice line (e.g. “Sales Report by Item”). Accounts are matched by customer code, then by name. Shown on each account under “What they buy”; never used to rate Account Executives.", "Reporte de ventas Excel o CSV, una fila por línea de venta. Los clientes se emparejan por código de cliente, luego por nombre. Aparece en cada cliente en “Qué compran”; nunca se usa para evaluar a los vendedores.")}</p>
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-line bg-white px-3 py-2 text-xs font-medium hover:bg-stone-50">
            <Upload size={14} /> {pending ? L("Working…", "Procesando…") : L("Choose file", "Elegir archivo")}
            <input type="file" accept=".xlsx,.xls,.csv" className="hidden" disabled={pending} onChange={(e) => { const f = e.target.files?.[0]; if (f) load(f); e.target.value = ""; }} />
          </label>
          {imp && <p className="text-xs text-muted">{imp}</p>}
        </div>
        <div className="space-y-1.5">
          <p className="font-medium">{L("Orders on hold from the order desk", "Pedidos en espera")}</p>
          <p className="text-xs text-muted">{L("The order desk's daily file (crm-holds.json) lists CRM orders customer service can't enter yet and why. Loading it puts each one on hold and alerts the Account Executive who sent it, with a reply ready for the customer.", "El archivo diario de pedidos en espera (crm-holds.json) lista los pedidos del CRM que aún no se pueden despachar. Subirlo los pone en espera y avisa al vendedor, con la respuesta lista para el cliente.")}</p>
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-line bg-white px-3 py-2 text-xs font-medium hover:bg-stone-50">
            <Upload size={14} /> {pending ? L("Working…", "Procesando…") : L("Choose crm-holds.json", "Elegir crm-holds.json")}
            <input type="file" accept=".json,application/json" className="hidden" disabled={pending} onChange={(e) => { const f = e.target.files?.[0]; if (f) loadHolds(f); e.target.value = ""; }} />
          </label>
          {holdMsg && <p className="text-xs text-muted">{holdMsg}</p>}
        </div>
      </div>
    </Card>
  );
}
