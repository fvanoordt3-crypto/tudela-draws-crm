import { createClient } from "@/lib/supabase/server";
import { getT, requireProfile } from "@/lib/session";
import { CollabList, type CollabRow } from "./collab-list";

export const dynamic = "force-dynamic";

/** Brand collaborations: done, in progress and brands to pitch. Table: public.collaborations. */
export default async function CollabsPage() {
  const me = await requireProfile();
  const { lang } = await getT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const supabase = await createClient();
  const [{ data, error }, { data: companies }, { data: projects }] = await Promise.all([
    supabase.from("collaborations").select("*, companies(name)").is("deleted_at", null).order("brand").limit(500),
    supabase.from("companies").select("id, name").is("deleted_at", null).order("name").limit(1000),
    supabase.from("service_projects").select("company_id, stage").is("deleted_at", null).not("company_id", "is", null),
  ]);
  const projectCount = new Map<string, number>();
  for (const p of projects ?? []) if (p.company_id) projectCount.set(p.company_id, (projectCount.get(p.company_id) ?? 0) + 1);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows: CollabRow[] = ((data ?? []) as any[]).map((r) => ({
    id: r.id, brand: r.brand, status: r.status, collection: r.collection, year: r.year, products: r.products, instagram: r.instagram, link: r.link,
    notes: r.notes, company_id: r.company_id, company_name: r.companies?.name ?? null, projects: r.company_id ? projectCount.get(r.company_id) ?? 0 : 0,
  }));
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{L("Collaborations", "Colaboraciones")}</h1>
        <p className="text-sm text-muted">{L("Brands Bruno has worked with, is talking to, or wants to pitch.", "Marcas con las que Bruno ya trabajó, con las que conversa o a las que quiere proponer.")}</p>
      </div>
      {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error.message}</p>}
      <CollabList rows={rows} companies={companies ?? []} canEdit={me.role !== "viewer"} />
    </div>
  );
}
