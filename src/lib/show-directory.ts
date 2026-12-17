// US food trade shows worth knowing for an Italian charcuterie brand, so a rep
// picks a show from the list instead of typing it. Dates come from public show
// calendars (Purple Exhibits, Flavorist, Exoptions, ConventionGrid, IDDBA),
// researched 2026-12-03. `check` marks dates found in one secondary source only:
// confirm on the organizer's site before booking. Update this list once a year; until then
// directoryFor() rolls each show into next year (month only, dates left for the rep to confirm).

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
  { name: "Winter FancyFaire (Winter Fancy Food Show)", starts_on: "2027-01-17", ends_on: "2027-01-19", city: "San Francisco", state: "CA", kind: "national", who: "Specialty food buyers, retailers, distributors, foodservice" },
  { name: "NGA Show", starts_on: "2027-01-31", ends_on: "2027-02-02", city: "Las Vegas", state: "NV", kind: "national", who: "Independent grocers and grocery wholesalers", check: true },
  { name: "Annual Meat Conference", starts_on: "2027-03-01", ends_on: "2027-03-03", city: "Grapevine", state: "TX", kind: "national", who: "Meat and deli retail leaders and merchandisers", check: true },
  { name: "Natural Products Expo West", starts_on: "2027-03-02", ends_on: "2027-03-05", city: "Anaheim", state: "CA", kind: "national", who: "Natural and organic grocery buyers, distributors" },
  { name: "New York Restaurant Show", starts_on: "2027-03-07", ends_on: "2027-03-09", city: "New York", state: "NY", kind: "regional", who: "Northeast restaurant operators, independents and groups" },
  { name: "Wisconsin Food & Hospitality Expo", starts_on: "2027-03-10", ends_on: "2027-03-10", city: "West Allis", state: "WI", kind: "regional", who: "Wisconsin restaurants and hospitality", check: true },
  { name: "New England Restaurant & Bar Show", starts_on: "2027-03-21", ends_on: "2027-03-22", city: "Boston", state: "MA", kind: "regional", who: "New England restaurants, bars, food retail", check: true },
  { name: "Cater+Event", starts_on: "2027-03-22", ends_on: "2027-03-25", city: "New Orleans", state: "LA", kind: "national", who: "Caterers and event foodservice", check: true },
  { name: "Bar & Restaurant Expo", starts_on: "2027-03-22", ends_on: "2027-03-24", city: "Las Vegas", state: "NV", kind: "national", who: "Independent bar and restaurant owners", check: true },
  { name: "International Pizza Expo", starts_on: "2027-04-13", ends_on: "2027-04-15", city: "Las Vegas", state: "NV", kind: "national", who: "Pizzeria owners and buyers (salami, toppings)" },
  { name: "Northwest Foodservice Show", starts_on: "2027-04-18", ends_on: "2027-04-19", city: "Portland", state: "OR", kind: "regional", who: "Oregon and Washington restaurant buyers", check: true },
  { name: "National Restaurant Association Show", starts_on: "2027-05-22", ends_on: "2027-05-25", city: "Chicago", state: "IL", kind: "national", who: "Restaurant chains, independents, foodservice buyers" },
  { name: "IDDBA (Dairy, Deli, Bakery)", starts_on: "2027-06-06", ends_on: "2027-06-08", city: "Atlanta", state: "GA", kind: "national", who: "Supermarket deli and cheese buyers, category managers" },
  { name: "Texas Restaurant Show", starts_on: "2027-07-11", ends_on: "2027-07-12", city: "San Antonio", state: "TX", kind: "regional", who: "Texas and Southwest restaurants", check: true },
  { name: "Summer Fancy Food Show", starts_on: "2027-07-25", ends_on: "2027-07-27", city: "New York", state: "NY", kind: "national", who: "Specialty retail, grocers, importers, distributors" },
  { name: "California Restaurant Show", starts_on: "2027-09-12", ends_on: "2027-09-14", city: "Anaheim", state: "CA", kind: "regional", who: "California and Western restaurants", check: true },
  { name: "Newtopia Now", starts_on: "2027-09-14", ends_on: "2027-09-16", city: "Rosemont", state: "IL", kind: "national", who: "Natural grocery buyers, emerging brands" },
  { name: "Americas Food & Beverage Show", starts_on: "2027-09-27", ends_on: "2027-09-29", city: "Miami Beach", state: "FL", kind: "national", who: "Importers, distributors, foodservice buyers", check: true },
  { name: "Nourish Summit & Expo", starts_on: "2027-10-05", ends_on: "2027-10-07", city: "Baltimore", state: "MD", kind: "national", who: "Natural grocery buyers and distributors", check: true },
  // 17 Dec 2026: PLMA 2027 starts 16 Nov (do312 listing; 2026 was 15-17 Nov at Rosemont). One source only.
  { name: "PLMA Private Label Trade Show", starts_on: "2027-11-16", ends_on: "2027-11-18", city: "Rosemont", state: "IL", kind: "national", who: "Retailer and wholesaler private-label buyers", check: true },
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
