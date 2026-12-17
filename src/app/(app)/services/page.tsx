import { createClient } from "@/lib/supabase/server";
import { getT, requireProfile } from "@/lib/session";
import { localDate } from "@/lib/dates";
import { soles } from "@/lib/services";
import { ServiceBoard, type ServiceRow } from "./service-board";

export const dynamic = "force-dynamic";

/**
 * Services pipeline: murals, brand collabs, art licensing and commissions.
 * Stages and kinds live in src/lib/services.ts; the table is public.service_projects.
 */
export default async function ServicesPage({ searchParams }: { searchParams: Promise<{ new?: string; company?: string; contact?: string }> }) {
  const me = await requireProfile();
  const { lang } = await getT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const sp = await searchParams;
  const supabase = await createClient();
  const [{ data, error }, { data: companies }, { data: contacts }] = await Promise.all([
    supabase.from("service_projects").select("*, companies(name), contacts(full_name)").is("deleted_at", null).order("due_date", { ascending: true, nullsFirst: false }).limit(500),
    supabase.from("companies").select("id, name").is("deleted_at", null).order("name").limit(1000),
    supabase.from("contacts").select("id, full_name").is("deleted_at", null).eq("audience", "business").order("full_name").limit(1000),
  ]);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows: ServiceRow[] = ((data ?? []) as any[]).map((r) => ({
    id: r.id, name: r.name, kind: r.kind, stage: r.stage, value: r.value == null ? null : Number(r.value), deposit: r.deposit == null ? null : Number(r.deposit),
    due_date: r.due_date, location: r.location, notes: r.notes, company_id: r.company_id, contact_id: r.contact_id,
    company_name: r.companies?.name ?? null, contact_name: r.contacts?.full_name ?? null,
  }));
  const open = rows.filter((r) => r.stage !== "delivered" && r.stage !== "lost");
  const year = localDate().slice(0, 4);
  const deliveredYear = rows.filter((r) => r.stage === "delivered" && (r.due_date ?? "").startsWith(year));
  const sum = (list: ServiceRow[], k: "value" | "deposit") => list.reduce((s, r) => s + (r[k] ?? 0), 0);
  const tile = (label: string, value: string, hint?: string) => (
    <div className="rounded-2xl border border-line bg-white px-4 py-3">
      <p className="text-xs text-muted">{label}</p>
      <p className="tabular mt-0.5 text-xl font-semibold tracking-tight">{value}</p>
      {hint && <p className="text-[11px] text-muted">{hint}</p>}
    </div>
  );

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{L("Services", "Servicios")}</h1>
        <p className="text-sm text-muted">{L("Murals, brand collabs, art licensing and commissions, from brief to delivery.", "Murales, colaboraciones con marcas, licencias de arte y encargos, del brief a la entrega.")}</p>
      </div>
      {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error.message}</p>}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tile(L("Open projects", "Proyectos abiertos"), String(open.length))}
        {tile(L("Open value", "Valor en curso"), soles(sum(open, "value")))}
        {tile(L("Deposits received", "Adelantos recibidos"), soles(sum(open, "deposit")), L("on open projects", "en proyectos abiertos"))}
        {tile(L(`Delivered in ${year}`, `Entregado en ${year}`), soles(sum(deliveredYear, "value")), L(`${deliveredYear.length} projects`, `${deliveredYear.length} proyectos`))}
      </div>
      <ServiceBoard rows={rows} canEdit={me.role !== "viewer"} companies={companies ?? []} contacts={(contacts ?? []) as { id: string; full_name: string }[]}
        openNew={sp.new === "1"} preset={{ company_id: sp.company ?? null, contact_id: sp.contact ?? null }} />
    </div>
  );
}
