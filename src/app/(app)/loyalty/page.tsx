import Link from "@/components/link";
import { createClient } from "@/lib/supabase/server";
import { getT, requireProfile } from "@/lib/session";
import { localDate } from "@/lib/dates";
import { LOYALTY, WHATSAPP_TEMPLATES, fillTemplate, soles } from "@/lib/services";
import { WhatsAppNudge } from "./whatsapp-nudge";

export const dynamic = "force-dynamic";

type Buyer = { id: string; name: string; first: string; phone: string | null; city: string | null; birthday: string | null; count: number; spent: number; last: string | null; daysSince: number | null; nudged: boolean };

const dayDiff = (a: string, b: string) => Math.round((new Date(`${a}T12:00:00Z`).getTime() - new Date(`${b}T12:00:00Z`).getTime()) / 86400000);

/**
 * Loyalty: who to WhatsApp today. Birthdays coming up, past buyers who haven't bought in a while,
 * and the best customers. Rules and message texts live in src/lib/services.ts (LOYALTY, WHATSAPP_TEMPLATES).
 */
export default async function LoyaltyPage() {
  const me = await requireProfile();
  const { lang } = await getT();
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const today = localDate();
  const since = new Date(Date.now() - 30 * 86400000).toISOString();
  const supabase = await createClient();
  const [{ data: people }, { data: buys }, { data: sent }] = await Promise.all([
    supabase.from("contacts").select("id, full_name, first_name, mobile, phone, city, birthday").is("deleted_at", null).eq("audience", "consumer").eq("do_not_contact", false).limit(5000),
    supabase.from("purchases").select("contact_id, purchased_on, total").not("contact_id", "is", null).limit(20000),
    supabase.from("activities").select("contact_id").eq("type", "message").in("subject", ["WhatsApp de reactivación", "WhatsApp de cumpleaños", "WhatsApp a cliente VIP"]).gte("occurred_at", since).limit(5000),
  ]);
  const nudged = new Set((sent ?? []).map((a) => a.contact_id));
  const agg = new Map<string, { count: number; spent: number; last: string }>();
  for (const b of buys ?? []) {
    const a = agg.get(b.contact_id) ?? { count: 0, spent: 0, last: "" };
    a.count += 1; a.spent += Number(b.total ?? 0); if (b.purchased_on > a.last) a.last = b.purchased_on;
    agg.set(b.contact_id, a);
  }
  const buyers: Buyer[] = (people ?? []).map((p) => {
    const a = agg.get(p.id);
    return { id: p.id, name: p.full_name ?? "", first: p.first_name ?? "", phone: p.mobile || p.phone, city: p.city, birthday: p.birthday,
      count: a?.count ?? 0, spent: a?.spent ?? 0, last: a?.last || null, daysSince: a?.last ? dayDiff(today, a.last) : null, nudged: nudged.has(p.id) };
  });
  const withBuys = buyers.filter((b) => b.count > 0);

  // Birthdays in the next N days (this year's or next year's date).
  const nextBirthday = (bd: string) => {
    const y = Number(today.slice(0, 4));
    let d = `${y}${bd.slice(4)}`;
    if (d < today) d = `${y + 1}${bd.slice(4)}`;
    return d;
  };
  const birthdays = buyers.filter((b) => b.birthday).map((b) => ({ ...b, next: nextBirthday(b.birthday!) }))
    .filter((b) => dayDiff(b.next, today) <= LOYALTY.birthdayWindowDays).sort((a, b) => a.next.localeCompare(b.next));
  const reactivate = withBuys.filter((b) => (b.daysSince ?? 0) >= LOYALTY.reactivateAfterDays).sort((a, b) => b.spent - a.spent);
  const vips = withBuys.filter((b) => b.spent >= LOYALTY.vipFrom).sort((a, b) => b.spent - a.spent);
  const repeat = withBuys.filter((b) => b.count >= 2).length;
  const orders = withBuys.reduce((s, b) => s + b.count, 0);
  const revenue = withBuys.reduce((s, b) => s + b.spent, 0);
  const canEdit = me.role !== "viewer";

  const tile = (label: string, value: string, hint?: string) => (
    <div className="rounded-2xl border border-line bg-white px-4 py-3">
      <p className="text-xs text-muted">{label}</p>
      <p className="tabular mt-0.5 text-xl font-semibold tracking-tight">{value}</p>
      {hint && <p className="text-[11px] text-muted">{hint}</p>}
    </div>
  );
  const fmt = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString(lang === "it" ? "es-PE" : "en-US", { day: "numeric", month: "short", timeZone: "UTC" });
  const section = (title: string, hint: string, list: (Buyer & { next?: string })[], kind: "birthday" | "reactivate" | "vip", extra: (b: Buyer & { next?: string }) => string) => (
    <section className="rounded-2xl border border-line bg-white p-4">
      <h2 className="text-sm font-semibold">{title} <span className="font-normal text-muted">({list.length})</span></h2>
      <p className="mb-2 text-xs text-muted">{hint}</p>
      {list.length ? (
        <ul className="divide-y divide-line">
          {list.slice(0, 40).map((b) => (
            <li key={b.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
              <Link href={`/contacts/${b.id}`} className="font-medium hover:underline">{b.name}</Link>
              <span className="text-xs text-muted">{extra(b)}</span>
              <span className="ml-auto" />
              {canEdit && <WhatsAppNudge contactId={b.id} phone={b.phone} kind={kind} text={fillTemplate(WHATSAPP_TEMPLATES[kind], b.first)} done={b.nudged} lang={lang} />}
            </li>
          ))}
        </ul>
      ) : <p className="py-3 text-sm text-stone-400">{L("Nobody right now.", "Nadie por ahora.")}</p>}
    </section>
  );

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{L("Loyalty", "Fidelización")}</h1>
        <p className="text-sm text-muted">{L("Who to WhatsApp today so past buyers come back.", "A quién escribirle hoy por WhatsApp para que los compradores vuelvan a comprar.")}</p>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tile(L("Buyers", "Compradores"), String(withBuys.length), L(`${orders} purchases`, `${orders} compras`))}
        {tile(L("Bought again", "Volvieron a comprar"), withBuys.length ? `${Math.round((repeat / withBuys.length) * 100)}%` : "—", L(`${repeat} with 2+ purchases`, `${repeat} con 2 compras o más`))}
        {tile(L("Average ticket", "Ticket promedio"), orders ? soles(revenue / orders) : "—")}
        {tile(L("To reactivate", "Por reactivar"), String(reactivate.length), L(`no purchase in ${LOYALTY.reactivateAfterDays}+ days`, `sin comprar hace ${LOYALTY.reactivateAfterDays} días o más`))}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {section(L("Birthdays coming up", "Cumpleaños próximos"), L(`Next ${LOYALTY.birthdayWindowDays} days. Send a greeting with a gift code.`, `Próximos ${LOYALTY.birthdayWindowDays} días. Mándale un saludo con un código de regalo.`), birthdays, "birthday",
          (b) => `${b.next ? fmt(b.next) : ""}${b.next === today ? L(" · today!", " · ¡hoy!") : ""}${b.count ? ` · ${soles(b.spent)}` : ""}`)}
        {section(L("Past buyers to reactivate", "Compradores para reactivar"), L("Best spenders first. Once sent, they leave the list for 30 days.", "Primero los que más gastaron. Al enviar, salen de la lista por 30 días."), reactivate, "reactivate",
          (b) => L(`${b.count} purchase(s) · ${soles(b.spent)} · last ${b.daysSince} days ago`, `${b.count} compra(s) · ${soles(b.spent)} · última hace ${b.daysSince} días`))}
      </div>
      {section(L("Best customers (VIP)", "Mejores clientes (VIP)"), L(`Spent ${soles(LOYALTY.vipFrom)} or more. Show them new art first.`, `Gastaron ${soles(LOYALTY.vipFrom)} o más. Muéstrales primero el arte nuevo.`), vips, "vip",
        (b) => L(`${b.count} purchase(s) · ${soles(b.spent)}`, `${b.count} compra(s) · ${soles(b.spent)}`) + (b.city ? ` · ${b.city}` : ""))}
      <p className="text-xs text-muted">{L("Messages and rules can be edited in src/lib/services.ts.", "Los textos de los mensajes y las reglas se cambian en src/lib/services.ts.")}</p>
    </div>
  );
}
