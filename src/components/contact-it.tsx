"use client";

import { useEffect, useState, useTransition } from "react";
import { ArrowLeft, CheckCircle2, ImagePlus, X } from "lucide-react";
import { Modal } from "@/components/modal";
import { Button, Textarea } from "@/components/ui";
import { useT } from "@/components/i18n-provider";
import { sendItRequest } from "@/app/actions/it-help";
import { toJpeg } from "@/lib/photo";
import { IT_QUESTION_MAX, describeDevice, pagePath } from "@/lib/it-help";

const DRAFT_KEY = "mc_it_draft_v1";

/**
 * "Contact IT" from the "?" help panel: the question (and an optional screenshot) goes to
 * Tudela Draws's IT address from the person's own mailbox. Page, person and device are added by
 * the CRM, so nobody has to describe them.
 */
export function ContactIt({ onClose, onBack }: { onClose: () => void; onBack: () => void }) {
  const { lang } = useT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [question, setQuestion] = useState("");
  const [shot, setShot] = useState<{ blob: Blob; url: string; name: string } | null>(null);
  const [error, setError] = useState("");
  const [done, setDone] = useState<null | { how: "mailbox" | "app"; to: string }>(null);
  const [page, setPage] = useState("");
  const [device, setDevice] = useState("");
  const [pending, start] = useTransition();

  useEffect(() => {
    setPage(window.location.href);
    setDevice(describeDevice(navigator.userAgent));
    try { setQuestion(sessionStorage.getItem(DRAFT_KEY) ?? ""); } catch { /* private mode */ }
  }, []);
  useEffect(() => () => { if (shot) URL.revokeObjectURL(shot.url); }, [shot]);

  const keep = (v: string) => { setQuestion(v); try { sessionStorage.setItem(DRAFT_KEY, v); } catch { /* private mode */ } };

  const pick = async (f: File) => {
    setError("");
    try {
      const blob = await toJpeg(f, 1600, 0.8);
      setShot({ blob, url: URL.createObjectURL(blob), name: (f.name.replace(/\.[^.]+$/, "") || "screenshot") + ".jpg" });
    } catch {
      setError(L("That file isn't a picture the browser can read. Try a PNG or JPG screenshot.", "El archivo no es una imagen legible. Prueba una captura PNG o JPG."));
    }
  };

  const send = () => start(async () => {
    setError("");
    let screenshot: { name: string; base64: string } | null = null;
    if (shot) {
      const buf = new Uint8Array(await shot.blob.arrayBuffer());
      let bin = "";
      for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      screenshot = { name: shot.name, base64: btoa(bin) };
    }
    const r = await sendItRequest({ question, page, agent: navigator.userAgent, screen: `${window.screen.width}×${window.screen.height}`, lang: lang === "it" ? "it" : "en" }, screenshot)
      .catch((e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) }));
    if (!r.ok) { setError(r.error); return; }
    try { sessionStorage.removeItem(DRAFT_KEY); } catch { /* private mode */ }
    if (r.sent === "app") {
      // No connected mailbox (or IT's address not set yet): the email app opens with it all filled in.
      if (shot) {
        const a = document.createElement("a");
        a.href = shot.url; a.download = shot.name; a.click();
      }
      window.location.href = r.mailto;
    }
    setDone({ how: r.sent, to: r.to });
  });

  return (
    <Modal onClose={onClose} onBack={onBack} className="sm:max-w-md">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          {!done && <button type="button" onClick={onBack} className="-ml-1 mt-0.5 rounded-full p-1.5 text-stone-600 hover:bg-stone-100" aria-label={L("Back to tips", "Volver a los consejos")}><ArrowLeft size={20} /></button>}
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-muted">{L("Help", "Ayuda")}</p>
            <h2 className="text-lg font-semibold">{L("Contact IT", "Contactar a soporte")}</h2>
          </div>
        </div>
        <button type="button" onClick={onClose} className="rounded-full p-1.5 text-stone-600 hover:bg-stone-100" aria-label={L("Close", "Cerrar")}><X size={22} /></button>
      </div>

      {done ? (
        <div className="mt-4 space-y-3 text-sm">
          <p className="flex items-start gap-2"><CheckCircle2 size={20} className="mt-0.5 shrink-0 text-green-600" />
            <span>{done.how === "mailbox"
              ? L(`Sent to ${done.to} from your mailbox. Their answer will come to your email.`, `Enviado a ${done.to} desde tu bandeja. La respuesta llegará a tu correo.`)
              : done.to
                ? L(`Your email app opened with the message to ${done.to}. Press Send there.${shot ? " The screenshot was saved to your Downloads: attach it." : ""}`, `Tu app de correo se abrió con el mensaje para ${done.to}. Presiona Enviar ahí.${shot ? " La captura está en Descargas: adjúntala." : ""}`)
                : L(`Your email app opened with the message. IT's address isn't set in the CRM yet, so type it in "To", then press Send.${shot ? " The screenshot was saved to your Downloads: attach it." : ""}`, `Tu app de correo se abrió con el mensaje. La dirección de soporte aún no está configurada en el CRM: escríbela en "Para", luego presiona Enviar.${shot ? " La captura está en Descargas: adjúntala." : ""}`)}</span>
          </p>
          <div className="flex justify-end"><Button size="sm" onClick={onClose}>{L("Done", "Hecho")}</Button></div>
        </div>
      ) : (
        <div className="mt-3 space-y-3 text-sm">
          <Textarea
            rows={5}
            value={question}
            maxLength={IT_QUESTION_MAX}
            onChange={(e) => keep(e.target.value)}
            placeholder={L("What's the problem or question? E.g. “My calendar doesn't show today's meetings.”", "¿Cuál es el problema o la pregunta? Ej. “El calendario no muestra las citas de hoy.”")}
            autoFocus
            className="w-full"
          />
          {shot ? (
            <div className="flex items-center gap-3 rounded-lg border border-line p-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={shot.url} alt="" className="h-14 w-14 shrink-0 rounded object-cover" />
              <span className="min-w-0 flex-1 truncate text-xs">{shot.name}</span>
              <button type="button" onClick={() => setShot(null)} className="rounded-full p-1.5 text-stone-600 hover:bg-stone-100" aria-label={L("Remove screenshot", "Quitar captura")}><X size={18} /></button>
            </div>
          ) : (
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-line bg-white px-3 py-2 text-xs font-medium hover:bg-stone-50">
              <ImagePlus size={16} /> {L("Add a screenshot (optional)", "Agregar una captura de pantalla (opcional)")}
              <input type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void pick(f); e.target.value = ""; }} />
            </label>
          )}
          <p className="break-words text-xs text-muted">{L("Added for IT automatically:", "Se agrega para soporte automáticamente:")} {L("your name and email", "nombre y correo")} · {L("page", "página")} {pagePath(page)} · {device}</p>
          {error && <p className="text-xs text-red-700">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" size="sm" onClick={onClose}>{L("Cancel", "Cancelar")}</Button>
            <Button size="sm" disabled={pending || !question.trim()} onClick={send}>{pending ? L("Sending…", "Enviando…") : L("Send to IT", "Enviar a soporte")}</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
