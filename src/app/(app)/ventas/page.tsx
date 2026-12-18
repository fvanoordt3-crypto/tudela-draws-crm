import Link from "@/components/link";
import { createClient } from "@/lib/supabase/server";
import { getT, requireProfile } from "@/lib/session";
import { localDate, fmtDate } from "@/lib/dates";
import { soles } from "@/lib/services";
import { STATUS_LABEL, type SaleStatus } from "@/lib/sales-import";
import { SalesUpload } from "./sales-upload";
import { ConnectFolder } from "./connect-folder";
import { DeliveryZones } from "./delivery-zones";
import { zonesWith } from "@/lib/delivery";

export const dynamic = "force-dynamic";

const CHANNEL: Record<string, string> = { web: "Web", instagram: "Instagram", whatsapp: "WhatsApp", facebook: "Facebook", popup: "Feria / pop-up", store: "Tienda", wholesale: "Por mayor", other: "Otro" };
const SOURCE: Record<string, string> = { manual: "a mano", file: "archivo", folder: "carpeta", webhook: "tienda web" };

/**
 * Ventas: every sale, from any source, matched to the buyer (and who sold it).
 * Sales arrive by hand (contact page), by uploading a file here, from a PC folder (scripts/folder-sync)
 * or from the web store (webhook). The work is in the database: _import_sales() in
 * supabase/migrations/20270204000000_tudela_sales_import.sql; column names in src/lib/sales-import.ts.
 */
export default async function VentasPage() {
  const me = await requireProfile();
  const { lang } = await getT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const today = localDate();
  const monthStart = `${today.slice(0, 7)}-01`;
  const yearStart = `${today.slice(0, 4)}-01-01`;
  const supabase = await createClient();
  const [{ data: year }, { data: recent }, { data: runs }, { data: open }] = await Promise.all([
    supabase.from("purchases").select("purchased_on, total, channel, origin, sold_by, contact_id").eq("status", "done").gte("purchased_on", yearStart).limit(20000),
    supabase.from("purchases").select("id, purchased_on, items, total, channel, origin, status, source, reference, contact_id, company_id, trade_show_id, contacts(full_name), companies(name), trade_shows(name), seller:profiles!purchases_sold_by_fkey(full_name)").order("purchased_on", { ascending: false }).order("created_at", { ascending: false }).limit(25),
    supabase.from("sales_import_runs").select("id, file_name, source, stats, created_at").order("created_at", { ascending: false }).limit(8),
    // Orders still open (to ship, waiting for the voucher...): nothing gets forgotten.
    supabase.from("purchases").select("id, purchased_on, items, total, status, delivery, contact_id, company_id, trade_show_id, contacts(full_name, mobile), companies(name), trade_shows(name)").neq("status", "done").neq("status", "cancelled").order("purchased_on").limit(100),
  ]);
  const { data: people } = await supabase.from("profiles").select("id, full_name");
  const [{ data: pcts }, { data: fees }] = await Promise.all([
    supabase.from("app_settings").select("value").eq("key", "delivery_pcts").maybeSingle(),
    supabase.from("purchases").select("delivery_fee").gte("purchased_on", monthStart).not("delivery_fee", "is", null).limit(5000),
  ]);
  const monthFees = (fees ?? []).reduce((t, f) => t + Number(f.delivery_fee ?? 0), 0);
  const nameOf = new Map((people ?? []).map((p) => [p.id, p.full_name as string]));
  const rows = year ?? [];
  const month = rows.filter((r) => r.purchased_on >= monthStart);
  const sum = (l: typeof rows) => l.reduce((s, r) => s + Number(r.total ?? 0), 0);
  const group = (l: typeof rows, key: (r: (typeof rows)[number]) => string) => {
    const m = new Map<string, { n: number; s: number }>();
    for (const r of l) { const k = key(r); const g = m.get(k) ?? { n: 0, s: 0 }; g.n++; g.s += Number(r.total ?? 0); m.set(k, g); }
    return [...m.entries()].sort((a, b) => b[1].s - a[1].s);
  };
  const byChannel = group(rows, (r) => r.channel);
  const bySeller = group(rows, (r) => (r.sold_by ? nameOf.get(r.sold_by) ?? "—" : L("Not set", "Sin asignar")));
  const byOrigin = group(rows, (r) => r.origin || L("Not set", "Sin dato"));
  const buyers = new Set(rows.map((r) => r.contact_id).filter(Boolean)).size;
  const tile = (label: string, value: string, hint?: string) => (
    <div className="rounded-2xl border border-line bg-white px-4 py-3">
      <p className="text-xs text-muted">{label}</p>
      <p className="tabular mt-0.5 text-xl font-semibold tracking-tight">{value}</p>
      {hint && <p className="text-[11px] text-muted">{hint}</p>}
    </div>
  );
  const bars = (title: string, list: [string, { n: number; s: number }][], labelOf: (k: string) => string) => {
    const max = Math.max(1, ...list.map(([, g]) => g.s));
    return (
      <section className="rounded-2xl border border-line bg-white p-4">
        <h2 className="mb-2 text-sm font-semibold">{title}</h2>
        {list.length ? (
          <ul className="space-y-1.5 text-sm">
            {list.map(([k, g]) => (
              <li key={k} className="grid grid-cols-[8rem_1fr_auto] items-center gap-2">
                <span className="truncate">{labelOf(k)}</span>
                <span className="h-2 rounded-full bg-brand-500/80" style={{ width: `${Math.max(4, (g.s / max) * 100)}%` }} />
                <span className="tabular text-xs text-muted">{soles(g.s)} · {g.n}</span>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-stone-400">{L("No sales yet.", "Todavía no hay ventas.")}</p>}
      </section>
    );
  };

  return (
    <div className="space-y-4">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl font-semibold tracking-tight">{L("Sales", "Ventas")}</h1>
          <Link href="/loyalty" className="rounded-lg border border-line bg-white px-3 py-2 text-sm font-medium hover:bg-stone-50">{L("Loyalty: who to message today →", "Fidelización: a quién escribir hoy →")}</Link>
        </div>
        <p className="text-sm text-muted">{L("Every sale from the web store, WhatsApp, Instagram and fairs, matched to the buyer.", "Todas las ventas de la tienda web, WhatsApp, Instagram y ferias, unidas a cada cliente.")}</p>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tile(L("This month", "Este mes"), soles(sum(month)), L(`${month.length} sales`, `${month.length} ventas`))}
        {tile(L(`Year ${today.slice(0, 4)}`, `Año ${today.slice(0, 4)}`), soles(sum(rows)), L(`${rows.length} sales`, `${rows.length} ventas`))}
        {tile(L("Buyers this year", "Clientes este año"), String(buyers))}
        {tile(L("Average ticket", "Ticket promedio"), rows.length ? soles(sum(rows) / rows.length) : "—")}
      </div>
      {(open ?? []).length > 0 && (
        <section className="rounded-2xl border border-amber-200 bg-amber-50/60 p-4">
          <h2 className="mb-2 text-sm font-semibold">{L(`Open orders (${open!.length})`, `Pedidos abiertos (${open!.length})`)}</h2>
          <ul className="divide-y divide-amber-200/70 text-sm">
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            {((open ?? []) as any[]).map((o) => (
              <li key={o.id} className="flex flex-wrap items-baseline gap-x-3 py-1.5">
                <span className="rounded-full bg-white px-2 py-0.5 text-xs font-medium text-amber-900">{STATUS_LABEL[o.status as SaleStatus] ?? o.status}</span>
                <BuyerLink p={o} className="font-medium hover:underline" />
                <span className="text-stone-700">{o.items}</span>
                {o.delivery && <span className="text-xs text-muted">{o.delivery}</span>}
                <span className="ml-auto text-xs text-muted">{fmtDate(o.purchased_on, lang)} · {soles(o.total)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {me.role !== "viewer" && <SalesUpload />}
      <div className="grid gap-4 lg:grid-cols-2">
        {bars(L("By channel, this year", "Por canal, este año"), byChannel, (k) => CHANNEL[k] ?? k)}
        {bySeller.length > 1 ? bars(L("By seller, this year", "Por vendedor, este año"), bySeller, (k) => k) : bars(L("By origin, this year", "Por origen, este año"), byOrigin, (k) => k)}
      </div>
      <section className="rounded-2xl border border-line bg-white p-4">
        <h2 className="mb-2 text-sm font-semibold">{L("Latest sales", "Últimas ventas")}</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-muted"><th className="py-1 pr-3 font-normal">{L("Date", "Fecha")}</th><th className="py-1 pr-3 font-normal">{L("Customer", "Cliente")}</th><th className="py-1 pr-3 font-normal">{L("Products", "Productos")}</th><th className="py-1 pr-3 font-normal">{L("Origin", "Origen")}</th><th className="py-1 pr-3 font-normal">{L("Seller", "Vendedor")}</th><th className="py-1 text-right font-normal">Total</th></tr></thead>
            <tbody>
              {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
              {((recent ?? []) as any[]).map((p) => (
                <tr key={p.id} className="border-t border-line align-top">
                  <td className="whitespace-nowrap py-1.5 pr-3">{fmtDate(p.purchased_on, lang)}</td>
                  <td className="py-1.5 pr-3"><BuyerLink p={p} className="hover:underline" /></td>
                  <td className="py-1.5 pr-3 text-stone-700">{p.items}{p.reference ? <span className="text-xs text-muted"> · #{p.reference}</span> : null}</td>
                  <td className="whitespace-nowrap py-1.5 pr-3">{p.origin || CHANNEL[p.channel] || p.channel}<span className="block text-[11px] text-muted">{p.status && p.status !== "done" ? STATUS_LABEL[p.status as SaleStatus] : `${L("via", "por")} ${SOURCE[p.source] ?? p.source}`}</span></td>
                  <td className="py-1.5 pr-3">{p.seller?.full_name ?? "—"}</td>
                  <td className="tabular whitespace-nowrap py-1.5 text-right">{soles(p.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {(runs ?? []).length > 0 && (
        <section className="rounded-2xl border border-line bg-white p-4">
          <h2 className="mb-2 text-sm font-semibold">{L("Latest files", "Últimos archivos")}</h2>
          <ul className="divide-y divide-line text-sm">
            {(runs ?? []).map((r) => {
              const s = (r.stats ?? {}) as Record<string, number>;
              return (
                <li key={r.id} className="flex flex-wrap gap-x-3 py-1.5">
                  <span className="font-medium">{r.file_name}</span>
                  <span className="text-xs text-muted">{fmtDate(r.created_at, lang)} · {SOURCE[r.source] ?? r.source}</span>
                  <span className="ml-auto text-xs text-muted">{L(`${s.saved ?? 0} new sales · ${s.duplicates ?? 0} already loaded · ${s.new_contacts ?? 0} new customers`, `${s.saved ?? 0} ventas nuevas · ${s.updated ? `${s.updated} actualizadas · ` : ""}${s.duplicates ?? 0} sin cambios · ${s.new_contacts ?? 0} clientes nuevos`)}</span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <section className="rounded-2xl border border-line bg-white p-4">
        <h2 className="mb-2 text-sm font-semibold">Delivery por zona</h2>
        <DeliveryZones zones={zonesWith(pcts?.value as string | undefined)} admin={me.role === "admin"} monthFees={monthFees} monthCount={(fees ?? []).length} />
      </section>
      {me.role === "admin" && <ConnectFolder />}
    </div>
  );
}

type One<T> = T | T[] | null | undefined;
const one = <T,>(v: One<T>) => (Array.isArray(v) ? v[0] : v) ?? null;

// A sale belongs to a person, a company or a feria: link to whichever it is.
function BuyerLink({ p, className }: {
  p: { contact_id: string | null; company_id: string | null; trade_show_id: string | null;
    contacts?: One<{ full_name: string | null }>; companies?: One<{ name: string }>; trade_shows?: One<{ name: string }> };
  className?: string;
}) {
  if (p.contact_id) return <Link href={`/contacts/${p.contact_id}`} className={className}>{one(p.contacts)?.full_name ?? "—"}</Link>;
  if (p.company_id) return <Link href={`/companies/${p.company_id}`} className={className}>{one(p.companies)?.name ?? "—"} <span className="text-xs text-muted-foreground">(empresa)</span></Link>;
  if (p.trade_show_id) return <Link href={`/shows/${p.trade_show_id}`} className={className}>{one(p.trade_shows)?.name ?? "—"} <span className="text-xs text-muted-foreground">(feria)</span></Link>;
  return <span>—</span>;
}
