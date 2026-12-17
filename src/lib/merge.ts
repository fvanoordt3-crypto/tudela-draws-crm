// Merge fields for mass email: "Hi {first}," becomes "Hi Maria," for each person.
// {first|there} gives a fallback for people with no first name. Unknown fields are caught before sending.

export const MERGE_FIELDS: { key: string; en: string; it: string; fallback: string }[] = [
  { key: "first", en: "First name", it: "Nombre", fallback: "there" },
  { key: "last", en: "Last name", it: "Apellido", fallback: "" },
  { key: "full", en: "Full name", it: "Nombre completo", fallback: "there" },
  { key: "company", en: "Company", it: "Empresa", fallback: "your team" },
  { key: "city", en: "City", it: "Ciudad", fallback: "your area" },
  { key: "state", en: "State", it: "Estado", fallback: "your state" },
  { key: "me", en: "My name (AE)", it: "Mi nombre (vendedor)", fallback: "" },
  { key: "my_phone", en: "My phone (AE)", it: "Mi teléfono", fallback: "" },
];

export type MergeVars = Partial<Record<string, string | null | undefined>>;
const TOKEN = /\{\s*([a-z_]+)\s*(?:\|([^{}]*))?\}/gi;

export function renderMerge(text: string, vars: MergeVars): string {
  return text.replace(TOKEN, (whole, key: string, fb?: string) => {
    const k = key.toLowerCase();
    const def = MERGE_FIELDS.find((f) => f.key === k);
    if (!def) return whole;
    const v = (vars[k] ?? "").toString().trim();
    return v || (fb !== undefined ? fb.trim() : def.fallback);
  });
}

/** Field names in the text that we do not know (typos like {frist}). */
export function unknownFields(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(TOKEN)) if (!MERGE_FIELDS.some((f) => f.key === m[1].toLowerCase())) out.add(m[0]);
  return [...out];
}

/** Text that looks like a field but is broken ("{first" or "{{first}}"). */
export function brokenBraces(text: string): boolean {
  const stripped = text.replace(TOKEN, "");
  return /[{}]/.test(stripped);
}
