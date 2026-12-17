"use client";

import { CalendarPlus, Check } from "lucide-react";
import { useT } from "@/components/i18n-provider";
import { dateIn } from "@/components/quick-add";
import { findFollowUps, followUpLabel, type NoteFollowUp } from "@/lib/note-follow-ups";

/**
 * Under a note box: "next Tuesday" in the note becomes a chip "Follow up Tue 22 Dec". One tap sets it.
 * Read on the phone with simple rules, nothing is sent anywhere. Hidden when the note names no day.
 */
export function NoteFollowUpChips({ text, picked, onPick, busy }: {
  text: string;
  /** Days already set (shown with a tick) */
  picked: string[];
  onPick: (f: NoteFollowUp) => void;
  busy?: boolean;
}) {
  const { lang } = useT();
  const hits = findFollowUps(text, dateIn(0), lang === "it" ? "it" : "en").slice(0, 3);
  if (!hits.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5" aria-live="polite">
      {hits.map((f) => {
        const done = picked.includes(f.date);
        return (
          <button type="button" key={f.date} disabled={busy || done} onClick={() => onPick(f)} title={f.sentence}
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs ${done ? "border-green-200 bg-green-50 text-green-800" : "border-brand-100 bg-brand-50 text-brand-700 hover:bg-brand-100"}`}>
            {done ? <Check size={12} /> : <CalendarPlus size={12} />}
            {done ? (lang === "it" ? "Recontacto el " : "Follow-up set ") : (lang === "it" ? "Volver a contactar " : "Follow up ")}
            {followUpLabel(f.date, lang === "it" ? "it" : "en")}{f.time ? ` ${f.time}` : ""}
            <span className="text-muted">· “{f.phrase}”</span>
          </button>
        );
      })}
    </div>
  );
}
