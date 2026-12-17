"use client";

// The page-wide Save: a big button at the top of the contact page and a bar that follows the
// person while anything (details or a log entry) is unsaved. All Save buttons save everything.
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import clsx from "clsx";
import { Button } from "@/components/ui";
import { useT } from "@/components/i18n-provider";
import { pageSave, usePageSave } from "@/lib/page-save";

export function useSaveAll() {
  const router = useRouter();
  return async (force: string[] = []) => {
    const r = await pageSave.saveAll(force);
    if (r.done.length) router.refresh();
    return r;
  };
}

function useWhat() {
  const { lang } = useT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const { dirtyIds } = usePageSave();
  const names = dirtyIds.map((id) => (id === "details" ? L("details", "datos") : id === "log" ? L("log entry", "registro") : id));
  return { L, what: names.join(L(" and ", " e ")) };
}

export function SaveMessage({ message }: { message: { text: string; ok: boolean } | null }) {
  const { lang } = useT();
  if (!message) return null;
  const text = message.ok
    ? `✓ ${message.text}`
    : message.text === "connection"
      ? (lang === "it" ? "Se perdió la conexión. Recarga la página e intenta de nuevo." : "Lost connection. Reload the page and try again.")
      : message.text;
  return <p role="status" className={`text-sm font-medium ${message.ok ? "text-emerald-700" : "text-red-700"}`}>{text}</p>;
}

/**
 * Big Save. Saves the details and any log entry in one go. `wide` = full-width, extra large, for under
 * the Activity list so nobody has to scroll back up or down to save.
 */
export function SaveAllButton({ wide = false }: { wide?: boolean }) {
  const { dirty, busy, message } = usePageSave();
  const saveAll = useSaveAll();
  const { L, what } = useWhat();
  return (
    <div className={wide ? "w-full space-y-1" : "w-full space-y-1 sm:w-56"}>
      <Button
        type="button"
        disabled={busy || !dirty}
        onClick={() => void saveAll()}
        variant={dirty ? undefined : "secondary"}
        // Phones: nothing to save = no big grey button taking a screenful (the Save bar appears when needed).
        className={clsx(wide ? "w-full py-5 text-xl font-semibold" : "w-full py-3 text-base", !dirty && !busy && "max-sm:hidden")}
      >
        {busy ? L("Saving…", "Guardando…") : dirty ? L("Save all", "Guardar todo") : <span className="flex items-center justify-center gap-1.5"><Check size={16} /> {L("All saved", "Todo guardado")}</span>}
      </Button>
      {dirty && !busy && <p className="text-xs text-muted">{L("Unsaved", "Por guardar")}: {what}</p>}
      {!dirty && <SaveMessage message={message} />}
    </div>
  );
}

/** Follows the person down the page while something is unsaved. */
export function SaveBar() {
  const { dirty, busy } = usePageSave();
  const saveAll = useSaveAll();
  const { L, what } = useWhat();
  if (!dirty) return null;
  return (
    <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-30 flex justify-center px-4 md:bottom-6 md:left-60">
      <div className="flex w-full max-w-md items-center gap-3 rounded-2xl border border-brand-200 bg-white p-3 shadow-lg">
        <span className="min-w-0 flex-1 text-sm font-medium">{L("Not saved yet", "Aún no guardado")}: {what}</span>
        <Button type="button" disabled={busy} onClick={() => void saveAll()} className="px-6 py-2.5 text-base">{busy ? L("Saving…", "Guardando…") : L("Save all", "Guardar todo")}</Button>
      </div>
    </div>
  );
}
