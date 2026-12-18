import { createClient } from "@/lib/supabase/server";
import { getT, isManager, requireProfile } from "@/lib/session";
import { repColor, statesOf, teamReps } from "@/lib/territories";
import { placeContacts, type MapCompany, type MapContact } from "@/lib/territory-map";
import { TerritoryMap } from "./territory-map";
import { MapTabs } from "@/components/map-tabs";
import { Card } from "@/components/ui";
import { COUNTRY_NAME, districtOf } from "@/lib/lima-districts";
import { DistrictMap, type Abroad, type DistrictPoint } from "./district-map";

export const dynamic = "force-dynamic";

/**
 * Territory map: each rep's zone is exactly the states assigned to them (shared states show in both
 * colors), where the contacts and companies are, and which states have nobody yet. A contact counts in
 * its company's state. Anyone can look at the whole team or one rep's zone.
 */
export default async function MapPage({ searchParams }: { searchParams: Promise<{ rep?: string }> }) {
  const me = await requireProfile();
  const { lang } = await getT();
  const sp = await searchParams;
  const supabase = await createClient();
  const [{ data: people }, { data: seats }, { data: rows }, { data: cos }] = await Promise.all([
    supabase.from("profiles").select("id, full_name, territory, role").eq("active", true).neq("role", "viewer").order("full_name"),
    supabase.from("sales_seats").select("key, display_name, territory, profile_id"),
    supabase.from("contacts").select("id, full_name, company_name, company_id, status, city, province, owner_id").is("deleted_at", null).limit(50000),
    supabase.from("companies").select("id, name, city, province, account_type, owner_id").is("deleted_at", null).limit(50000),
  ]);
  // Lima by district (Tudela sells mostly in Lima), the rest of Peru by city, and sales abroad by country.
  const { data: places } = await supabase.from("contacts").select("id, full_name, status, city, province, custom").is("deleted_at", null).limit(50000);
  const byDistrict = new Map<string, DistrictPoint>();
  const other = new Map<string, number>();
  const abroadBy = new Map<string, Abroad>();
  for (const c of places ?? []) {
    const extra = (c.custom ?? {}) as { district?: string; country?: string };
    const person = { id: c.id as string, name: (c.full_name as string) ?? "—" };
    if (extra.country) {
      const country = COUNTRY_NAME[extra.country] ?? extra.country;
      const a = abroadBy.get(country) ?? { country, people: [] };
      a.people.push({ ...person, place: c.city ?? "" });
      abroadBy.set(country, a);
      continue;
    }
    const d = districtOf(c.city) ?? districtOf(extra.district);
    if (d) {
      const pt = byDistrict.get(d.name) ?? { name: d.name, at: d.at, total: 0, clients: 0, people: [] };
      pt.total++;
      if (c.status === "client") pt.clients++;
      pt.people.push(person);
      byDistrict.set(d.name, pt);
    } else if (c.city) {
      other.set(c.city, (other.get(c.city) ?? 0) + 1);
    }
  }
  const otherPeru = [...other].map(([place, total]) => ({ place, total })).sort((a, b) => b.total - a.total);

  const companies = ((cos ?? []) as MapCompany[]).map((c) => ({ ...c, province: c.province ? c.province.trim().toUpperCase() : null }));
  const everyone = placeContacts((rows ?? []) as MapContact[], companies);
  const team = teamReps((people ?? []) as never[], (seats ?? []) as never[]);
  const statesFor = (id: string) => new Set(statesOf(team.find((p) => p.id === id)?.territory));
  // A rep's zone: the contacts and companies in their states, plus the ones they added anywhere.
  const zone = <T extends { province: string | null; owner_id: string | null }>(list: T[], id: string) => {
    const st = statesFor(id);
    return list.filter((c) => c.owner_id === id || (!!c.province && st.has(c.province)));
  };
  const reps = team.map((p) => ({ ...p, states: statesOf(p.territory) })).filter((r) => r.states.length || zone(everyone, r.id).length || r.id === me.id);
  const meRep = reps.some((r) => r.id === me.id && r.states.length > 0);
  // Default: a rep with states opens on their own zone; the owner, managers and reps with no states yet on the whole team.
  const rep = sp.rep === "all" || reps.some((r) => r.id === sp.rep) ? sp.rep! : meRep ? me.id : "all";

  return (
    <>
    <MapTabs active="map" lang={lang} />
    <Card title="Lima por distrito" className="mb-4">
      <DistrictMap points={[...byDistrict.values()]} abroad={[...abroadBy.values()]} otherPeru={otherPeru} />
    </Card>
    <TerritoryMap
      lang={lang === "it" ? "it" : "en"}
      contacts={rep === "all" ? everyone : zone(everyone, rep)}
      companies={rep === "all" ? companies : zone(companies, rep)}
      allContacts={everyone}
      allCompanies={companies}
      reps={reps.map((r) => ({ id: r.id, name: r.name, states: r.states, pending: !!r.pending, color: repColor(team, r.id) }))}
      rep={rep}
      defaultRep={meRep ? me.id : "all"}
      meId={me.id}
      manager={isManager(me)}
      owners={Object.fromEntries((people ?? []).map((r) => [r.id, r.full_name as string]))}
      loadedAt={new Date().toISOString()}
    />
    </>
  );
}
