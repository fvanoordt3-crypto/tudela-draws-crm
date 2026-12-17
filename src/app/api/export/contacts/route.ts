import ExcelJS from "exceljs";
import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getLang, requireProfile, loadTeamTerritory } from "@/lib/session";
import { applyContactFilters, LIST_COLUMNS, type ContactFilters } from "@/lib/contact-filters";
import { CHANNELS, CONTACT_STATUSES, RELATIONSHIPS, label } from "@/lib/picklists";
import { ownerLabel, seatNames, type Seat } from "@/lib/seats";
import { assignedTo } from "@/lib/assignment";

// Excel export with a CRM ID column. Reps can edit the file and upload it again:
// rows then match exactly by ID and only the changed cells show up for review.
export async function GET(req: NextRequest) {
  const me = await requireProfile();
  const supabase = await createClient();
  const f = Object.fromEntries(req.nextUrl.searchParams) as ContactFilters;
  const { query } = await applyContactFilters(supabase, supabase.from("contacts").select(LIST_COLUMNS), f, me.id);
  const { data, error } = await query.limit(20000);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const { data: seats } = await supabase.from("sales_seats").select("key, display_name");
  const names = seatNames(seats as Seat[] | null);
  const terr = await loadTeamTerritory();

  const lang = await getLang();
  const H = (en: string, it: string) => (lang === "it" ? it : en);
  const wb = new ExcelJS.Workbook();
  wb.creator = "Tudela Draws CRM";
  const ws = wb.addWorksheet(H("Contacts", "Contactos"));
  ws.columns = [
    { header: "CRM ID", key: "id", width: 38 },
    { header: H("First name", "Nombre"), key: "first_name", width: 16 },
    { header: H("Last name", "Apellido"), key: "last_name", width: 18 },
    { header: H("Company", "Empresa"), key: "company_name", width: 28 },
    { header: H("Job title", "Cargo"), key: "job_title", width: 18 },
    { header: H("Email", "Correo"), key: "email", width: 30 },
    { header: H("Phone", "Teléfono"), key: "phone", width: 16 },
    { header: H("Mobile", "Celular"), key: "mobile", width: 16 },
    { header: H("Category", "Canal"), key: "channel", width: 16 },
    { header: H("Status", "Estado"), key: "status", width: 14 },
    { header: H("Relationship", "Relación"), key: "relationship", width: 12 },
    { header: H("City", "Ciudad"), key: "city", width: 16 },
    { header: H("State", "Departamento"), key: "province", width: 10 },
    { header: H("Next step", "Próximo paso"), key: "next_step", width: 30 },
    { header: H("Next step date", "Fecha del próximo paso"), key: "next_step_at", width: 14 },
    { header: H("Last contact", "Último contacto"), key: "last_contacted_at", width: 14 },
    { header: H("LinkedIn", "Perfil de LinkedIn"), key: "linkedin_url", width: 30 },
    { header: H("Tags", "Etiquetas"), key: "tags", width: 20 },
    { header: H("Email status", "Estado del correo"), key: "email_status", width: 12 },
    { header: H("Added by", "Agregado por"), key: "owner", width: 18 },
    { header: H("Assigned to", "Asignado a"), key: "assigned", width: 18 },
  ];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const c of (data ?? []) as any[]) {
    ws.addRow({
      ...c,
      channel: label(CHANNELS, c.channel, lang),
      status: label(CONTACT_STATUSES, c.status, lang),
      relationship: label(RELATIONSHIPS, c.relationship, lang),
      last_contacted_at: c.last_contacted_at ? c.last_contacted_at.slice(0, 10) : "",
      tags: (c.tags ?? []).join(", "),
      owner: ownerLabel(c, names),
      assigned: (() => { const a = assignedTo({ ...c, companyProvince: c.companies?.province }, terr); return a ? terr.names.get(a) ?? "" : H("Unassigned", "Sin asignar"); })(),
      companies: undefined,
      custom: undefined,
    });
  }
  ws.getRow(1).font = { bold: true };
  ws.views = [{ state: "frozen", ySplit: 1 }];
  ws.getColumn("id").font = { color: { argb: "FF999999" } };
  ws.autoFilter = { from: "A1", to: "U1" };

  const buf = await wb.xlsx.writeBuffer();
  const day = new Date().toISOString().slice(0, 10);
  return new NextResponse(buf as ArrayBuffer, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="tudela-contacts-${day}.xlsx"`,
    },
  });
}
