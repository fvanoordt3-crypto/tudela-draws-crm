"use client";

import { useRef, useState, useTransition } from "react";
import { FileText, Paperclip, Tags, Upload, X } from "lucide-react";
import { listAttachable, type AttachableFile } from "@/app/actions/attachments";
import { fileKind, fmtSize, MAX_ATTACHMENTS, MAX_UPLOAD_BYTES, type Attachment } from "@/lib/email-attachments";
import { uploadAttachment } from "@/lib/attachment-upload";
import { PriceListMaker } from "@/components/price-list-maker";

const KIND_LABEL: Record<string, { en: string; it: string }> = {
  catalog: { en: "Catalogs", it: "Catálogos" },
  price_list: { en: "Price lists", it: "Listas de precios" },
  spec_sheet: { en: "Sell & spec sheets", it: "Fichas de producto" },
  presentation: { en: "Presentations", it: "Presentaciones" },
  photo: { en: "Photos", it: "Fotos" },
  other: { en: "Other", it: "Otro" },
};

/**
 * "Attach" for emails and campaigns: one tap on a file from the sales folder (catalogs, price lists,
 * sell sheets) or upload one from the phone/computer (a flyer, a custom price list). The email carries
 * each file as a download button.
 */
export function AttachFiles({ lang, value, onChange, disabled, customer }: { lang: "en" | "it"; value: Attachment[]; onChange: (v: Attachment[]) => void; disabled?: boolean; /** prefills "Prepared for" on a price list */ customer?: string | null }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [open, setOpen] = useState(false);
  const [quoting, setQuoting] = useState(false);
  const [files, setFiles] = useState<AttachableFile[] | null>(null);
  const [msg, setMsg] = useState("");
  const [find, setFind] = useState("");
  const [pending, start] = useTransition();
  const input = useRef<HTMLInputElement>(null);
  const full = value.length >= MAX_ATTACHMENTS;

  const add = (a: Attachment) => {
    if (value.some((x) => x.path === a.path)) return;
    if (full) { setMsg(L(`Up to ${MAX_ATTACHMENTS} files per email.`, `Máximo ${MAX_ATTACHMENTS} archivos por correo.`)); return; }
    onChange([...value, a]);
  };
  const openPicker = () => {
    setOpen((o) => !o); setMsg("");
    if (!files) start(async () => setFiles(await listAttachable()));
  };
  const upload = (file: File) => start(async () => {
    setMsg("");
    if (file.size > MAX_UPLOAD_BYTES) { setMsg(L("That file is over 20 MB. Save a smaller PDF and try again.", "El archivo pasa de 20 MB. Guarda un PDF más liviano e intenta de nuevo.")); return; }
    const r = await uploadAttachment(file, file.name, lang);
    if (input.current) input.current.value = "";
    if ("error" in r) { setMsg(r.error); return; }
    add(r);
  });

  // With a spec sheet per product the folder gets long: type an item # or product name to narrow it.
  const words = find.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = (files ?? []).filter((f) => words.every((w) => f.name.toLowerCase().includes(w)));
  const groups = Object.keys(KIND_LABEL).map((k) => ({ k, items: shown.filter((f) => (KIND_LABEL[f.kind] ? f.kind : "other") === k) })).filter((g) => g.items.length);

  return (
    <div className="space-y-2">
      {value.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {value.map((a) => (
            <li key={a.path} className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-line bg-white px-2 py-1 text-xs">
              <FileText size={13} className="shrink-0 text-brand-600" />
              <span className="truncate">{a.name}</span>
              <span className="shrink-0 text-muted">{[fileKind(a), fmtSize(a.size)].filter(Boolean).join(" · ")}</span>
              {!disabled && <button type="button" onClick={() => onChange(value.filter((x) => x.path !== a.path))} aria-label={L("Remove", "Quitar")} className="text-muted hover:text-ink"><X size={13} /></button>}
            </li>
          ))}
        </ul>
      )}
      {!disabled && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={openPicker} disabled={full} className="inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-medium hover:bg-stone-50 disabled:opacity-50">
            <Paperclip size={13} /> {L("Attach from sales folder", "Adjuntar desde el material de ventas")}
          </button>
          <button type="button" onClick={() => input.current?.click()} disabled={full || pending} className="inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-medium hover:bg-stone-50 disabled:opacity-50">
            <Upload size={13} /> {pending ? L("Working…", "Espera…") : L("Upload a file", "Subir un archivo")}
          </button>
          <button type="button" onClick={() => { setQuoting((q) => !q); setOpen(false); setMsg(""); }} disabled={full} className="inline-flex items-center gap-1 rounded-lg border border-brand-100 bg-white px-2.5 py-1.5 text-xs font-medium text-brand-700 hover:bg-brand-50 disabled:opacity-50">
            <Tags size={13} /> {L("Price list from catalog", "Lista de precios del catálogo")}
          </button>
          <input ref={input} type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.xlsx,.xls,.csv,.doc,.docx,.ppt,.pptx" className="hidden" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
        </div>
      )}
      {quoting && !disabled && !full && (
        <PriceListMaker lang={lang} customer={customer ?? ""} onAttach={(a) => { add(a); setQuoting(false); }} onClose={() => setQuoting(false)} />
      )}
      {open && !disabled && (
        <div className="max-h-64 overflow-auto rounded-xl border border-line bg-white p-2">
          {files === null ? <p className="px-2 py-1 text-xs text-muted">{L("Loading…", "Cargando…")}</p>
            : !files.length ? <p className="px-2 py-1 text-xs text-muted">{L("The sales folder is empty. A manager adds files in Catalog → Sales folder.", "El material de ventas está vacío. Un encargado agrega los archivos en Catálogo → Material de ventas.")}</p>
            : <>
              {files.length > 8 && <input value={find} onChange={(e) => setFind(e.target.value)} placeholder={L("Find a file: item # or product", "Busca un archivo: código o producto")} className="mb-1.5 w-full rounded-lg border border-line px-2 py-1.5 text-sm" />}
              {!groups.length && <p className="px-2 py-1 text-xs text-muted">{L("No file matches.", "No se encontró ningún archivo.")}</p>}
              {groups.map((g) => (
              <div key={g.k} className="mb-1.5">
                <p className="px-2 pb-0.5 text-[11px] font-semibold uppercase tracking-wide text-muted">{KIND_LABEL[g.k][lang]}</p>
                {g.items.map((f) => {
                  const on = value.some((x) => x.path === f.path);
                  return (
                    <button key={f.id} type="button" disabled={on} onClick={() => add({ name: f.name, path: f.path, size: f.size, mime: f.mime })} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-stone-50 disabled:opacity-50">
                      <FileText size={14} className="shrink-0 text-muted" /><span className="flex-1 truncate">{f.name}</span>
                      <span className="shrink-0 text-xs text-muted">{on ? L("Attached", "Adjunto") : fmtSize(f.size)}</span>
                    </button>
                  );
                })}
              </div>
            ))}
            </>}
        </div>
      )}
      {msg && <p className="text-xs text-amber-800">{msg}</p>}
      {value.length > 0 && <p className="text-xs text-muted">{L("Files go in as download buttons, so the email stays light and out of spam. The links keep working for a year.", "Los archivos van como botones de descarga: el correo queda liviano y fuera de spam. Los enlaces funcionan por un año.")}</p>}
    </div>
  );
}
