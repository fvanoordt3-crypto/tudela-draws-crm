// Apollo.io person lookup: turns Apollo's answer into the few fields the New contact form fills.
// Only public business details (title, work email, LinkedIn link, company, city/state). No scraping:
// Apollo is a licensed data provider with its own API; LinkedIn itself is never contacted.

export interface PersonLookup {
  first_name: string; last_name: string; job_title: string; email: string; linkedin_url: string;
  company: string; website: string; company_phone: string; city: string; state: string; country: string;
  confidence: string;
}

const US_STATES: Record<string, string> = {
  alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA", colorado: "CO", connecticut: "CT", delaware: "DE", "district of columbia": "DC", florida: "FL", georgia: "GA", hawaii: "HI", idaho: "ID", illinois: "IL", indiana: "IN", iowa: "IA", kansas: "KS", kentucky: "KY", louisiana: "LA", maine: "ME", maryland: "MD", massachusetts: "MA", michigan: "MI", minnesota: "MN", mississippi: "MS", missouri: "MO", montana: "MT", nebraska: "NE", nevada: "NV", "new hampshire": "NH", "new jersey": "NJ", "new mexico": "NM", "new york": "NY", "north carolina": "NC", "north dakota": "ND", ohio: "OH", oklahoma: "OK", oregon: "OR", pennsylvania: "PA", "rhode island": "RI", "south carolina": "SC", "south dakota": "SD", tennessee: "TN", texas: "TX", utah: "UT", vermont: "VT", virginia: "VA", washington: "WA", "west virginia": "WV", wisconsin: "WI", wyoming: "WY", "puerto rico": "PR",
};

export function stateCode(state: string | null | undefined): string {
  const s = (state ?? "").trim();
  if (/^[A-Z]{2}$/.test(s)) return s;
  return US_STATES[s.toLowerCase()] ?? "";
}

const COUNTRIES: Record<string, string> = { "united states": "US", italy: "IT", spain: "ES", germany: "DE", france: "FR", "united kingdom": "GB", canada: "CA", mexico: "MX", portugal: "PT", switzerland: "CH", netherlands: "NL", belgium: "BE", austria: "AT" };

/** Apollo people/match answer -> form fields. Returns null when Apollo found nobody. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function fromApollo(json: any): PersonLookup | null {
  const p = json?.person;
  if (!p || typeof p !== "object") return null;
  const org = p.organization ?? {};
  const email = typeof p.email === "string" && p.email.includes("@") && !/email_not_unlocked|domain\.com$/i.test(p.email) ? p.email.toLowerCase() : "";
  const country = COUNTRIES[String(p.country ?? "").toLowerCase()] ?? "";
  return {
    first_name: p.first_name ?? "",
    last_name: p.last_name ?? "",
    job_title: p.title ?? "",
    email,
    linkedin_url: typeof p.linkedin_url === "string" ? p.linkedin_url : "",
    company: org.name ?? "",
    website: org.website_url ?? "",
    company_phone: org.phone ?? org.primary_phone?.number ?? "",
    city: p.city ?? "",
    state: country === "US" || !country ? stateCode(p.state) : "",
    country,
    confidence: p.match_confidence ?? "",
  };
}
