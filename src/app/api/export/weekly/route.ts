import ExcelJS from "exceljs";
import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getLang, isManager, requireProfile } from "@/lib/session";
import { localDate, weekStart } from "@/lib/dates";
import { ACTIVITY_OUTCOMES, ACTIVITY_TYPES, label } from "@/lib/picklists";
import { loadWeeklyLog } from "@/lib/weekly-log";

// The weekly Sales Log as an Excel file, in the same two parts reps used to send:
// last week's activity and next week's plan.
export async function GET(req: NextRequest) {
  const me = await requireProfile();
  const lang = await getLang();
  const H = (en: string, it: string) => (lang === "it" ? it : en);
  const p = req.nextUrl.searchParams;
  const week = p.get("week") ?? "";
  const monday = weekStart(/^\d{4}-\d{2}-\d{2}$/.test(week) ? week : localDate());
  const repId = isManager(me) ? p.get("rep") || null : me.id;
  const supabase = await createClient();
  const [{ activities, plans }, { data: people }] = await Promise.all([
    loadWeeklyLog(supabase, monday, repId),
    supabase.from("profiles").select("id, full_name"),
  ]);
  const names = new Map((people ?? []).map((x) => [x.id, x.full_name]));

  const wb = new ExcelJS.Workbook();
  wb.creator = "Tudela Draws CRM";
  const done = wb.addWorksheet(H("This week", "Esta semana"));
  done.columns = [
    { header: H("Date", "Fecha"), key: "date", width: 12 },
    { header: H("AE", "Vend."), key: "rep", width: 18 },
    { header: H("Type", "Tipo"), key: "type", width: 14 },
    { header: H("Contact", "Contacto"), key: "contact", width: 22 },
    { header: H("Company", "Empresa"), key: "company", width: 26 },
    { header: H("State", "Departamento"), key: "state", width: 8 },
    { header: H("Outcome", "Resultado"), key: "outcome", width: 14 },
    { header: H("Notes", "Notas"), key: "body", width: 50 },
  ];
  for (const a of activities) {
    done.addRow({
      date: localDate(new Date(a.occurred_at)), rep: names.get(a.owner_id) ?? "", type: label(ACTIVITY_TYPES, a.type, lang),
      contact: a.contact ?? "", company: a.company ?? "", state: a.state ?? "", outcome: label(ACTIVITY_OUTCOMES, a.outcome, lang), body: a.body ?? "",
    });
  }
  const next = wb.addWorksheet(H("Next week", "Próxima semana"));
  next.columns = [
    { header: H("Date", "Fecha"), key: "date", width: 12 },
    { header: H("AE", "Vend."), key: "rep", width: 18 },
    { header: H("Plan", "Actividades"), key: "title", width: 40 },
    { header: H("Contact", "Contacto"), key: "contact", width: 22 },
    { header: H("Company", "Empresa"), key: "company", width: 26 },
  ];
  for (const x of plans) next.addRow({ date: x.date, rep: names.get(x.owner_id) ?? "", title: x.title, contact: x.contact ?? "", company: x.company ?? "" });
  for (const ws of [done, next]) {
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: "frozen", ySplit: 1 }];
  }
  const buf = await wb.xlsx.writeBuffer();
  const who = repId ? (names.get(repId) ?? "rep").split(" ")[0].toLowerCase() : "team";
  return new NextResponse(buf as ArrayBuffer, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="sales-log-${who}-${monday}.xlsx"`,
    },
  });
}
