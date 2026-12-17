"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { CircleHelp, LifeBuoy } from "lucide-react";
import { CloseX, Modal } from "@/components/modal";
import { useT } from "@/components/i18n-provider";
import { finishTour } from "@/app/actions/session";
import { TOUR, TOUR_KEY, helpFor, shouldAutoTour } from "@/lib/help-tips";
import { ContactIt } from "@/components/contact-it";

type Role = "admin" | "manager" | "rep" | "viewer";

/** Light up the menu item or header button a tour step talks about (the visible one: laptop menu or phone bar). */
function glow(target: string | undefined): () => void {
  if (!target) return () => {};
  const els = Array.from(document.querySelectorAll<HTMLElement>(`[data-tour="${target}"], [data-nav="${target}"]`)).filter((e) => e.offsetParent !== null);
  els.forEach((e) => e.classList.add("tour-glow"));
  return () => els.forEach((e) => e.classList.remove("tour-glow"));
}

/**
 * The "?" button in the top bar: short tips for the page you are on, in your language.
 * It also runs the first-login tour for reps (5 steps, skippable), remembered on the account
 * (and on the device straight away), and lets anyone replay it.
 */
export function HelpTour({ role, tourDone }: { role: Role; tourDone: boolean }) {
  const { lang } = useT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const [it, setIt] = useState(false);
  const [step, setStep] = useState<number | null>(null);

  // First sign-in: start the tour once the page has settled.
  useEffect(() => {
    let local = false;
    try { local = localStorage.getItem(TOUR_KEY) === "1"; } catch { /* private mode */ }
    if (!shouldAutoTour(role, tourDone, local)) return;
    const id = setTimeout(() => setStep(0), 800);
    return () => clearTimeout(id);
  }, [role, tourDone]);

  const target = step === null ? undefined : TOUR[step]?.target;
  useEffect(() => glow(target), [target, path]);

  const end = () => {
    setStep(null);
    try { localStorage.setItem(TOUR_KEY, "1"); } catch { /* private mode */ }
    if (!tourDone) void finishTour().catch(() => {});
  };

  const help = helpFor(path, role, lang);
  const s = step === null ? null : TOUR[step];
  const last = step === TOUR.length - 1;

  return (
    <>
      <button
        type="button"
        data-tour="help"
        onClick={() => setOpen(true)}
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-line bg-white text-stone-600 hover:text-brand-700"
        aria-label={L("Help for this page", "Ayuda para esta página")}
        title={L("Help for this page", "Ayuda para esta página")}
      >
        <CircleHelp size={18} />
      </button>

      {open && (
        <Modal onClose={() => setOpen(false)} hideX className="sm:max-w-md">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-muted">{L("Tips", "Consejos")}</p>
              <h2 className="text-lg font-semibold">{help.title}</h2>
            </div>
            <CloseX onClick={() => setOpen(false)} />
          </div>
          <ul className="mt-3 space-y-2 text-sm leading-relaxed">
            {help.tips.map((tip) => (
              <li key={tip} className="flex gap-2"><span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-600" />{tip}</li>
            ))}
          </ul>
          <button type="button" onClick={() => { setOpen(false); setIt(true); }} className="mt-4 flex w-full items-center gap-3 rounded-xl border border-line bg-stone-50 px-3 py-2.5 text-left text-sm hover:border-brand-600">
            <LifeBuoy size={20} className="shrink-0 text-brand-700" />
            <span className="min-w-0">
              <span className="block font-semibold">{L("Still stuck? Contact IT", "¿Sigues trabado? Contacta a soporte")}</span>
              <span className="block text-xs text-muted">{L("Send your question to the CRM admin, with a screenshot if you like.", "Envía tu pregunta al equipo de soporte, incluso con una captura.")}</span>
            </span>
          </button>
          <div className="mt-5 flex items-center justify-between border-t border-line pt-3 text-sm">
            <button type="button" onClick={() => { setOpen(false); setStep(0); }} className="font-medium text-brand-700 hover:underline">{L("Take the 1-minute tour", "Haz el recorrido de 1 minuto")}</button>
            <button type="button" onClick={() => setOpen(false)} className="rounded-lg bg-brand-600 px-3 py-1.5 font-semibold text-white hover:bg-brand-700">{L("Got it", "Entendido")}</button>
          </div>
        </Modal>
      )}

      {it && <ContactIt onClose={() => setIt(false)} onBack={() => { setIt(false); setOpen(true); }} />}

      {s && step !== null && (
        <Modal onClose={end} align="center" className="sm:max-w-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted">{L(`Step ${step + 1} of ${TOUR.length}`, `Paso ${step + 1} de ${TOUR.length}`)}</span>
            <button type="button" onClick={end} className="text-xs text-muted hover:text-ink">{L("Skip tour", "Saltar el recorrido")}</button>
          </div>
          <h2 className="mt-2 text-lg font-semibold">{s.title[lang]}</h2>
          <p className="mt-2 text-sm leading-relaxed text-stone-700">{s.body[lang]}</p>
          <div className="mt-4 flex items-center justify-between">
            <div className="flex gap-1.5" aria-hidden>
              {TOUR.map((_, i) => <span key={i} className={`h-1.5 w-5 rounded-full ${i <= step ? "bg-brand-600" : "bg-stone-200"}`} />)}
            </div>
            <div className="flex gap-2 text-sm">
              {step > 0 && <button type="button" onClick={() => setStep(step - 1)} className="rounded-lg border border-line px-3 py-1.5 font-medium">{L("Back", "Volver")}</button>}
              <button type="button" onClick={() => (last ? end() : setStep(step + 1))} className="rounded-lg bg-brand-600 px-3 py-1.5 font-semibold text-white hover:bg-brand-700">{last ? L("Start working", "Empezar") : L("Next", "Siguiente")}</button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
