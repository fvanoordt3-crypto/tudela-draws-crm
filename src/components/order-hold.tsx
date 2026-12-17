"use client";

import { useState, useTransition } from "react";
import { Copy, Mail, PauseCircle } from "lucide-react";
import { holdOrder, markHoldReplied, releaseHold } from "@/app/actions/orders";
import { HOLD_IDS, HOLD_REASONS, csSummary, holdReply, holdSummary, splitHold, type HoldReason, type HoldReasonId } from "@/lib/order-holds";
import type { OrderRow } from "@/lib/orders";
import { Button } from "@/components/ui";

/**
 * An order customer service can't enter yet (14 Dec 2026): what is missing, a reply to the
 * customer ready to send, and "I sent the reply". Customer service (managers) release the hold.
 */
export function HeldOrder({ o, account, buyer, rep, lang, canAct, manager, onMsg }: {
  o: OrderRow; account: string; buyer: { name: string; email: string | null } | null; rep: string;
  lang: "en" | "it"; canAct: boolean; manager: boolean; onMsg: (m: string) => void;
}) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [pending, start] = useTransition();
  const [copied, setCopied] = useState(false);
  if (!o.hold) return null;
  // The order desk can flag things the CRM already settled (catalog items, catalog prices, a new
  // account with a ship-to). Those are customer service's checks, not questions for the customer.
  const { ask, forCs } = splitHold(o.hold, { lines: o.lines, shipTo: o.ship_to });
  const cs = csSummary(forCs, o.lines, lang);
  if (!ask.length) {
    return (
      <div className="space-y-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-950">
        <p className="font-semibold">{L("With customer service: nothing to ask the customer", "Al equipo de pedidos: nada que preguntar al cliente")}</p>
        <p>{L("The order desk can't enter it on its own yet. Customer service handles:", "El equipo de pedidos aún no puede procesarlo solo. El equipo se ocupa de:")}</p>
        <ul className="list-disc space-y-0.5 pl-4">{cs.map((t) => <li key={t}>{t}</li>)}</ul>
        {o.hold.note && <p>{o.hold.note}</p>}
        {manager && canAct && <button type="button" disabled={pending} onClick={() => start(async () => { const r = await releaseHold(o.id); onMsg(r.error ?? L("Hold released: the order is back with customer service to enter.", "Pedido desbloqueado: vuelve al equipo de pedidos.")); })} className="font-medium text-stone-700 underline">{L("Release hold", "Desbloquear")}</button>}
      </div>
    );
  }
  const shown = { ...o.hold, reasons: ask };
  const reply = holdReply(shown, o.lines, { account, buyer: buyer?.name ?? null, buyerEmail: buyer?.email ?? null, rep, po: o.po_number, orderNo: o.reference });
  const mailto = `mailto:${encodeURIComponent(reply.to ?? "")}?subject=${encodeURIComponent(reply.subject)}&body=${encodeURIComponent(reply.body)}`;
  const replied = (o.hold as { replied_at?: string }).replied_at;
  return (
    <div className="space-y-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950">
      <p className="font-semibold">{L("On hold: customer service can't enter this order yet", "En espera: el equipo de pedidos aún no puede procesar el pedido")}</p>
      <ul className="list-disc space-y-0.5 pl-4">{holdSummary(shown, o.lines, lang).map((t) => <li key={t}>{t}</li>)}</ul>
      {cs.length > 0 && <p className="text-amber-800">{L("Customer service also checks", "El equipo de pedidos también revisa")}: {cs.join("; ")}</p>}
      {o.hold.note && <p className="text-amber-900">{o.hold.note}</p>}
      <p className="text-amber-800">{[o.hold.by && L(`By ${o.hold.by}`, `De ${o.hold.by}`), o.hold.at && new Date(o.hold.at).toLocaleDateString(lang === "it" ? "es-PE" : "en-US"), replied && L("reply sent", "respuesta enviada")].filter(Boolean).join(" · ")}</p>
      <details className="rounded border border-amber-200 bg-white px-2 py-1.5 text-stone-800" open={!replied}>
        <summary className="cursor-pointer font-medium">{L("Reply to the customer (ready to send)", "Respuesta al cliente (lista para enviar)")}</summary>
        {reply.checkFirst && <p className="mt-1 font-medium text-red-700">{reply.checkFirst}</p>}
        <p className="mt-1"><b>{L("To", "A")}:</b> {reply.to ?? L("pick the buyer on the order (no email on file)", "sin correo del comprador")}</p>
        <p><b>{L("Subject", "Asunto")}:</b> {reply.subject}</p>
        <pre className="mt-1 whitespace-pre-wrap font-sans">{reply.body}</pre>
      </details>
      {canAct && (
        <div className="flex flex-wrap items-center gap-3">
          <a href={mailto} className="inline-flex items-center gap-1 font-medium text-brand-700 underline"><Mail size={13} /> {L("Open in my email", "Abrir en mi correo")}</a>
          <button type="button" onClick={() => { navigator.clipboard?.writeText(`${reply.subject}\n\n${reply.body}`).then(() => setCopied(true)).catch(() => {}); }} className="inline-flex items-center gap-1 font-medium text-brand-700 underline"><Copy size={13} /> {copied ? L("Copied", "Copiado") : L("Copy", "Copiar")}</button>
          {!replied && <button type="button" disabled={pending} onClick={() => start(async () => { const r = await markHoldReplied(o.id); onMsg(r.error ?? L("Marked: you replied to the customer. Customer service releases the hold when the answer is in.", "Marcado: respondiste al cliente. El equipo de pedidos desbloquea el pedido cuando llegue la respuesta.")); })} className="font-medium text-emerald-700 underline">{L("I sent the reply", "Envié la respuesta")}</button>}
          {manager && <button type="button" disabled={pending} onClick={() => start(async () => { const r = await releaseHold(o.id); onMsg(r.error ?? L("Hold released: the order is back with customer service to enter.", "Pedido desbloqueado: vuelve al equipo de pedidos.")); })} className="font-medium text-stone-700 underline">{L("Release hold", "Desbloquear")}</button>}
        </div>
      )}
    </div>
  );
}

/** Customer service (managers): put a sent order on hold with its reasons. */
export function HoldForm({ o, lang, onDone }: { o: OrderRow; lang: "en" | "it"; onDone: (m: string) => void }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<HoldReason[]>([]);
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();
  if (!open) return <button type="button" onClick={() => setOpen(true)} className="mr-3 inline-flex items-center gap-1 font-medium text-amber-800 underline"><PauseCircle size={13} /> {L("Put on hold", "Poner en espera")}</button>;
  const toggle = (id: HoldReasonId) => setRows((rs) => (rs.some((r) => r.id === id) ? rs.filter((r) => r.id !== id) : [...rs, { id, line: null, detail: "" }]));
  const patch = (id: HoldReasonId, p: Partial<HoldReason>) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...p } : r)));
  return (
    <div className="mt-1 space-y-1.5 rounded-lg border border-line bg-white p-2">
      <p className="font-medium">{L("Why can't customer service enter it?", "¿Por qué el equipo de pedidos no puede procesarlo?")}</p>
      {HOLD_IDS.map((id) => {
        const r = rows.find((x) => x.id === id);
        return (
          <div key={id} className="flex flex-wrap items-center gap-2">
            <label className="flex min-w-[14rem] items-center gap-1.5"><input type="checkbox" className="accent-brand-600" checked={!!r} onChange={() => toggle(id)} />{HOLD_REASONS[id][lang]}</label>
            {r && o.lines.length > 1 && (
              <select value={r.line ?? ""} onChange={(e) => patch(id, { line: e.target.value ? Number(e.target.value) : null })} className="rounded border border-line px-1 py-0.5">
                <option value="">{L("whole order", "todo el pedido")}</option>
                {o.lines.map((l, i) => <option key={i} value={i + 1}>{L("Line", "Fila")} {i + 1} {l.sku ?? l.description}</option>)}
              </select>
            )}
            {r && <input value={r.detail ?? ""} onChange={(e) => patch(id, { detail: e.target.value })} placeholder={L("detail (optional), e.g. we have 12 cases", "detalle (opcional)")} className="min-w-0 flex-1 rounded border border-line px-1.5 py-0.5" />}
          </div>
        );
      })}
      <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder={L("Note for the Account Executive (optional)", "Nota para el vendedor (opcional)")} className="w-full rounded border border-line px-1.5 py-1" />
      {err && <p className="text-red-700">{err}</p>}
      <div className="flex gap-2">
        <Button size="sm" disabled={pending} onClick={() => start(async () => { const r = await holdOrder(o.id, { reasons: rows, note }); if (r.error) setErr(r.error); else { setOpen(false); onDone(L("On hold. The Account Executive has an alert with a reply ready for the customer.", "En espera. El vendedor tiene un aviso con la respuesta lista.")); } })}>{L("Put on hold and alert the Account Executive", "Poner en espera y avisar")}</Button>
        <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>{L("Cancel", "Cancelar")}</Button>
      </div>
    </div>
  );
}
