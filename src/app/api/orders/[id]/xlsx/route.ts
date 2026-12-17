import { NextResponse, type NextRequest } from "next/server";
import { orderSheetFor } from "@/app/actions/orders";
import { XLSX_MIME } from "@/lib/order-sheet";

// The Excel sales order of a sent order (what customer service receives). Who can read the order
// is decided by the database's row-level security, as everywhere else.
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "not found" }, { status: 404 });
  const r = await orderSheetFor(id);
  if (!r) return NextResponse.json({ error: "not found" }, { status: 404 });
  return new NextResponse(r.bytes as unknown as BodyInit, {
    headers: {
      "Content-Type": XLSX_MIME,
      "Content-Disposition": `attachment; filename="${r.name.replace(/[^\w .()-]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(r.name)}`,
      "Cache-Control": "private, no-store",
    },
  });
}
