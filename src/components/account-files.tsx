"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { FileText, Image as ImageIcon, Paperclip, Trash2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useT } from "@/components/i18n-provider";
import { addAccountFile, openAccountFile, removeAccountFile, setAccountFileKind } from "@/app/actions/account-files";
import { ACCOUNT_FILE_ACCEPT, accountFilePath, FILE_KINDS, guessKind, kindLabel, MAX_ACCOUNT_FILE_BYTES, type AccountFile } from "@/lib/account-files";
import { fmtSize } from "@/lib/email-attachments";
import { fmtDate } from "@/lib/dates";

/**
 * Files kept on an account (quotes, proposals, contracts, photos). One button adds one or more files
 * from the phone or computer; the type is guessed from the name and can be changed with one tap.
 * `activityId` = files of one meeting/visit/call; without it = the account's whole file shelf.
 */
export function AccountFiles({ companyId, activityId, files: initial, meId, manager, canAdd, compact, activityLabels }: {
  companyId: string | null;
  activityId?: string | null;
  files: AccountFile[];
  meId: string;
  manager: boolean;
  canAdd: boolean;
  compact?: boolean;
  /** activity id → "Meeting 3 Dec", shown beside files that came from a meeting */
  activityLabels?: Record<string, string>;
}) {
  const { lang } = useT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const router = useRouter();
  const [files, setFiles] = useState(initial);
  const [msg, setMsg] = useState("");
  const [pending, start] = useTransition();
  const input = useRef<HTMLInputElement>(null);

  const upload = (list: FileList) => start(async () => {
    setMsg("");
    if (!companyId) { setMsg(L("Put this person under a company first: files are kept on the company.", "Vincula primero a la persona con una empresa: los archivos quedan en la empresa.")); return; }
    const supabase = createClient();
    const { data: u } = await supabase.auth.getUser();
    if (!u.user) { setMsg(L("Sign in again first.", "Inicia sesión de nuevo.")); return; }
    const added: AccountFile[] = [];
    const problems: string[] = [];
    for (const file of Array.from(list).slice(0, 10)) {
      if (file.size > MAX_ACCOUNT_FILE_BYTES) { problems.push(L(`${file.name} is over 10 MB. Save a smaller PDF or photo and try again.`, `${file.name} pasa de 10 MB. Guarda un PDF o una foto más liviana e intenta de nuevo.`)); continue; }
      const path = accountFilePath(companyId, u.user.id, file.name);
      const { error } = await supabase.storage.from("sales-files").upload(path, file, { contentType: file.type || undefined });
      if (error) {
        problems.push(/row-level|policy|unauthor|403/i.test(error.message)
          ? L("Adding files needs a one-time setup by the admin (database step 19).", "Para agregar archivos se necesita una configuración única del administrador (paso de base de datos 19).")
          : `${file.name}: ${error.message}`);
        continue;
      }
      const r = await addAccountFile({ companyId, activityId: activityId ?? null, name: file.name, path, size: file.size, mime: file.type || null, kind: guessKind(file.name, file.type) });
      if (r.error || !r.file) { problems.push(r.error ?? file.name); continue; }
      added.push(r.file);
    }
    if (input.current) input.current.value = "";
    if (added.length) { setFiles((f) => [...added, ...f]); router.refresh(); }
    if (problems.length) setMsg([...new Set(problems)].join(" "));
  });

  const open = (f: AccountFile) => start(async () => {
    setMsg("");
    // Open the tab first (phones block pop-ups opened after a wait), then point it at the file.
    const w = window.open("about:blank", "_blank");
    const r = await openAccountFile(f.path);
    if (!r.url) { w?.close(); setMsg(r.error ?? ""); return; }
    if (w) w.location.href = r.url; else window.location.href = r.url;
  });

  const setKind = (f: AccountFile, kind: string) => start(async () => {
    const r = await setAccountFileKind(f.id, kind);
    if (r.error) { setMsg(r.error); return; }
    setFiles((all) => all.map((x) => (x.id === f.id ? { ...x, kind } : x)));
  });

  const remove = (f: AccountFile) => {
    if (!window.confirm(L(`Remove "${f.name}" from this account?`, `¿Quitar "${f.name}" de esta cuenta?`))) return;
    start(async () => {
      const r = await removeAccountFile(f.id);
      if (r.error) { setMsg(r.error); return; }
      setFiles((all) => all.filter((x) => x.id !== f.id));
      router.refresh();
    });
  };

  return (
    <div className="space-y-2">
      {files.length === 0 && !compact && <p className="text-sm text-muted">{L("No files yet. Add quotes, proposals and contracts here so they are easy to find in two years.", "Ningún archivo. Agrega aquí cotizaciones, propuestas y contratos: los encuentras incluso en dos años.")}</p>}
      {files.length > 0 && (
        <ul className="divide-y divide-line">
          {files.map((f) => {
            const mine = f.uploaded_by === meId || manager;
            const isImg = f.mime?.startsWith("image/") || f.kind === "photo";
            const from = f.activity_id && activityLabels?.[f.activity_id];
            return (
              <li key={f.id} className="flex items-center gap-2 py-1.5 text-sm">
                {isImg ? <ImageIcon size={15} className="shrink-0 text-brand-600" /> : <FileText size={15} className="shrink-0 text-brand-600" />}
                <div className="min-w-0 flex-1">
                  <button type="button" onClick={() => open(f)} className="block max-w-full truncate text-left font-medium hover:text-brand-700" title={L("Open", "Abrir")}>{f.name}</button>
                  <p className="truncate text-[11px] text-muted">{[fmtDate(f.created_at, lang), f.uploader, fmtSize(f.size ?? undefined), from].filter(Boolean).join(" · ")}</p>
                </div>
                {mine && canAdd ? (
                  <select value={f.kind} onChange={(e) => setKind(f, e.target.value)} disabled={pending} aria-label={L("Type", "Tipo")} className="shrink-0 rounded-md border border-line bg-white px-1.5 py-0.5 text-xs">
                    {FILE_KINDS.map((k) => <option key={k.value} value={k.value}>{k[lang]}</option>)}
                  </select>
                ) : <span className="shrink-0 rounded-md bg-stone-100 px-1.5 py-0.5 text-xs text-stone-700">{kindLabel(f.kind, lang)}</span>}
                {mine && canAdd && <button type="button" onClick={() => remove(f)} disabled={pending} aria-label={L("Remove", "Quitar")} className="shrink-0 rounded p-1 text-muted hover:bg-stone-100 hover:text-red-700"><Trash2 size={14} /></button>}
              </li>
            );
          })}
        </ul>
      )}
      {canAdd && (
        <>
          <button type="button" onClick={() => input.current?.click()} disabled={pending} className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-3 py-2 text-sm font-medium hover:bg-stone-50 disabled:opacity-50">
            <Paperclip size={15} /> {pending ? L("Working…", "Espera…") : L("Add a file", "Agregar archivo")}
          </button>
          <input ref={input} type="file" multiple accept={ACCOUNT_FILE_ACCEPT} className="hidden" onChange={(e) => e.target.files?.length && upload(e.target.files)} />
        </>
      )}
      {msg && <p className="text-xs text-amber-800">{msg}</p>}
      {canAdd && !compact && <p className="text-[11px] text-muted">{L("PDF, Word, Excel, PowerPoint or photos, up to 10 MB each. Everyone on the team can open them.", "PDF, Word, Excel, PowerPoint o fotos, hasta 10 MB cada uno. Todo el equipo puede abrirlos.")}</p>}
    </div>
  );
}
