/**
 * Forgiving search for the catalog: "prosciuto parma", "mortadela", "sopresata"
 * and "pr4" should all find what the rep meant, like a search engine does.
 */
export const foldText = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

/** Edit distance with an early stop once it exceeds max (Damerau: a swap counts as one). */
export function editDistance(a: string, b: string, max = 3): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const prev2: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur.push(v);
      rowMin = Math.min(rowMin, v);
    }
    if (rowMin > max) return max + 1;
    prev2.splice(0, prev2.length, ...prev);
    prev = cur;
  }
  return prev[b.length];
}

const allowed = (len: number) => (len <= 3 ? 0 : len <= 5 ? 1 : 2);

/** How well one query word matches a text: 3 exact/contained, 2 word start, 1 close spelling, 0 no match. */
function termScore(term: string, words: string[], hay: string): number {
  if (hay.includes(term)) return 3;
  // Item numbers: "pr4" or "pr 0004" finds PR0004.
  const code = term.replace(/^([a-z]{2,3})0*(\d+)$/, "$1$2");
  if (words.some((w) => w.replace(/^([a-z]{2,3})0*(\d+)$/, "$1$2") === code && /\d/.test(code))) return 3;
  const max = allowed(term.length);
  if (!max) return 0;
  for (const w of words) {
    if (w.length < 3) continue;
    if (editDistance(term, w, max) <= max) return 1;
    // A misspelt start of a longer word: "prosciut" ~ "prosciutto", "mortad" ~ "mortadella".
    if (w.length > term.length && editDistance(term, w.slice(0, term.length), max) <= Math.max(0, max - 1)) return 1;
  }
  return 0;
}

/** Score a text against a query; 0 means it does not match. Every query word has to match something. */
export function fuzzyScore(query: string, text: string): number {
  const terms = foldText(query).split(" ").filter(Boolean);
  if (!terms.length) return 1;
  const hay = foldText(text);
  const words = hay.split(" ");
  let total = 0;
  for (const t of terms) {
    const s = termScore(t, words, hay);
    if (!s) return 0;
    total += s;
  }
  return total;
}

/** Closest product words to a query word, for "Did you mean…?" when nothing matches. */
export function suggest(query: string, texts: string[], limit = 3): string[] {
  const terms = foldText(query).split(" ").filter((t) => t.length > 3);
  if (!terms.length) return [];
  const vocab = new Set(texts.flatMap((t) => foldText(t).split(" ").filter((w) => w.length > 3 && !/\d/.test(w))));
  const scored: [string, number][] = [];
  for (const w of vocab) {
    const d = Math.min(...terms.map((t) => editDistance(t, w, 3)));
    if (d <= 3) scored.push([w, d]);
  }
  return scored.sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0])).slice(0, limit).map(([w]) => w);
}
