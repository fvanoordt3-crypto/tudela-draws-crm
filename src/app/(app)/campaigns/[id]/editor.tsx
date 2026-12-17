"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { buildEmail } from "@/lib/campaign-email";
import { useRouter } from "next/navigation";
import { type Candidate, deleteCampaign, previewSegment, saveCampaign, sendNextBatch, sendTest, startCampaign } from "@/app/actions/campaigns";
import { Button, Card, Input, Textarea } from "@/components/ui";
import { lintCampaign } from "@/lib/campaign-lint";
import { renderMerge } from "@/lib/merge";
import { insertField, LintNotes, MergeFieldChips, SaveAsTemplate } from "@/components/email-tools";
import type { Segment, ShowOption } from "@/lib/campaign-segment";
import { AttachFiles } from "@/components/attach-files";
import { fileKind } from "@/lib/email-attachments";
import { Recipients } from "./recipients";
import { hasSignature, useMySignature } from "@/components/use-signature";
import { withSignature } from "@/lib/signature";

type Preview = { count: number; total: number; excluded: { noEmail: number; badEmail: number; optedOut: number; recent: number }; sample: { name: string; company: string; email: string }[]; candidates: Candidate[]; matched: number } | null;

export function Editor({ lang, id, status, initial, manager, reps, canSend, ready, cap, stats, problems, meName, shows, missing, sendInfo }: {
  lang: "en" | "it"; id: string; status: "draft" | "sending" | "sent"; initial: { name: string; subject: string; body: string; segment: Segment };
  manager: boolean; reps: { id: string; name: string }[]; canSend: boolean; ready: boolean; cap: number;
  stats: { sent: number; failed: number; skipped: number; queued: number }; problems: { email: string; why: string }[]; meName: string;
  shows: ShowOption[]; missing: string[]; sendInfo: { via: "gmail" | "outlook" | "service" | null; email?: string; cap: number; usedToday: number; needsSendPermission: boolean; brokenReason?: string };
}) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const router = useRouter();
  const [name, setName] = useState(initial.name);
  const [subject, setSubject] = useState(initial.subject);
  const [body, setBody] = useState(initial.body);
  const [seg, setSeg] = useState<Segment>(initial.segment);
  const [preview, setPreview] = useState<Preview>(null);
  const [msg, setMsg] = useState("");
  const [progress, setProgress] = useState<{ sent: number; failed: number; left: number; nextIn?: number } | null>(null);
  const [pending, start] = useTransition();
  const [saved, setSaved] = useState(true);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const subjRef = useRef<HTMLInputElement>(null);
  const locked = status !== "draft";

  const lint = useMemo(() => lintCampaign(subject, body), [subject, body]);
  const mySig = useMySignature();
  const sigOn = hasSignature(mySig.signature);
  const blocked = lint.some((l) => l.level === "block");

  // Count who would get it, a moment after the filters change.
  useEffect(() => {
    if (locked) return;
    const t = setTimeout(async () => { const r = await previewSegment(seg); if ("count" in r) setPreview(r as Preview); }, 350);
    return () => clearTimeout(t);
  }, [seg, locked]);
  // Save the draft a moment after typing stops.
  useEffect(() => {
    if (locked) return;
    setSaved(false);
    const t = setTimeout(async () => { await saveCampaign(id, { name, subject, body, segment: seg }); setSaved(true); }, 900);
    return () => clearTimeout(t);
  }, [name, subject, body, seg, id, locked]);

  const sample = preview?.sample[0];
  const vars = { first: sample?.name.split(" ")[0] ?? "Maria", last: sample?.name.split(" ").slice(1).join(" "), full: sample?.name, company: sample?.company ?? "Rossi Market", me: meName, state: "", city: "" };

  const insert = (key: string, target: "body" | "subject") =>
    target === "body" ? insertField(key, bodyRef.current, body, setBody) : insertField(key, subjRef.current, subject, setSubject);

  const run = async () => {
    setMsg(""); setProgress({ sent: 0, failed: 0, left: 1 });
    let sent = 0, failed = 0;
    for (let guard = 0; guard < 400; guard++) {
      const r = await sendNextBatch(id);
      if ("error" in r && r.error) { setMsg(r.error); break; }
      sent += r.sent ?? 0; failed += r.failed ?? 0;
      setProgress({ sent, failed, left: r.left ?? 0 });
      if (r.firstError) setMsg(r.firstError);
      if ("logError" in r && r.logError) setMsg(`Sent, but not logged on the contacts: ${r.logError} · Enviados, pero no registrados en los contactos`);
      if (r.stopped) { setMsg(r.stopped); break; }
      if (r.done) break;
      // Paced sending: a short pause between groups so the mailbox never sends one big burst.
      for (let s = Math.round((r.pauseMs ?? 0) / 1000); s > 0; s--) {
        setProgress({ sent, failed, left: r.left ?? 0, nextIn: s });
        await new Promise((res) => setTimeout(res, 1000));
      }
    }
    router.refresh();
  };
  const send = () => start(async () => {
    await saveCampaign(id, { name, subject, body, segment: seg });
    if (!confirm(L(`Send this email to ${preview?.count ?? 0} people now? This cannot be undone.`, `¿Enviar este correo a ${preview?.count ?? 0} personas ahora? No se puede deshacer.`))) return;
    const r = await startCampaign(id);
    if ("error" in r && r.error) { setMsg(r.error); return; }
    await run();
  });


  if (locked) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold tracking-tight">{name}</h1>
        <p className="text-sm text-muted">{subject}</p>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[[stats.sent, L("Sent", "Enviados")], [stats.failed, L("Failed", "Fallidos")], [stats.skipped, L("Skipped", "Omitidos")], [stats.queued, L("Waiting", "En espera")]].map(([v, k]) => (
            <div key={String(k)} className="rounded-2xl border border-line bg-white p-4"><p className="tabular text-xl font-semibold">{v}</p><p className="text-xs text-muted">{k}</p></div>
          ))}
        </div>
        {stats.queued > 0 && canSend && (
          <div className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
            {L("Sending was interrupted.", "El envío se interrumpió.")} <Button size="sm" disabled={pending} onClick={() => start(run)}>{L("Continue sending", "Continuar el envío")}</Button>
            {progress && <span className="ml-2 text-xs">{progress.sent} {L("sent", "enviados")}{progress.nextIn ? ` · ${L(`next group in ${progress.nextIn}s`, `siguiente grupo en ${progress.nextIn}s`)}` : ""}</span>}
          </div>
        )}
        {msg && <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{msg}</p>}
        {problems.length > 0 && (
          <Card title={L("Not delivered", "No entregados")}>
            <ul className="space-y-1 text-xs">{problems.map((p, i) => <li key={i}><b>{p.email}</b> <span className="text-muted">{p.why}</span></li>)}</ul>
          </Card>
        )}
        <Card title={L("What was sent", "Qué se envió")}><pre className="whitespace-pre-wrap font-sans text-sm">{body}</pre>{seg.attachments.length > 0 && <div className="mt-3"><AttachFiles lang={lang} value={seg.attachments} onChange={() => {}} disabled /></div>}</Card>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Input value={name} onChange={(e) => setName(e.target.value)} className="max-w-sm text-lg font-semibold" aria-label={L("Campaign name", "Nombre de la campaña")} />
        <span className="text-xs text-muted">{saved ? L("Saved", "Guardado") : L("Saving…", "Guardando…")}</span>
      </div>

      <Card title={L("1. Who gets it", "1. Quién lo recibe")}>
        <div className="space-y-3 text-sm">
          <Recipients lang={lang} seg={seg} setSeg={setSeg} manager={manager} reps={reps} shows={shows} candidates={preview?.candidates ?? null} matched={preview?.matched ?? 0} />
          <div className="rounded-xl bg-stone-50 px-3 py-2">
            <p className="font-medium">{preview ? L(`${preview.count} people will get it`, `${preview.count} personas lo recibirán`) : L("Counting…", "Contando…")}{preview && preview.count > cap && <span className="ml-2 text-xs font-normal text-red-700">{L(`More than ${cap}: you can send ${cap} more today (limit ${sendInfo.cap} a day keeps your mailbox safe). Narrow the list.`, `Más de ${cap}: hoy puedes enviar ${cap} más (el límite de ${sendInfo.cap} al día protege tu bandeja). Reduce la lista.`)}</span>}</p>
            {preview && (preview.excluded.noEmail + preview.excluded.badEmail + preview.excluded.optedOut + preview.excluded.recent > 0) && (
              <p className="text-xs text-muted">{L("Left out automatically:", "Excluidos automáticamente:")} {[preview.excluded.noEmail && `${preview.excluded.noEmail} ${L("without email", "sin correo")}`, preview.excluded.badEmail && `${preview.excluded.badEmail} ${L("bad address", "dirección errada")}`, preview.excluded.optedOut && `${preview.excluded.optedOut} ${L("unsubscribed", "dados de baja")}`, preview.excluded.recent && `${preview.excluded.recent} ${L("emailed recently", "contactados recientemente")}`].filter(Boolean).join(" · ")}</p>
            )}
            {preview && preview.sample.length > 0 && <p className="mt-1 truncate text-xs text-muted">{preview.sample.map((s) => s.name || s.email).join(", ")}…</p>}
          </div>
        </div>
      </Card>

      <Card title={L("2. Write it", "2. Escribe")}>
        <div className="space-y-3 text-sm">
          <MergeFieldChips lang={lang} onInsert={(k) => insert(k, "body")} />
          <label className="block text-xs text-muted">{L("Subject", "Asunto")}
            <div className="flex gap-2"><Input ref={subjRef} value={subject} onChange={(e) => setSubject(e.target.value)} className="flex-1" /><button type="button" className="rounded-lg border border-line px-2 text-xs" onClick={() => insert("first", "subject")}>+ {L("Name", "Nombre")}</button></div>
          </label>
          <label className="block text-xs text-muted">{L("Message", "Mensaje")}
            <Textarea ref={bodyRef} rows={12} value={body} onChange={(e) => setBody(e.target.value)} />
          </label>
          <div className="rounded-xl border border-dashed border-line p-2.5">
            <p className="mb-1.5 text-xs font-medium">{L("Attachments: catalog, sell sheet, flyer, price list", "Adjuntos: catálogo, ficha de producto, volante, lista de precios")}</p>
            <AttachFiles lang={lang} value={seg.attachments} onChange={(attachments) => setSeg((s) => ({ ...s, attachments }))} />
          </div>
          <p className="text-xs text-muted">{L("Tip: {first|there} writes “there” when someone has no first name. The unsubscribe link and company footer are added automatically.", "Consejo: {first|a todos} escribe “a todos” si falta el nombre. El enlace para darse de baja y el pie de página se agregan automáticamente.")}</p>
          {mySig.loaded && (sigOn
            ? <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={!seg.noSignature} onChange={(e) => setSeg((s) => ({ ...s, noSignature: !e.target.checked }))} /> {L("Add my signature", "Agregar mi firma")} <a href="/account#signature" className="text-muted underline">{L("edit", "editar")}</a></label>
            : <a href="/account#signature" className="block text-xs text-brand-700">{L("+ Add your email signature once (Settings)", "+ Agrega una vez tu firma de correo (Configuración)")}</a>)}
          <LintNotes lang={lang} items={lint} />
          <SaveAsTemplate lang={lang} subject={subject} body={body} onSaved={setMsg} />
        </div>
      </Card>

      <Card title={L("3. Check and send", "3. Revisa y envía")}>
        <div className="space-y-3 text-sm">
          <div className="rounded-xl border border-line p-3">
            <p className="text-xs text-muted">{L(`What ${vars.first} sees`, `Lo que ve ${vars.first}`)}</p>
            <p className="mt-1 font-medium">{renderMerge(subject, vars) || "—"}</p>
            {/* The real email, laid out exactly as it is sent: text, attachment links, footer and unsubscribe. */}
            <iframe title={L("Email preview", "Vista previa del correo")} sandbox="" className="mt-2 h-80 w-full rounded-lg border border-line bg-white"
              srcDoc={withSignature(buildEmail(renderMerge(body, vars), { unsubscribeUrl: "#", address: "", sender: meName, files: seg.attachments.map((a) => ({ name: a.name, url: "#", size: a.size, kind: fileKind(a) })) }), seg.noSignature ? null : mySig.signature).html} />
          </div>
          {ready && sendInfo.via !== "service" && (
            <p className="rounded-xl bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
              {L(`Goes out from your own ${sendInfo.via === "gmail" ? "Gmail" : "Outlook"}: ${sendInfo.email}. Replies come to you and each email is in your Sent folder. ${cap} of ${sendInfo.cap} left in the next 24 hours.`, `Sale desde tu bandeja de ${sendInfo.via === "gmail" ? "Gmail" : "Outlook"}: ${sendInfo.email}. Las respuestas te llegan a ti y cada correo queda en enviados. Quedan ${cap} de ${sendInfo.cap} en las próximas 24 horas.`)}
            </p>
          )}
          {!ready && (
            <div className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900">
              {sendInfo.brokenReason && <p className="font-medium">{L("Your mailbox connection stopped working. Reconnect it in My account.", "La conexión con la bandeja ya no funciona. Reconéctala en Mi cuenta.")}</p>}
              <p className={sendInfo.brokenReason ? "hidden" : "font-medium"}>{sendInfo.needsSendPermission ? L("Your mailbox is connected for the calendar only.", "Tu bandeja está conectada solo para el calendario.") : L("Connect your mailbox to send.", "Conecta tu bandeja para enviar.")}</p>
              <p>{sendInfo.needsSendPermission
                ? L("Reconnect it once and allow “Send email”. Emails then go out from your own address, for free.", "Reconéctala una vez y permite «Enviar correo». Los correos saldrán desde tu dirección, gratis.")
                : L("Connect your Gmail or Outlook once. Emails then go out from your own address, for free, and land in your Sent folder. Until then you can write and check the campaign.", "Conecta una vez Gmail u Outlook. Los correos saldrán desde tu dirección, gratis, y quedarán en enviados. Mientras tanto puedes escribir y revisar la campaña.")}{" "}
                <a href="/connect" className="font-medium underline">{L("Connect now", "Conectar ahora")}</a></p>
            </div>
          )}
          {missing.length > 0 && <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900">{L("Owner only: add the company postal address (required by US law in every campaign) in Cloudflare → tudela-crm → Settings → Variables:", "Solo el dueño: agrega la dirección postal de la empresa (se muestra al pie de las campañas) en las variables de entorno del hosting:")} <span className="font-mono">{missing.join(", ")}</span></p>}
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" disabled={pending || !ready || !canSend} onClick={() => start(async () => { await saveCampaign(id, { name, subject, body, segment: seg }); const r = await sendTest(id); setMsg("error" in r && r.error ? r.error : L(`Test sent to ${("to" in r && r.to) || "you"}. Check your inbox (and spam, the first time).`, `Prueba enviada a ${("to" in r && r.to) || "ti"}. Revisa tu bandeja y spam.`)); })}>{L("Send a test to me", "Enviarme una prueba")}</Button>
            <Button disabled={pending || !ready || !canSend || blocked || !preview?.count || (preview?.count ?? 0) > cap} onClick={send}>{L(`Send to ${preview?.count ?? 0} people`, `Enviar a ${preview?.count ?? 0} personas`)}</Button>
            <button className="text-xs text-muted underline" onClick={() => start(async () => { if (confirm(L("Delete this draft?", "¿Eliminar este borrador?"))) { await deleteCampaign(id); router.push("/campaigns"); } })}>{L("Delete draft", "Eliminar borrador")}</button>
          </div>
          {progress && <p className="text-xs text-muted">{progress.sent} {L("sent", "enviados")}{progress.failed ? ` · ${progress.failed} ${L("failed", "fallidos")}` : ""}{progress.left ? ` · ${progress.left} ${L("to go", "por enviar")}` : ""}{progress.nextIn ? ` · ${L(`next group in ${progress.nextIn}s, keep this page open`, `siguiente grupo en ${progress.nextIn}s, mantén la página abierta`)}` : ""}</p>}
          {(preview?.count ?? 0) > 25 && !progress && <p className="text-xs text-muted">{L(`Sent in small groups about 40 seconds apart, so your mailbox is never flagged as spam: ${preview?.count} people take about ${Math.max(1, Math.ceil((preview?.count ?? 0) / 25 * 40 / 60))} min. Keep this page open; if you close it, press Continue later.`, `Se envía en grupos pequeños cada 40 segundos, así tu bandeja no termina en spam: ${preview?.count} personas toman unos ${Math.max(1, Math.ceil((preview?.count ?? 0) / 25 * 40 / 60))} min. Mantén la página abierta; si la cierras, presiona Continuar más tarde.`)}</p>}
          {msg && <p className="rounded-lg bg-stone-50 px-3 py-2 text-xs">{msg}</p>}
        </div>
      </Card>
    </div>
  );
}
