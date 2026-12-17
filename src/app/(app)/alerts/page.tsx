import Link from "@/components/link";
import { ArrowRight } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { getT, isManager, requireProfile, getTz } from "@/lib/session";
import { ALERT_LABELS, ALERT_ORDER, URGENT, alertsFor, type AlertItem } from "@/lib/alerts";
import { Badge, Card, Empty } from "@/components/ui";
import { ClearFilters } from "@/components/clear-filters";
import { myNotifications } from "@/app/actions/notifications";
import { NotificationsList, PushToggle } from "@/components/notifications-list";

export const dynamic = "force-dynamic";

export default async function AlertsPage({ searchParams }: { searchParams: Promise<{ rep?: string }> }) {
  const me = await requireProfile();
  const { lang } = await getT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const sp = await searchParams;
  const supabase = await createClient();
  const manager = isManager(me);
  const rep = manager && sp.rep ? sp.rep : me.id;
  const [list, people, notes] = await Promise.all([
    alertsFor(supabase, rep, await getTz()),
    manager ? supabase.from("profiles").select("id, full_name").eq("active", true).order("full_name") : Promise.resolve({ data: [] as { id: string; full_name: string }[] }),
    myNotifications(20).catch(() => []),
  ]);
  const groups = ALERT_ORDER.map((k) => ({ kind: k, items: list.filter((a) => a.kind === k) })).filter((g) => g.items.length);
  const urgent = list.filter((a) => URGENT.includes(a.kind)).length;
  const late = (a: AlertItem) => (a.days != null && a.days > 0 ? (lang === "it" ? `${a.days} d` : `${a.days}d`) : null);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{L("Alerts", "Avisos")}</h1>
          <p className="text-sm text-muted">{urgent ? L(`${urgent} things need action. Oldest first in each group.`, `${urgent} cosas por hacer. Las más antiguas arriba.`) : L("Nothing urgent. Nice work.", "Nada urgente. Buen trabajo.")}</p>
        </div>
        {manager && (
          <div className="flex flex-wrap gap-1.5 text-sm">
            {(people.data ?? []).map((p) => (
              <Link key={p.id} href={`/alerts?rep=${p.id}`} className={`rounded-full border px-3 py-1 ${rep === p.id ? "border-brand-600 bg-brand-50 text-brand-700" : "border-line bg-white text-stone-600"}`}>{p.id === me.id ? L("Mine", "Míos") : p.full_name}</Link>
            ))}
            {rep !== me.id && <ClearFilters lang={lang} href="/alerts" />}
          </div>
        )}
      </div>
      <div id="notifications" className="scroll-mt-20">
        <Card title={L("Notifications", "Notificaciones")} action={<PushToggle lang={lang === "it" ? "it" : "en"} />}>
          <NotificationsList items={notes} lang={lang === "it" ? "it" : "en"} />
        </Card>
      </div>
      {groups.length === 0 ? <Empty>{L("All clear.", "Todo en orden.")}</Empty> : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {groups.map((g) => (
            <Card key={g.kind} title={<span className="flex items-center gap-2">{ALERT_LABELS[g.kind][lang]} <Badge tone={URGENT.includes(g.kind) ? "brand" : "neutral"}>{g.items.length}</Badge></span>}>
              <p className="-mt-1 mb-2 text-xs text-muted">{ALERT_LABELS[g.kind].hint[lang]}</p>
              <ul className="divide-y divide-line">
                {g.items.slice(0, 12).map((a, i) => (
                  <li key={i}>
                    <Link href={a.href} className="flex items-center gap-3 py-2 text-sm hover:text-brand-700">
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium">{a.title}</p>
                        <p className="truncate text-xs text-muted">{a.detail}</p>
                      </div>
                      {late(a) && <span className="tabular shrink-0 text-xs text-amber-700">{late(a)}</span>}
                      <ArrowRight size={14} className="shrink-0 text-stone-300" />
                    </Link>
                  </li>
                ))}
              </ul>
              {g.items.length > 12 && <p className="pt-2 text-xs text-muted">+{g.items.length - 12} {L("more", "otros")}</p>}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
