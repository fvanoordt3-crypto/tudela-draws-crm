// "tomorrow at 3pm", "next Monday morning", "dec 12 at 10:30", "domani alle 15": a date and a time from speech.
import { safeZone, addDays, localDate, localDayStart, zonedMs } from "./dates";

export interface When { date: string | null; time: string | null; /** the sentence without the date and time words */ rest: string }

const DAYS: [RegExp, number][] = [
  [/\b(sunday|domenica)\b/, 0], [/\b(monday|lunedi)\b/, 1], [/\b(tuesday|martedi)\b/, 2], [/\b(wednesday|mercoledi)\b/, 3],
  [/\b(thursday|giovedi)\b/, 4], [/\b(friday|venerdi)\b/, 5], [/\b(saturday|sabato)\b/, 6],
];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTHS_IT = ["gen", "feb", "mar", "apr", "mag", "giu", "lug", "ago", "set", "ott", "nov", "dic"];
const pad = (n: number) => String(n).padStart(2, "0");

/** Input is lowercase and accent-free. `today` is the Eastern date (YYYY-MM-DD). */
export function parseWhen(input: string, today = localDate()): When {
  let s = ` ${input} `;
  let date: string | null = null;
  let time: string | null = null;
  const cut = (re: RegExp) => { s = s.replace(re, " "); };

  // ---- time ----
  let m: RegExpMatchArray | null;
  if ((m = s.match(/\b(?:at|alle|alle ore|ore|@)?\s*(\d{1,2})[:.](\d{2})\s*(am|pm|a\.m\.|p\.m\.)?(?=\s|$)/)) && Number(m[1]) < 24 && Number(m[2]) < 60) {
    let h = Number(m[1]);
    if (m[3]?.startsWith("p") && h < 12) h += 12;
    if (m[3]?.startsWith("a") && h === 12) h = 0;
    time = `${pad(h)}:${m[2]}`; cut(m[0].length > 3 ? new RegExp(m[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) : /$^/);
  } else if ((m = s.match(/\b(?:at|alle|alle ore|ore|@)?\s*(\d{1,2})\s*(am|pm|a\.m\.|p\.m\.)(?=\s|$)/))) {
    let h = Number(m[1]);
    if (h >= 1 && h <= 12) { if (m[2].startsWith("p") && h < 12) h += 12; if (m[2].startsWith("a") && h === 12) h = 0; time = `${pad(h)}:00`; cut(new RegExp(m[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))); }
  } else if ((m = s.match(/\b(?:at|alle|alle ore|ore)\s+(\d{1,2})(?=\s|$)/))) {
    const n = Number(m[1]);
    if (n >= 1 && n <= 23) { const h = n >= 1 && n <= 7 ? n + 12 : n; time = `${pad(h)}:00`; cut(new RegExp(m[0])); }
  } else if (/\b(noon|midday|mezzogiorno)\b/.test(s)) { time = "12:00"; cut(/\b(noon|midday|mezzogiorno)\b/); }
  else if (/\b(morning|mattina|mattino)\b/.test(s)) { time = "09:00"; cut(/\b(in the |this |di |nel |la )?(morning|mattina|mattino)\b/); }
  else if (/\b(afternoon|pomeriggio)\b/.test(s)) { time = "14:00"; cut(/\b(in the |this |nel |il )?(afternoon|pomeriggio)\b/); }
  else if (/\b(evening|tonight|sera|stasera)\b/.test(s)) { time = "17:00"; cut(/\b(in the |this )?(evening|sera)\b/); }

  // ---- date ----
  if (/\b(day after tomorrow|dopodomani)\b/.test(s)) { date = addDays(today, 2); cut(/\b(day after tomorrow|dopodomani)\b/); }
  else if (/\b(tomorrow|domani)\b/.test(s)) { date = addDays(today, 1); cut(/\b(tomorrow|domani)\b/); }
  else if (/\b(today|tonight|oggi|stasera)\b/.test(s)) { date = today; cut(/\b(today|tonight|oggi|stasera)\b/); }
  else if ((m = s.match(/\b(?:in|tra|fra)\s+(\d{1,2})\s+(day|days|giorno|giorni|week|weeks|settimana|settimane)\b/))) {
    const n = Number(m[1]) * (/^(week|settiman)/.test(m[2]) ? 7 : 1); date = addDays(today, n); cut(new RegExp(m[0]));
  } else if (/\b(next week|settimana prossima|prossima settimana)\b/.test(s)) { date = addDays(today, 7 - ((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7)); cut(/\b(next week|settimana prossima|prossima settimana)\b/); }
  else {
    const dow = new Date(`${today}T00:00:00Z`).getUTCDay();
    for (const [re, n] of DAYS) {
      if (re.test(s)) {
        let diff = (n - dow + 7) % 7;
        if (diff === 0) diff = 7;
        date = addDays(today, diff);
        cut(new RegExp(`\\b(next |this |on |per |il |prossimo |di )?${re.source.replace(/^\\b/, "")}`));
        break;
      }
    }
    if (!date) {
      const mi = MONTHS.map((x, i) => [x, i] as const).concat(MONTHS_IT.map((x, i) => [x, i] as const));
      let day = 0, mon = -1;
      let mm = s.match(/\b(?:on |the |il )?([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b/);
      if (mm) { const hit = mi.find(([x]) => mm![1].startsWith(x)); if (hit) { mon = hit[1]; day = Number(mm[2]); cut(new RegExp(mm[0])); } }
      if (mon < 0 && (mm = s.match(/\b(?:on |il )?(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?([a-z]{3,9})\b/))) {
        const hit = mi.find(([x]) => mm![2].startsWith(x)); if (hit) { mon = hit[1]; day = Number(mm[1]); cut(new RegExp(mm[0])); }
      }
      if (mon < 0 && (mm = s.match(/\b(\d{1,2})\/(\d{1,2})\b/))) { mon = Number(mm[1]) - 1; day = Number(mm[2]); cut(new RegExp(mm[0])); }
      if (mon >= 0 && mon < 12 && day >= 1 && day <= 31) {
        const y = Number(today.slice(0, 4));
        let d = `${y}-${pad(mon + 1)}-${pad(day)}`;
        if (d < today) d = `${y + 1}-${pad(mon + 1)}-${pad(day)}`;
        date = d;
      }
    }
  }
  return { date, time, rest: s.replace(/\s+/g, " ").trim() };
}

/** Date + HH:MM on the wall clock of `tz` (Eastern by default) to an ISO instant. */
export function whenToIso(date: string, time: string, tz?: string): string {
  const [h, mi] = time.split(":").map(Number);
  if (!tz) return new Date(Date.parse(localDayStart(date)) + (h * 60 + mi) * 60000).toISOString();
  return new Date(zonedMs(date, h * 60 + mi, safeZone(tz))).toISOString();
}
