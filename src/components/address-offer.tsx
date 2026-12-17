"use client";

import { useEffect, useRef, useState } from "react";
import { Check, MapPinned } from "lucide-react";
import { addressOffers, saveCompanyAddress, type AddressOffer } from "@/app/actions/company-address";

/** The question itself: "Save as Liuzzi Market's address?" with Yes / Just this once. */
export function AddressQuestion({ name, current, next, lang, busy, onYes, onOnce }: {
  name: string; current: string | null; next: string; lang: "en" | "it"; busy?: boolean; onYes: () => void; onOnce: () => void;
}) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  return (
    <div role="group" aria-label={L("Save address", "Guardar dirección")} className="rounded-lg border border-brand-600/30 bg-brand-50 px-2.5 py-2 text-xs text-ink">
      <p className="flex items-start gap-1.5 font-medium"><MapPinned size={14} className="mt-0.5 shrink-0 text-brand-700" />{L(`Save as ${name}'s address?`, `¿Guardarla como dirección de ${name}?`)}</p>
      <p className="mt-0.5 pl-5 text-muted">
        {current
          ? <>{L("On file now", "Actual")}: <span className="line-through">{current}</span><br />{L("New", "Nuevo")}: <span className="text-ink">{next}</span></>
          : <>{L("This account has no address yet", "Este cliente aún no tiene dirección")}: <span className="text-ink">{next}</span></>}
      </p>
      <div className="mt-1.5 flex flex-wrap gap-2 pl-5">
        <button type="button" disabled={busy} onClick={onYes} className="rounded-full bg-brand-600 px-3 py-1 font-semibold text-white hover:bg-brand-700 disabled:opacity-60">{L("Yes, save it", "Sí, guardar")}</button>
        <button type="button" disabled={busy} onClick={onOnce} className="rounded-full border border-line bg-white px-3 py-1 font-medium text-ink hover:bg-stone-50 disabled:opacity-60">{L("Just this once", "Solo esta vez")}</button>
      </div>
    </div>
  );
}

/**
 * Under any "Where" box or card address: when the typed text is a street address for an account
 * with no address or a different one, asks once whether to keep it on the account.
 * `text` should be the settled value (picked or left), not every keystroke.
 */
export function AddressOfferPrompt({ text, contactIds, companyIds, lang }: {
  text: string; contactIds?: string[]; companyIds?: (string | null)[]; lang: "en" | "it";
}) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [offers, setOffers] = useState<AddressOffer[]>([]);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const answered = useRef(new Set<string>()); // "company|address" already answered: never asked twice
  const ids = (contactIds ?? []).join(","), cids = (companyIds ?? []).filter(Boolean).join(",");

  useEffect(() => {
    const t = text.trim();
    if (!t || (!ids && !cids)) { setOffers([]); return; }
    let live = true;
    const timer = setTimeout(() => {
      addressOffers({ text: t, contactIds: ids ? ids.split(",") : [], companyIds: cids ? cids.split(",") : [] })
        .then((r) => { if (live) setOffers(r.filter((o) => !answered.current.has(`${o.companyId}|${o.nextText}`))); })
        .catch(() => {});
    }, 300);
    return () => { live = false; clearTimeout(timer); };
  }, [text, ids, cids]);

  const answer = (o: AddressOffer) => { answered.current.add(`${o.companyId}|${o.nextText}`); setOffers((x) => x.filter((y) => y !== o)); };
  const yes = async (o: AddressOffer) => {
    setBusy(true); setErr("");
    const r = await saveCompanyAddress(o.companyId, o.next).catch((e: Error) => ({ error: e.message }));
    setBusy(false);
    if ("error" in r && r.error) { setErr(L("Couldn't save the address: ", "Dirección no guardada: ") + r.error); return; }
    answer(o);
    setDone(L(`Saved as ${o.name}'s address.`, `Guardada como dirección de ${o.name}.`));
  };

  if (!offers.length && !done && !err) return null;
  return (
    <div className="mt-1.5 space-y-1.5">
      {offers.map((o) => <AddressQuestion key={o.companyId} name={o.name} current={o.current} next={o.nextText} lang={lang} busy={busy} onYes={() => yes(o)} onOnce={() => answer(o)} />)}
      {done && !offers.length && <p className="flex items-center gap-1 text-xs text-brand-700"><Check size={13} />{done}</p>}
      {err && <p className="text-xs text-red-700">{err}</p>}
    </div>
  );
}
