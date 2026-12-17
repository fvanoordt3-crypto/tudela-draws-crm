/**
 * Filters for "Every show by year" on the Shows page (joe, 14 Dec 2026):
 * search, year, show type, who is going, and whether the show brought leads.
 * A show (series) stays listed when at least one of its years matches; only matching years are shown.
 */
export interface ShowFilterLine { year: number | null; leads: number; kind?: string; attendees?: string[]; label?: string; city?: string | null; state?: string | null }
export interface ShowFilter { q: string; year: string; kind: string; rep: string; leads: "" | "yes" | "no" }
export const NO_SHOW_FILTER: ShowFilter = { q: "", year: "", kind: "", rep: "", leads: "" };

export const isShowFiltered = (f: ShowFilter) => !!(f.q.trim() || f.year || f.kind || f.rep || f.leads);

const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

export function filterShowSeries<L extends ShowFilterLine, S extends { name: string; lines: L[] }>(series: S[], f: ShowFilter): S[] {
  const words = fold(f.q).split(/\s+/).filter(Boolean);
  const keep = (g: S, x: L) => {
    if (f.year && String(x.year ?? "") !== f.year) return false;
    if (f.kind && x.kind !== f.kind) return false;
    if (f.rep && !(x.attendees ?? []).includes(f.rep)) return false;
    if (f.leads === "yes" && !x.leads) return false;
    if (f.leads === "no" && x.leads) return false;
    if (words.length) {
      const hay = fold([g.name, x.label, x.city, x.state, x.year].filter(Boolean).join(" "));
      if (!words.every((w) => hay.includes(w))) return false;
    }
    return true;
  };
  return series.map((g) => ({ ...g, lines: g.lines.filter((x) => keep(g, x)) })).filter((g) => g.lines.length > 0);
}
