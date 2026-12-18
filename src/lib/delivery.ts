/**
 * Delivery by zone (Franco, 18 Dec): Tudela ships from Miraflores. Each Lima zone adds a % of the order total.
 * Provinces and abroad: the real courier cost (Olva, Shalom...), typed by hand.
 * The % can be changed in Ventas › Delivery por zona (saved in app_settings 'delivery_pcts' as "5,8,12,15").
 * To move a district to another zone, edit its list here.
 */
export type Zone = { key: string; name: string; pct: number; districts: string[] };

export const ZONES: Zone[] = [
  { key: "z1", name: "Zona 1 (cerca)", pct: 5, districts: ["miraflores", "san isidro", "barranco", "surquillo", "san borja", "surco", "santiago de surco", "lince", "jesus maria", "magdalena", "magdalena del mar"] },
  { key: "z2", name: "Zona 2", pct: 8, districts: ["chorrillos", "la molina", "san miguel", "pueblo libre", "la victoria", "cercado de lima", "lima", "brena", "san juan de miraflores", "sjm", "san luis", "santa anita", "el agustino", "rimac"] },
  { key: "z3", name: "Zona 3 (lejos)", pct: 12, districts: ["callao", "bellavista", "la perla", "la punta", "ventanilla", "los olivos", "san martin de porres", "smp", "san juan de lurigancho", "sjl", "ate", "villa maria del triunfo", "villa el salvador", "comas", "independencia", "puente piedra", "carabayllo", "cieneguilla", "pachacamac", "chaclacayo", "chosica"] },
  { key: "z4", name: "Playas sur", pct: 15, districts: ["lurin", "punta hermosa", "punta negra", "san bartolo", "santa maria del mar", "pucusana", "asia"] },
];
export const COURIER = { key: "courier", name: "Provincias / courier (costo real)" };

const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim().replace(/\s+/g, " ");

/** The zones with the % saved in settings ("5,8,12,15"), or the defaults above. */
export function zonesWith(saved: string | null | undefined): Zone[] {
  const nums = (saved ?? "").split(",").map((x) => Number(x.trim()));
  return ZONES.map((z, i) => (Number.isFinite(nums[i]) && nums[i] >= 0 && (saved ?? "").trim() ? { ...z, pct: nums[i] } : z));
}

/** Zone for a district (null = outside Lima: courier). */
export function zoneOf(district: string | null | undefined, zones: Zone[] = ZONES): Zone | null {
  if (!district) return null;
  const d = fold(district);
  return zones.find((z) => z.districts.includes(d)) ?? null;
}

/** Delivery fee for an order total in a zone, rounded to the sol. */
export const feeFor = (total: number | null | undefined, zone: Zone | null) =>
  zone && total ? Math.round((total * zone.pct) / 100) : null;
