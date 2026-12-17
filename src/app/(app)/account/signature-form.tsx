"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Bold, ImagePlus, Italic, Link2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui";
import { mySignature, saveSignature, signaturePictureUrl } from "@/app/actions/signature";
import { forgetMySignature } from "@/components/use-signature";
import { createClient } from "@/lib/supabase/client";
import { personalEmail } from "@/lib/personal-email";
import { cleanSignatureHtml, LOGO_SIZES, MAX_SIGNATURE_HTML, starterSignature, withSignature } from "@/lib/signature";

type Size = keyof typeof LOGO_SIZES;
const sizeOf = (w: number): Size => (w <= 140 ? "s" : w >= 200 ? "l" : "m");

/** Shrinks a picture so it is light for email (max 460 px wide, PNG keeps transparency). */
async function shrink(file: File): Promise<Blob> {
  if (file.type === "image/gif") return file;
  const bmp = await createImageBitmap(file).catch(() => null);
  if (!bmp || bmp.width <= 460) return file;
  const c = document.createElement("canvas");
  c.width = 460; c.height = Math.round((bmp.height * 460) / bmp.width);
  c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
  return await new Promise<Blob>((res) => c.toBlob((b) => res(b ?? file), file.type === "image/jpeg" ? "image/jpeg" : "image/png", 0.9));
}

async function dataUrlToBlob(u: string): Promise<Blob | null> {
  try { return await (await fetch(u)).blob(); } catch { return null; }
}

/** Settings → Email signature: typed or pasted from Outlook/Gmail, plus an optional logo. */
export function SignatureForm({ lang, name, email }: { lang: "en" | "it"; name: string; email: string }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const box = useRef<HTMLDivElement>(null);
  const [loaded, setLoaded] = useState(false);
  const [ready, setReady] = useState(true);
  const [folder, setFolder] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [html, setHtml] = useState("");
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [size, setSize] = useState<Size>("m");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, run] = useTransition();

  useEffect(() => {
    let live = true;
    mySignature().then((r) => {
      if (!live) return;
      setReady(r.ready); setFolder(r.folder);
      const s = r.signature;
      const start = s?.html ?? "";
      if (s) { setEnabled(s.enabled); setLogoUrl(s.logoUrl); setSize(sizeOf(s.logoWidth)); }
      setHtml(start);
      if (box.current) box.current.innerHTML = start;
      setLoaded(true);
    }).catch(() => { if (live) setLoaded(true); });
    return () => { live = false; };
  }, []);

  const changed = () => { setHtml(box.current?.innerHTML ?? ""); setMsg(null); };
  const put = (h: string) => { if (box.current) box.current.innerHTML = h; setHtml(h); setMsg(null); };

  const upload = async (blob: Blob, base: string): Promise<string | null> => {
    if (!folder) return null;
    const ext = blob.type === "image/jpeg" ? "jpg" : blob.type === "image/gif" ? "gif" : blob.type === "image/webp" ? "webp" : "png";
    if (blob.size > 1_000_000) { setMsg({ ok: false, text: L("That picture is too big (max 1 MB).", "Imagen muy grande (máx. 1 MB).") }); return null; }
    const path = `${folder}/${base}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.${ext}`;
    const { error } = await createClient().storage.from("email-signatures").upload(path, blob, { contentType: blob.type || "image/png" });
    if (error) { setMsg({ ok: false, text: /bucket|not found/i.test(error.message) ? L("Pictures aren't switched on yet: the admin needs to run SQL file 32 in Supabase once.", "Las imágenes aún no están activas: el administrador debe ejecutar una vez el archivo SQL 32 en Supabase.") : error.message }); return null; }
    const r = await signaturePictureUrl(path);
    return r.url ?? null;
  };

  // Paste from Outlook / Gmail / Word: keep the look, drop the Office clutter, move embedded pictures online.
  const onPaste = async (e: React.ClipboardEvent<HTMLDivElement>) => {
    const raw = e.clipboardData.getData("text/html");
    if (!raw) return; // plain text pastes normally
    e.preventDefault();
    setBusy(true);
    let src = raw;
    let lost = 0;
    const inline = [...new Set([...raw.matchAll(/src\s*=\s*["'](data:image\/[^"']+)["']/gi)].map((m) => m[1]))];
    for (const d of inline.slice(0, 4)) {
      const b = await dataUrlToBlob(d);
      const url = b ? await upload(b, "pasted") : null;
      if (url) src = src.split(d).join(url); else lost++;
    }
    lost += [...raw.matchAll(/src\s*=\s*["'](file:|cid:|blob:)/gi)].length;
    const clean = cleanSignatureHtml(src);
    box.current?.focus();
    document.execCommand("insertHTML", false, clean);
    changed();
    setBusy(false);
    if (lost) setMsg({ ok: false, text: L("Pictures saved only on your computer can't go in emails. Add your logo with the Logo button below.", "Las imágenes guardadas solo en la computadora no pueden ir en los correos. Agrega el logo con el botón Logo de abajo.") });
  };

  const cmd = (c: "bold" | "italic") => { box.current?.focus(); document.execCommand(c); changed(); };
  const addLink = () => {
    const u = window.prompt(L("Web address (or email)", "Dirección web (o correo)"), "https://");
    if (!u) return;
    const href = /@/.test(u) && !/^mailto:/i.test(u) ? `mailto:${u.trim()}` : u.trim();
    box.current?.focus();
    document.execCommand("createLink", false, href);
    changed();
  };

  const onLogo = async (f: File | undefined) => {
    if (!f) return;
    if (!/^image\/(png|jpeg|gif|webp)$/.test(f.type)) { setMsg({ ok: false, text: L("Use a PNG, JPG or GIF picture.", "Usa una imagen PNG, JPG o GIF.") }); return; }
    setBusy(true);
    const url = await upload(await shrink(f), "logo");
    setBusy(false);
    if (url) { setLogoUrl(url); setMsg(null); }
  };

  const sig = { html: cleanSignatureHtml(html), enabled: true, logoUrl, logoWidth: LOGO_SIZES[size] };
  const preview = withSignature(personalEmail(L("Hi Maria,\n\nGreat to meet you at the show. I'll send the price list by Friday.", "Hola María,\n\nun gusto conocerte en la feria. Te mando la lista de precios antes del viernes.")), sig).html;
  const empty = !sig.html.trim() && !logoUrl;

  const save = () => run(async () => {
    const r = await saveSignature({ html: box.current?.innerHTML ?? html, enabled, logoUrl, logoWidth: LOGO_SIZES[size] }, lang);
    if (r.error || !r.signature) { setMsg({ ok: false, text: r.error ?? L("Could not save.", "No se pudo guardar.") }); return; }
    put(r.signature.html);
    forgetMySignature();
    setMsg({ ok: true, text: enabled ? L("Saved. Every email you send from the CRM now ends with this signature.", "Guardada. Cada correo que envías desde el CRM ahora termina con esta firma.") : L("Saved, switched off: CRM emails go without a signature.", "Guardada, desactivada: los correos del CRM salen sin firma.") });
  });

  return (
    <div className="space-y-3 text-sm">
      <p className="text-xs text-muted">{L("Set it once. It goes under every email the CRM sends from your mailbox: contact emails, campaigns, sample requests and orders to customer service. You can leave it off on a single email.", "Configúrala una vez. Va debajo de cada correo que el CRM envía desde tu bandeja: correos a contactos, campañas, solicitudes de muestras y pedidos. Puedes quitarla en cada correo.")}</p>
      {!ready && loaded && <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">{L("Signatures aren't switched on yet: the admin needs to run SQL file 32 in Supabase once.", "Las firmas aún no están activas: el administrador debe ejecutar una vez el archivo SQL 32 en Supabase.")}</p>}
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={enabled} onChange={(e) => { setEnabled(e.target.checked); setMsg(null); }} />
        {L("Add my signature to emails sent from the CRM", "Agregar mi firma a los correos enviados desde el CRM")}
      </label>
      <div className="rounded-xl border border-line bg-white">
        <div className="flex flex-wrap items-center gap-1 border-b border-line px-2 py-1.5">
          <button type="button" title={L("Bold", "Negrita")} onMouseDown={(e) => e.preventDefault()} onClick={() => cmd("bold")} className="rounded p-1.5 hover:bg-stone-100"><Bold size={14} /></button>
          <button type="button" title={L("Italic", "Cursiva")} onMouseDown={(e) => e.preventDefault()} onClick={() => cmd("italic")} className="rounded p-1.5 hover:bg-stone-100"><Italic size={14} /></button>
          <button type="button" title={L("Link", "Enlace")} onMouseDown={(e) => e.preventDefault()} onClick={addLink} className="rounded p-1.5 hover:bg-stone-100"><Link2 size={14} /></button>
          <span className="ml-auto flex gap-2 text-xs">
            {loaded && !sig.html.trim() && <button type="button" onClick={() => put(starterSignature({ name, email, lang }))} className="font-medium text-brand-700 hover:underline">{L("Start with my details", "Empezar con mis datos")}</button>}
            {sig.html.trim() && <button type="button" onClick={() => put("")} className="text-muted hover:text-red-700">{L("Clear", "Vaciar")}</button>}
          </span>
        </div>
        <div ref={box} contentEditable={loaded} suppressContentEditableWarning onInput={changed} onPaste={onPaste} onBlur={changed}
          data-placeholder={L("Type your signature, or paste it from Outlook or Gmail", "Escribe tu firma, o pégala desde Outlook o Gmail")}
          className="min-h-[96px] px-3 py-2 text-[13px] leading-snug outline-none empty:before:text-muted empty:before:content-[attr(data-placeholder)] [&_a]:text-brand-700 [&_a]:underline" />
      </div>
      <details className="text-[11px] text-muted">
        <summary className="cursor-pointer">{L("How do I copy my Outlook signature?", "¿Cómo copio la firma de Outlook?")}</summary>
        <ol className="ml-4 mt-1 list-decimal space-y-0.5">
          <li>{L("Open a new email in Outlook: your signature appears at the bottom.", "Abre un nuevo correo en Outlook: la firma aparece al final.")}</li>
          <li>{L("Select the whole signature (with the mouse) and copy it (Ctrl+C, or Cmd+C on Mac).", "Selecciona toda la firma (con el mouse) y cópiala (Ctrl+C, o Cmd+C en Mac).")}</li>
          <li>{L("Click in the box above and paste (Ctrl+V). Colours, bold and links come along. Then Save.", "Haz clic en el recuadro de arriba y pega (Ctrl+V). Los colores, negritas y enlaces se mantienen. Luego Guarda.")}</li>
          <li>{L("If the logo doesn't come along, add it with the Logo button.", "Si el logo no llega, agrégalo con el botón Logo.")}</li>
        </ol>
      </details>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <label className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1.5 font-medium hover:bg-stone-50 ${!ready ? "pointer-events-none opacity-50" : ""}`}>
          <ImagePlus size={13} /> {logoUrl ? L("Change logo", "Cambiar logo") : L("Logo or picture", "Logo o imagen")}
          <input type="file" accept="image/png,image/jpeg,image/gif,image/webp" className="hidden" onChange={(e) => { void onLogo(e.target.files?.[0]); e.target.value = ""; }} />
        </label>
        {logoUrl && (
          <>
            <span className="text-muted">{L("Size", "Tamaño")}:</span>
            {(["s", "m", "l"] as Size[]).map((k) => (
              <button key={k} type="button" onClick={() => setSize(k)} className={`rounded-full border px-2.5 py-1 ${size === k ? "border-brand-500 bg-brand-50 font-medium" : "border-line bg-white"}`}>{k === "s" ? L("Small", "Pequeño") : k === "m" ? L("Medium", "Mediano") : L("Large", "Grande")}</button>
            ))}
            <button type="button" onClick={() => setLogoUrl(null)} className="inline-flex items-center gap-1 text-muted hover:text-red-700"><Trash2 size={12} /> {L("Remove", "Quitar")}</button>
          </>
        )}
        {busy && <span className="text-muted">{L("Uploading…", "Cargando…")}</span>}
      </div>
      {!empty && (
        <div className="overflow-hidden rounded-lg border border-line bg-white">
          <p className="border-b border-line px-3 py-1.5 text-[11px] text-muted">{L("How customers see it", "Cómo la ven los clientes")}</p>
          <iframe title={L("Signature preview", "Vista previa de la firma")} sandbox="" className="h-60 w-full" srcDoc={preview} />
        </div>
      )}
      {html.length > MAX_SIGNATURE_HTML && <p className="text-xs text-red-700">{L("The signature is too long. Keep it to a few lines.", "La firma es muy larga. Mantenla en pocas líneas.")}</p>}
      <div className="flex items-center gap-3">
        <Button size="sm" disabled={pending || busy || !loaded || !ready} onClick={save}>{pending ? L("Saving…", "Guardando…") : L("Save signature", "Guardar firma")}</Button>
        {msg && <p className={msg.ok ? "text-xs text-emerald-700" : "text-xs text-red-700"}>{msg.text}</p>}
      </div>
      <p className="text-[11px] text-muted">{L("Emails that open in your own email app (no mailbox connected) use that app's own signature.", "Los correos que se abren en tu app de correo (bandeja no conectada) usan la firma de esa app.")}</p>
    </div>
  );
}
