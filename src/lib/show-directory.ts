// Fairs, bazaars and trade shows in Peru that fit Tudela Draws (surf art on towels, apparel and
// accessories, plus murals and brand collaborations), so the team picks one from the list instead of
// typing it. Researched 2026-12-17 (Pinta Lima, Lima Design Week, EventsEye Lima, Brasa Producciones).
// `check` = month known but exact dates not published yet: confirm on the organizer's site before booking.
// `state` holds the department code (LI = Lima). Update this list once a year; until then
// directoryFor() rolls each show into next year (month only, dates left for the team to confirm).

export interface DirectoryShow {
  name: string;
  starts_on: string;
  ends_on: string;
  city: string;
  state: string;
  kind: "national" | "regional";
  /** Who walks the floor, in a few words. */
  who: string;
  check?: boolean;
  /**
   * Next year's edition of a show whose dates are not out yet (made by directoryFor, never typed in).
   * Only the month is known; picking it fills name and place but leaves the dates empty (never guess).
   */
  estimated?: boolean;
  /** For an estimated edition: the dates of the last edition on file. */
  last?: { starts_on: string; ends_on: string };
}

export const SHOW_DIRECTORY: DirectoryShow[] = [
  { name: "Temporada de verano Asia / Punta Hermosa (pop-ups y bazares de playa)", starts_on: "2027-01-08", ends_on: "2027-03-14", city: "Asia / Punta Hermosa", state: "LI", kind: "regional", who: "Veraneantes y surfistas: público directo para toallas, gorras y polos", check: true },
  { name: "Pinta Lima (feria de arte)", starts_on: "2027-04-22", ends_on: "2027-04-25", city: "Miraflores, Lima", state: "LI", kind: "national", who: "Coleccionistas, galerías y marcas: arte, licencias y murales" },
  { name: "ExpoPyme (junio)", starts_on: "2027-06-01", ends_on: "2027-06-03", city: "Jesús María, Lima", state: "LI", kind: "regional", who: "Emprendedores, compras corporativas y regalos de empresa", check: true },
  { name: "Perú Moda", starts_on: "2027-08-01", ends_on: "2027-08-03", city: "Santiago de Surco, Lima", state: "LI", kind: "national", who: "Compradores de moda y marcas: colaboraciones y mayoristas", check: true },
  { name: "Expodeco", starts_on: "2027-09-08", ends_on: "2027-09-12", city: "Lima", state: "LI", kind: "national", who: "Arquitectos, interioristas, hoteles y restaurantes: murales y arte" },
  { name: "Grafinca (comunicación visual y publicidad)", starts_on: "2027-09-01", ends_on: "2027-09-03", city: "Lima", state: "LI", kind: "national", who: "Agencias y marcas: ilustración para campañas y merch", check: true },
  { name: "Perú Deco", starts_on: "2027-10-01", ends_on: "2027-10-03", city: "Santiago de Surco, Lima", state: "LI", kind: "national", who: "Decoración y hogar: arte aplicado y licencias", check: true },
  { name: "ExpoPyme (noviembre)", starts_on: "2027-11-02", ends_on: "2027-11-04", city: "Jesús María, Lima", state: "LI", kind: "regional", who: "Emprendedores, compras corporativas y regalos de fin de año", check: true },
  { name: "Expotextil / Stampertex Perú", starts_on: "2027-11-04", ends_on: "2027-11-07", city: "Santiago de Surco, Lima", state: "LI", kind: "national", who: "Proveedores de sublimación y confección (toallas, polos)", check: true },
  { name: "Lima Design Week", starts_on: "2027-11-17", ends_on: "2027-12-01", city: "Lima", state: "LI", kind: "national", who: "Diseñadores, marcas y público de diseño", check: true },
  { name: "Feria del Patio MALI (Navidad)", starts_on: "2027-12-03", ends_on: "2027-12-05", city: "Cercado de Lima", state: "LI", kind: "regional", who: "Público de diseño y regalos: venta directa", check: true },
  { name: "Bazar Navideño Cámara de Comercio de Lima", starts_on: "2027-12-04", ends_on: "2027-12-06", city: "Jesús María, Lima", state: "LI", kind: "regional", who: "Regalos de Navidad: venta directa y corporativa", check: true },
  { name: "Feria Navideña Jockey", starts_on: "2027-12-15", ends_on: "2027-12-26", city: "Santiago de Surco, Lima", state: "LI", kind: "regional", who: "Compras de Navidad: venta directa", check: true },
];

/** Shows still to come, soonest first (confirmed dates only). */
export const upcomingDirectory = (today: string) => SHOW_DIRECTORY.filter((s) => s.ends_on >= today).sort((a, b) => a.starts_on.localeCompare(b.starts_on));

const shiftYear = (iso: string, n: number) => `${Number(iso.slice(0, 4)) + n}${iso.slice(4)}`;
const plusMonths = (iso: string, m: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + m);
  return d.toISOString().slice(0, 10);
};

/**
 * The show calendar for the next `months` months, whatever today is (demo 17 Dec 2026: the list
 * stopped at Nourish on 5 Oct 2027 and would have emptied out over the year). Confirmed dates first;
 * every show held once a year also gets its next editions, marked estimated with only the month known,
 * until the list is updated with the real dates. Soonest first.
 */
export function directoryFor(today: string, months = 12, list: DirectoryShow[] = SHOW_DIRECTORY): DirectoryShow[] {
  const horizon = plusMonths(today, months);
  const known = new Set(list.map((s) => `${s.name}|${s.starts_on.slice(0, 4)}`));
  const out: DirectoryShow[] = [];
  for (const s of list) {
    if (s.ends_on >= today && s.starts_on <= horizon) out.push(s);
    for (let n = 1; n <= 3; n++) {
      const starts = shiftYear(s.starts_on, n), ends = shiftYear(s.ends_on || s.starts_on, n);
      if (starts > horizon) break;
      if (ends < today || known.has(`${s.name}|${starts.slice(0, 4)}`)) continue;
      out.push({ ...s, starts_on: starts, ends_on: ends, estimated: true, check: true, last: { starts_on: s.starts_on, ends_on: s.ends_on || s.starts_on } });
    }
  }
  return out.sort((a, b) => a.starts_on.localeCompare(b.starts_on) || a.name.localeCompare(b.name));
}

/** A web search for a show's dates in a given year (the organizer's page is usually the first hit). */
export const datesSearchUrl = (s: Pick<DirectoryShow, "name" | "starts_on">) =>
  `https://www.google.com/search?q=${encodeURIComponent(`${s.name.replace(/ \(.*\)$/, "")} ${s.starts_on.slice(0, 4)} dates`)}`;
