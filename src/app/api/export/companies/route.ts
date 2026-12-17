import ExcelJS from "exceljs";
import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getLang, requireProfile, loadTeamTerritory } from "@/lib/session";
import { loadCompanyList, type CompanyListParams } from "@/lib/company-list";
import { CHANNELS, label } from "@/lib/picklists";
import { formatPhone } from "@/lib/normalize";
import { pitchFor } from "@/lib/menu-leads";
import { assignedTo } from "@/lib/assignment";

// The Accounts list as on screen (same filters), e.g. a distributor's or broker's target list for a ride-along.
export async function GET(req: NextRequest) {
  const me = await requireProfile();
  const supabase = await createClient();
  const sp = Object.fromEntries(req.nextUrl.searchParams) as CompanyListParams;
  let rows;
  try { ({ rows } = await loadCompanyList(supabase, me, sp, 5000)); } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "error" }, { status: 500 });
  }
  const terr = await loadTeamTerritory();
  const lang = await getLang();
  const H = (en: string, it: string) => (lang === "it" ? it : en);
  const wb = new ExcelJS.Workbook();
  wb.creator = "Tudela Draws CRM";
  const ws = wb.addWorksheet(H("Accounts", "Cuenta"));
  ws.columns = [
    { header: H("Focus", "Foco"), key: "tier", width: 7 },
    { header: H("Account", "Cuenta"), key: "name", width: 32 },
    { header: H("Address", "Dirección"), key: "address", width: 28 },
    { header: H("City", "Ciudad"), key: "city", width: 16 },
    { header: H("State", "Estado"), key: "province", width: 7 },
    { header: H("Phone", "Teléfono"), key: "phone", width: 16 },
    { header: H("Email", "Correo"), key: "email", width: 28 },
    { header: H("Website", "Web"), key: "website", width: 26 },
    { header: "Instagram", key: "instagram", width: 18 },
    { header: H("Category", "Canal"), key: "channel", width: 18 },
    { header: H("On their menu", "En el menú"), key: "menu", width: 34 },
    { header: H("Pitch", "Por proponer"), key: "pitch", width: 16 },
    { header: H("Locations", "Locales"), key: "locations", width: 9 },
    { header: H("Typical dish $", "Ticket promedio S/"), key: "dish_price", width: 12 },
    { header: H("Last contact", "Último contacto"), key: "last", width: 13 },
    { header: H("Added by", "Agregado por"), key: "owner", width: 18 },
    { header: H("Assigned to", "Asignado a"), key: "assigned", width: 18 },
  ];
  for (const c of rows) {
    const cu = (c.custom ?? {}) as Record<string, unknown>;
    const menu = Array.isArray(cu.menu) ? (cu.menu as string[]) : [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const person = (c.contacts ?? []).find((p: any) => !p.deleted_at && (p.email || p.phone));
    ws.addRow({
      tier: c.tier ? String(c.tier).toUpperCase() : "",
      name: c.name, address: c.address ?? "", city: c.city ?? "", province: c.province ?? "",
      phone: formatPhone((cu.phone as string) ?? person?.phone ?? ""),
      email: person?.email ?? "",
      website: c.website ?? "",
      instagram: cu.instagram ? `@${cu.instagram}` : "",
      channel: c.channel ? label(CHANNELS, c.channel, lang) : "",
      menu: menu.join(", "),
      pitch: pitchFor(menu).slice(0, 2).map((p) => p.product).join(", "),
      locations: typeof cu.locations === "number" ? cu.locations : "",
      dish_price: typeof cu.dish_price === "number" ? cu.dish_price : "",
      last: c.last ? String(c.last).slice(0, 10) : "",
      owner: c.profiles?.full_name ?? "",
      assigned: (() => { const a = assignedTo(c, terr); return a ? terr.names.get(a) ?? "" : H("Unassigned", "Sin asignar"); })(),
    });
  }
  ws.getRow(1).font = { bold: true };
  ws.views = [{ state: "frozen", ySplit: 1 }];
  ws.autoFilter = { from: "A1", to: "Q1" };
  const buf = await wb.xlsx.writeBuffer();
  const day = new Date().toISOString().slice(0, 10);
  return new NextResponse(buf as ArrayBuffer, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="tudela-accounts-${day}.xlsx"`,
    },
  });
}
