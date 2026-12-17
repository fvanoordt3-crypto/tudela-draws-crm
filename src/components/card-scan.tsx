"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, Loader2, QrCode } from "lucide-react";
import type { CardFields } from "@/lib/card-parse";
import { readCardPhoto } from "@/lib/card-reader";
import { CardCamera } from "@/components/card-camera";
import { QrScanner, readQrFile } from "@/components/qr-scan";
import { parseQr } from "@/lib/qr-payload";
import { useT } from "@/components/i18n-provider";

/**
 * "Scan business card": opens a camera with a card-shaped frame (front, then
 * the back if there is one) and reads the card on the phone
 * itself (free, nothing is sent to an outside service). The photo is cleaned
 * up two ways and read twice; the clearer reading wins. Fields the scanner is
 * not sure of come back in `flags`, so the form can ask the rep to check them.
 */
export function CardScan({ onResult, onQr }: { onResult: (f: CardFields, raw: string, photos: Blob[]) => void; onQr?: (text: string) => void }) {
  const { lang } = useT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const input = useRef<HTMLInputElement>(null);
  const pick = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [msg, setMsg] = useState("");
  const [camera, setCamera] = useState(false);
  const [qr, setQr] = useState(false);
  // No live camera here (old browser, or permission refused): use the phone's own camera screen.
  const [noCamera, setNoCamera] = useState(false);

  // The photo of a card that couldn't be read, shown so the rep can see why (blurry, glare…).
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => () => { if (failed) URL.revokeObjectURL(failed); }, [failed]);

  const read = async (file: Blob | Blob[], framed = false) => {
    setBusy(true); setMsg(""); setProgress(0); setFailed(null);
    try {
      const { fields, raw } = await readCardPhoto(file, setProgress, { framed });
      const photos = Array.isArray(file) ? file : [file];
      if (!fields.first_name && !fields.last_name && !fields.email && !fields.phone && !fields.mobile) {
        setFailed(URL.createObjectURL(Array.isArray(file) ? file[0] : file));
        setMsg(L("Couldn't read this photo. If it looks blurry, hold the phone a bit farther away, or use the phone's own camera.", "Foto no legible. Si está borrosa, aleja un poco el celular, o usa la cámara del celular."));
      } else {
        onResult(fields, raw, photos);
        setMsg(fields.flags.length
          ? L("Filled from the card. Boxes in amber were not read clearly: they are left empty for you to check.", "Completado desde la tarjeta. Los campos en amarillo no eran claros: los dejamos vacíos para revisar.")
          : L("Filled from the card. Check the fields, then save.", "Completado desde la tarjeta. Revisa los campos y guarda."));
      }
    } catch {
      setMsg(L("Couldn't read the card. Check your connection and try again.", "No se pudo leer. Revisa la conexión e intenta de nuevo."));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
      if (pick.current) pick.current.value = "";
    }
  };

  // A file already on the phone or laptop: a card photo, a screenshot of a QR code (LinkedIn, wallet
  // card), a PDF card made in Canva or Word, a wallet pass (.pkpass) or a contact file (.vcf).
  // A photo of a printed card is read as a card, unless its QR code holds the whole contact card.
  const pickFile = async (file: File) => {
    const isImage = /^image\//.test(file.type) || /\.(jpe?g|png|heic|webp|gif|bmp)$/i.test(file.name);
    setBusy(true); setMsg(""); setFailed(null);
    let text: string | null = null;
    try { text = await readQrFile(file); } catch { text = null; }
    setBusy(false);
    if (text && onQr) {
      const kind = parseQr(text).kind;
      if (!isImage || kind === "contact" || kind === "card-link" || kind === "vcf-link") { if (pick.current) pick.current.value = ""; onQr(text); return; }
    }
    if (isImage) return read(file);
    if (/\.pdf$/i.test(file.name) || file.type === "application/pdf") {
      const { pdfFirstPageImage } = await import("@/lib/read-document");
      const img = await pdfFirstPageImage(file).catch(() => null);
      if (img) return read(img);
    }
    if (pick.current) pick.current.value = "";
    setMsg(L("Nothing to read in this file.", "Nada que leer en este archivo."));
  };

  return (
    <div className="mb-4">
      {camera && (
        <CardCamera
          lang={lang === "it" ? "it" : "en"}
          onDone={(sides) => { setCamera(false); if (sides.length) void read(sides, true); }}
          onCancel={() => setCamera(false)}
          onUnavailable={() => { setCamera(false); setNoCamera(true); input.current?.click(); }}
        />
      )}
      {qr && onQr && <QrScanner lang={lang === "it" ? "it" : "en"} onRead={(t) => { setQr(false); onQr(t); }} onCancel={() => setQr(false)} onNoCode={(img) => { setQr(false); void read(img); }} />}
      <input ref={input} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => e.target.files?.[0] && read(e.target.files[0])} />
      <div className={onQr ? "grid grid-cols-[1fr_auto] gap-2" : ""}>
      <button
        type="button"
        disabled={busy}
        onClick={() => (noCamera ? input.current?.click() : setCamera(true))}
        className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-brand-500/40 bg-brand-50 px-3 py-3 text-sm font-medium text-brand-700 transition hover:bg-brand-100 disabled:opacity-70"
      >
        {busy ? <Loader2 size={18} className="animate-spin" /> : <Camera size={18} />}
        {busy ? L(`Reading the card… ${progress}%`, `Leyendo la tarjeta… ${progress}%`) : L("Scan a business card", "Escanear una tarjeta de presentación")}
      </button>
      {onQr && (
        <button type="button" disabled={busy} onClick={() => setQr(true)} className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-brand-500/40 bg-brand-50 px-4 py-3 text-sm font-medium text-brand-700 transition hover:bg-brand-100 disabled:opacity-70">
          <QrCode size={18} /> {L("QR code", "Código QR")}
        </button>
      )}
      </div>
      {/* A photo already on the phone (a card someone sent, or taken earlier). */}
      <input ref={pick} type="file" accept="image/*,application/pdf,.pdf,.vcf,text/vcard,text/x-vcard,.pkpass,application/vnd.apple.pkpass" className="hidden" onChange={(e) => e.target.files?.[0] && void pickFile(e.target.files[0])} />
      {!busy && <button type="button" onClick={() => pick.current?.click()} className="mt-1 text-xs text-brand-700 hover:underline">{L("or choose a photo, screenshot, PDF or wallet card", "o elige una foto, captura, PDF o wallet")}</button>}
      {msg && !failed && <p className="mt-1.5 text-xs text-muted">{msg}</p>}
      {failed && !busy && (
        <div className="mt-2 flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={failed} alt="" className="h-16 w-24 shrink-0 rounded-md border border-amber-200 object-cover" />
          <div className="min-w-0 space-y-2">
            <p>{msg}</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => { setFailed(null); setMsg(""); setCamera(true); }} className="rounded-lg bg-brand-600 px-3 py-1.5 font-semibold text-white">{L("Scan again", "Reintentar")}</button>
              <button type="button" onClick={() => { setFailed(null); setMsg(""); input.current?.click(); }} className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 font-medium">{L("Use the phone's camera", "Cámara del celular")}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * The scanned card beside the form, so the rep checks the amber fields against the card itself
 * (as ABBYY, HubSpot and Zoho do). Tap a side to see it large; tap again to shrink it.
 */
export function CardPhotos({ photos, lang }: { photos: Blob[]; lang: "en" | "it" }) {
  const [urls, setUrls] = useState<string[]>([]);
  const [big, setBig] = useState<number | null>(null);
  useEffect(() => {
    const u = photos.map((p) => URL.createObjectURL(p));
    setUrls(u);
    setBig(null);
    return () => u.forEach((x) => URL.revokeObjectURL(x));
  }, [photos]);
  if (!urls.length) return null;
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  return (
    <div className="mb-3">
      <p className="mb-1 text-[11px] text-muted">{L("The card you scanned: tap to see it large and check the fields", "La tarjeta escaneada: toca para ampliarla y revisar los campos")}</p>
      {big !== null ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={urls[big]} alt={L("Scanned card", "Tarjeta escaneada")} onClick={() => setBig(null)} className="w-full cursor-zoom-out rounded-xl border border-line" />
      ) : (
        <div className="flex gap-2">
          {urls.map((u, i) => (
            <button key={u} type="button" onClick={() => setBig(i)} className="overflow-hidden rounded-lg border border-line" aria-label={i ? L("Back of the card", "Reverso") : L("Front of the card", "Frente")}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={u} alt="" className="h-16 w-28 object-cover" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
