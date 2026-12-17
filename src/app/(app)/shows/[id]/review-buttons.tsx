"use client";

import { useState, useTransition } from "react";
import clsx from "clsx";
import { reviewShowLead, type ShowDecision } from "@/app/actions/shows";

/** Follow up / Not interested / Hand to a rep, for one lead in the after-show review. */
export function ReviewButtons({ contactId, showId, current, reps, lang, canDecide }: {
  contactId: string; showId: string; current: { decision: string; to?: string } | null; reps: { id: string; name: string }[]; lang: "en" | "it"; canDecide: boolean;
}) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const [handing, setHanding] = useState(false);
  const go = (d: ShowDecision, opts: { repId?: string; days?: number } = {}) => start(async () => {
    setError("");
    const r = await reviewShowLead(contactId, showId, d, opts);
    if (r.error) setError(r.error);
    setHanding(false);
  });
  const dec = current?.decision ?? "";
  const btn = (on: boolean) => clsx("rounded-full border px-2.5 py-1 text-xs font-medium disabled:opacity-60", on ? "border-brand-600 bg-brand-600 text-white" : "border-line bg-white text-stone-700 hover:border-stone-300");
  if (!canDecide) {
    const repName = reps.find((r) => r.id === current?.to)?.name;
    return <span className="text-xs text-muted">{dec === "follow_up" ? L("Follow up", "Por volver a contactar") : dec === "not_interested" ? L("Not interested", "No interesado") : dec === "handed" ? L(`Handed to ${repName ?? "an AE"}`, `Pasado a ${repName ?? "un colega"}`) : L("To review", "Por decidir")}</span>;
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <button type="button" disabled={pending} className={btn(dec === "follow_up")} onClick={() => go(dec === "follow_up" ? "clear" : "follow_up")}>{L("Follow up", "Volver a contactar")}</button>
      <button type="button" disabled={pending} className={btn(dec === "not_interested")} onClick={() => go(dec === "not_interested" ? "clear" : "not_interested")}>{L("Not interested", "No interesado")}</button>
      {handing ? (
        <select autoFocus disabled={pending} defaultValue="" onChange={(e) => e.target.value && go("handed", { repId: e.target.value })} onBlur={() => setHanding(false)} className="rounded-full border border-line bg-white px-2 py-1 text-xs">
          <option value="">{L("Hand to…", "Pasar a…")}</option>
          {reps.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
      ) : (
        <button type="button" disabled={pending} className={btn(dec === "handed")} onClick={() => (dec === "handed" ? go("clear") : setHanding(true))}>
          {dec === "handed" ? L(`To ${reps.find((r) => r.id === current?.to)?.name.split(" ")[0] ?? "AE"}`, `A ${reps.find((r) => r.id === current?.to)?.name.split(" ")[0] ?? "colega"}`) : L("Hand to an AE", "Pasar a un colega")}
        </button>
      )}
      {error && <span className="basis-full text-xs text-red-700">{error}</span>}
    </div>
  );
}
