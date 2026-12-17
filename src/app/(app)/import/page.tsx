import { createClient } from "@/lib/supabase/server";
import { canWrite, getT, isManager, requireProfile } from "@/lib/session";
import { fmtDate } from "@/lib/dates";
import { Card, Empty } from "@/components/ui";
import { ImportWizard } from "./wizard";
import { BounceScanner, UndoButton } from "./tools";
import { MenuImport } from "./menu-import";
import { getFocusWeights } from "@/app/actions/menu-leads";

export const dynamic = "force-dynamic";

export default async function ImportPage() {
  const me = await requireProfile();
  const { t, lang } = await getT();
  const supabase = await createClient();
  const { data: batches } = await supabase
    .from("import_batches")
    .select("id, file_name, stats, status, created_at, profiles(full_name)")
    .order("created_at", { ascending: false })
    .limit(10);
  // Managers can import a rep's file for them, also before the rep has a login (sales seat).
  let owners: { value: string; label: string }[] = [];
  if (isManager(me)) {
    const [{ data: people }, { data: seats }] = await Promise.all([
      supabase.from("profiles").select("id, full_name").eq("active", true).in("role", ["rep", "manager", "admin"]).neq("id", me.id).order("full_name"),
      supabase.from("sales_seats").select("key, display_name").is("profile_id", null).order("display_name"),
    ]);
    owners = [
      ...(people ?? []).map((p) => ({ value: `u:${p.id}`, label: p.full_name })),
      ...(seats ?? []).map((s) => ({ value: `s:${s.key}`, label: `${s.display_name} (${lang === "it" ? "sin acceso" : "no login yet"})` })),
    ];
  }

  // Shows for "Where are these contacts from?": the last two years and the next one, newest first.
  const y = new Date().getFullYear();
  const { data: showRows } = await supabase.from("trade_shows").select("id, name, starts_on, ends_on, city, series").is("deleted_at", null).gte("starts_on", `${y - 2}-01-01`).lte("starts_on", `${y + 1}-12-31`).order("starts_on", { ascending: false }).limit(200);
  const shows = (showRows ?? []).map((r) => ({ id: r.id as string, name: r.name as string, year: Number(String(r.starts_on).slice(0, 4)), starts_on: String(r.starts_on), ends_on: r.ends_on as string | null, city: r.city as string | null, series: r.series as string | null }));

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t.importTitle}</h1>
        <p className="text-sm text-muted">{t.importIntro}</p>
      </div>
      {canWrite(me) ? <ImportWizard meId={me.id} canEditOthers={isManager(me)} owners={owners} shows={shows} /> : <Empty>{lang === "it" ? "Acceso de solo lectura." : "Read-only access."}</Empty>}

      {isManager(me) && (
        <details className="rounded-2xl border border-line bg-white p-4">
          <summary className="cursor-pointer text-sm font-semibold">{lang === "it" ? "Negocios desde la búsqueda (archivo del proveedor)" : "Restaurants from the menu search tool (supplier's export)"}</summary>
          <div className="mt-4"><MenuImport initialWeights={await getFocusWeights()} /></div>
        </details>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card title={t.recentImports}>
          {(batches?.length ?? 0) === 0 ? <p className="text-sm text-muted">—</p> : (
            <ul className="divide-y divide-line text-sm">
              {batches!.map((b) => {
                const s = b.stats as Record<string, number>;
                const fresh = Date.now() - Date.parse(b.created_at) < 7 * 86400000;
                return (
                  <li key={b.id} className="flex items-center gap-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{b.file_name}</p>
                      <p className="text-xs text-muted">
                        {fmtDate(b.created_at, lang)} · {(b.profiles as unknown as { full_name: string } | null)?.full_name} · +{s.created ?? 0} / ↻{s.updated ?? 0}
                        {b.status === "undone" && ` · ${t.undone}`}
                      </p>
                    </div>
                    {b.status !== "undone" && fresh && <UndoButton id={b.id} />}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
        <Card title={t.bounces}>
          <BounceScanner />
        </Card>
      </div>
    </div>
  );
}
