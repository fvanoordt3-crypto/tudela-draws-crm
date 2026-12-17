// Peru's departments (plus Callao) with a broad group (Lima, North, South, Center & East). The database
// column is still called "province" (a 2-letter code); the UI calls it "Departamento".
// Who covers a department is NOT decided here: each rep's zone is the list on their profile.

export const PROVINCES: { code: string; name: string; region: string }[] = [
  { code: "AM", name: "Amazonas", region: "North" },
  { code: "AN", name: "Áncash", region: "North" },
  { code: "AP", name: "Apurímac", region: "South" },
  { code: "AR", name: "Arequipa", region: "South" },
  { code: "AY", name: "Ayacucho", region: "South" },
  { code: "CJ", name: "Cajamarca", region: "North" },
  { code: "CL", name: "Callao", region: "Lima" },
  { code: "CU", name: "Cusco", region: "South" },
  { code: "HV", name: "Huancavelica", region: "Center & East" },
  { code: "HC", name: "Huánuco", region: "Center & East" },
  { code: "IC", name: "Ica", region: "South" },
  { code: "JU", name: "Junín", region: "Center & East" },
  { code: "LL", name: "La Libertad", region: "North" },
  { code: "LB", name: "Lambayeque", region: "North" },
  { code: "LI", name: "Lima", region: "Lima" },
  { code: "LO", name: "Loreto", region: "Center & East" },
  { code: "MD", name: "Madre de Dios", region: "Center & East" },
  { code: "MO", name: "Moquegua", region: "South" },
  { code: "PA", name: "Pasco", region: "Center & East" },
  { code: "PI", name: "Piura", region: "North" },
  { code: "PU", name: "Puno", region: "South" },
  { code: "SM", name: "San Martín", region: "Center & East" },
  { code: "TA", name: "Tacna", region: "South" },
  { code: "TU", name: "Tumbes", region: "North" },
  { code: "UC", name: "Ucayali", region: "Center & East" },
];

export const STATES = PROVINCES;

/**
 * Mexico (joe, 16 Dec 2026: Michele covers it). Not a US state, so it stays out of the State pickers;
 * it is one more area a rep's territory can hold. Contacts and companies in Mexico are saved with
 * province "MX" (country MX), so lists, My day and the By state table treat it like a state.
 */
export const MEXICO = { code: "MX", name: "Mexico", region: "Mexico" } as const;

/** Every area a territory can hold: the US states plus Mexico. */
export const TERRITORY_AREAS: { code: string; name: string; region: string }[] = [...PROVINCES, MEXICO];

export const REGIONS = ["Lima", "North", "South", "Center & East"];

export function regionOf(code: string | null | undefined): string | null {
  if (!code) return null;
  return TERRITORY_AREAS.find((p) => p.code === code)?.region ?? null;
}
