import { createClient } from "@/lib/supabase/server";
import { getT, requireProfile } from "@/lib/session";
import { teamReps } from "@/lib/territories";
import { countByState, placeContacts, type MapContact } from "@/lib/territory-map";
import { Territories } from "./territories";
import { MapTabs } from "@/components/map-tabs";

export const dynamic = "force-dynamic";

/** Who covers which state. The admin assigns; every rep sees the whole map with their own states highlighted. */
export default async function TerritoriesPage() {
  const me = await requireProfile();
  const { lang } = await getT();
  const supabase = await createClient();
  const [{ data: people }, { data: cos }, { data: rows }, { data: seats }] = await Promise.all([
    supabase.from("profiles").select("id, full_name, territory, role").eq("active", true).neq("role", "viewer").order("full_name"),
    supabase.from("companies").select("id, city, province").is("deleted_at", null).limit(50000),
    // Same contacts as the map: business contacts, counted in their company's state.
    supabase.from("contacts").select("id, full_name, company_name, company_id, status, city, province, owner_id").is("deleted_at", null).eq("audience", "business").limit(50000),
    supabase.from("sales_seats").select("key, display_name, territory, profile_id").order("display_name"),
  ]);
  // Only reps get states: admins and managers oversee and have nothing assigned. Sales team members
  // who have not joined yet appear by name (their seat) so the map shows the real team.
  const reps = teamReps((people ?? []) as never[], (seats ?? []) as never[]);
  const companies = (cos ?? []) as { id: string; city: string | null; province: string | null }[];
  const counts = countByState(placeContacts((rows ?? []) as MapContact[], companies), companies);
  const stats = Object.fromEntries(counts);
  return (
    <>
      <MapTabs active="territories" lang={lang} />
      <Territories lang={lang === "it" ? "it" : "en"} meId={me.id} admin={me.role === "admin"} reps={reps} stats={stats} />
    </>
  );
}
