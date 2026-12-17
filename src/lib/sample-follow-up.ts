import { addDays } from "@/lib/dates";

/** Samples need time to arrive and be tasted: the follow-up comes back after 10 days. */
export const SAMPLE_FOLLOW_UP_DAYS = 10;

const TITLE = { en: "How did the samples go?", it: "¿Cómo te fue con las muestras?" } as const;

/** Default follow-up day for samples sent on `sentOn` (YYYY-MM-DD). */
export function sampleFollowUpDate(sentOn: string): string {
  return addDays(sentOn, SAMPLE_FOLLOW_UP_DAYS);
}

/** Task title in the rep's language, with what was sent (kept short so it fits one line on My day). */
export function sampleTaskTitle(lang: "en" | "it", summary?: string | null): string {
  const what = (summary ?? "").split(" · ")[0].trim();
  const short = what.length > 80 ? `${what.slice(0, 77).trimEnd()}…` : what;
  return short ? `${TITLE[lang]} (${short})` : TITLE[lang];
}

/** True for a sample follow-up task, whichever language it was written in. */
export function isSampleTask(title: string | null | undefined): boolean {
  const t = (title ?? "").trim();
  return t.startsWith(TITLE.en) || t.startsWith(TITLE.it) || t === "Follow up on samples";
}
