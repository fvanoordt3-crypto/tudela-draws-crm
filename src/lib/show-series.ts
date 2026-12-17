// Trade shows repeat every year. Each year is its own row (an "edition") with its own dates,
// budget and leads; editions of the same show form a "series" so the team can compare
// 1st year, 2nd year, 3rd year... (joe, 11 Dec 2026).

export interface ShowEdition { id: string; name: string; starts_on: string | null; series?: string | null }

const YEAR = /\b(19|20)\d{2}\b/g;

// Same show, new name. The Specialty Food Association replaced the Winter Fancy Food Show
// with the Winter FancyFaire from 2027 (San Francisco), so both are one series.
const RENAMED: Record<string, string> = {
  "winter fancyfaire": "winter fancy food",
  "winter fancy faire": "winter fancy food",
  "winter fancy": "winter fancy food",
  "summer fancyfaire": "summer fancy food",
  "summer fancy faire": "summer fancy food",
  "summer fancy": "summer fancy food",
  "sff": "summer fancy food",
  "wff": "winter fancy food",
  "pizza": "international pizza",
  "lra": "louisiana restaurant association",
};

/** Same show, any year: "Winter Fancy Food Show 2026", "Winter FancyFaire" and "The Winter Fancy Food 2027" all give "winter fancy food". */
export function showKey(name: string): string {
  const k = name.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(YEAR, " ").replace(/['’]/g, "").replace(/[^a-z0-9]+/g, " ")
    .replace(/\b(the|show|expo|fair)\b/g, " ")
    .replace(/\s+/g, " ").trim().slice(0, 120);
  return RENAMED[k] ?? k;
}

/** The series an edition belongs to: the "Same show as" the team picked, else its name. */
export function seriesKey(s: Pick<ShowEdition, "name" | "series">): string {
  return showKey(s.series?.trim() || s.name);
}

/** The year of an edition, from its start date (every show has one: the database requires it). */
export const editionYear = (s: Pick<ShowEdition, "starts_on">): number | null => {
  const y = Number(String(s.starts_on ?? "").slice(0, 4));
  return y >= 1900 && y < 2200 ? y : null;
};

/** "Winter Fancy Food 2026" (adds the year unless the name already has it). */
export function editionLabel(s: Pick<ShowEdition, "name" | "starts_on">): string {
  const y = editionYear(s);
  return y && !s.name.includes(String(y)) ? `${s.name} ${y}` : s.name;
}

/** A show's name without any year: "IDDBA 2026" gives "IDDBA". */
export const baseName = (name: string) => name.replace(YEAR, " ").replace(/\s+/g, " ").trim();

export interface Series<T extends ShowEdition = ShowEdition> {
  key: string;
  /** Name of the newest edition, without the year. */
  name: string;
  /** Oldest first. */
  editions: T[];
  /** Distinct years, oldest first: the 1st year is years[0]. */
  years: number[];
}

/** Groups editions into series; the newest series first by its latest edition. */
export function groupSeries<T extends ShowEdition>(shows: T[]): Series<T>[] {
  const by = new Map<string, T[]>();
  for (const s of shows) {
    const k = seriesKey(s) || s.id;
    by.set(k, [...(by.get(k) ?? []), s]);
  }
  return [...by.entries()].map(([key, eds]) => {
    const editions = [...eds].sort((a, b) => (a.starts_on ?? "").localeCompare(b.starts_on ?? ""));
    const years = [...new Set(editions.map(editionYear).filter((y): y is number => y != null))].sort((a, b) => a - b);
    const last = editions[editions.length - 1];
    const name = (last.series?.trim() ? baseName(last.series) : "") || baseName(last.name) || last.name;
    return { key, name, editions, years };
  }).sort((a, b) => (b.editions[b.editions.length - 1].starts_on ?? "").localeCompare(a.editions[a.editions.length - 1].starts_on ?? ""));
}

/** 1 for the first year we went (counted from the earliest edition in the CRM), 2 for the second... */
export function editionNumber(s: ShowEdition, all: ShowEdition[]): number | null {
  const y = editionYear(s);
  if (y == null) return null;
  const k = seriesKey(s);
  const years = [...new Set(all.filter((x) => seriesKey(x) === k).map(editionYear).filter((v): v is number => v != null))].sort((a, b) => a - b);
  const i = years.indexOf(y);
  return i >= 0 ? i + 1 : null;
}

/** "1st year" / "1° anno". */
export function ordinalYear(n: number, lang: string): string {
  if (lang === "it") return `${n}.º año`;
  const suf = n % 100 >= 11 && n % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th";
  return `${n}${suf} year`;
}
