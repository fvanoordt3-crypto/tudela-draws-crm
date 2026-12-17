// One-tap call outcomes: which outcomes the sheet offers, what each does to the contact's follow-up,
// and which next step it suggests. Pure, so it is shared by the sheet (client) and the server action.

export type CallOutcome = "reached" | "no_answer" | "voicemail" | "callback" | "meeting_set" | "order" | "not_interested";

/** Order shown on the sheet: the most common first. Labels come from ACTIVITY_OUTCOMES in picklists. */
export const CALL_OUTCOMES: CallOutcome[] = ["reached", "no_answer", "voicemail", "callback", "meeting_set", "order", "not_interested"];

export function isCallOutcome(v: unknown): v is CallOutcome {
  return typeof v === "string" && (CALL_OUTCOMES as string[]).includes(v);
}

/**
 * Did the call actually happen? Only then is a follow-up that was due today (or late) done.
 * No answer, voicemail and "call back" leave it on My day: the rep still has to reach them.
 */
export function outcomeClearsFollowUp(outcome: string | null | undefined): boolean {
  return outcome === "reached" || outcome === "meeting_set" || outcome === "order" || outcome === "not_interested";
}

/** The next step offered after the outcome (highlighted, never saved unless tapped). null = none suggested. */
export function suggestedNextStep(outcome: string | null | undefined): { days: number; en: string; it: string } | null {
  switch (outcome) {
    case "callback": return { days: 1, en: "Call back", it: "Volver a llamar" };
    case "no_answer":
    case "voicemail": return { days: 2, en: "Try calling again", it: "Intentar llamar de nuevo" };
    case "reached": return { days: 7, en: "Follow up", it: "Volver a contactar" };
    default: return null;
  }
}

/** Title for the follow-up when the rep picks a date: the suggestion's title, or a plain "Follow up". */
export function nextStepTitle(outcome: string | null | undefined, lang: "en" | "it"): string {
  const s = suggestedNextStep(outcome);
  return s ? s[lang] : lang === "it" ? "Volver a contactar" : "Follow up";
}

/** Quick date chips (days from today). */
export const NEXT_STEP_CHIPS: { days: number; en: string; it: string }[] = [
  { days: 1, en: "Tomorrow", it: "Mañana" },
  { days: 2, en: "In 2 days", it: "En 2 días" },
  { days: 7, en: "Next week", it: "Próxima semana" },
  { days: 14, en: "In 2 weeks", it: "En 2 semanas" },
  { days: 30, en: "In a month", it: "En un mes" },
];
