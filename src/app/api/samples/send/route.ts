import { NextResponse, type NextRequest } from "next/server";
import { sampleSheetForDraft, sendSampleRequest } from "@/app/actions/samples";
import type { SampleDraft } from "@/lib/sample-request";

// Sample request to customer service as a plain request (15 Dec 2026). The browser builds the Excel
// form: building it here costs more than one Cloudflare free-plan request allows.
// step "sheet": checked request + rows for the Excel. step "send": email it (with the browser's file).
export async function POST(req: NextRequest) {
  const b = (await req.json().catch(() => null)) as { step?: string; draft?: SampleDraft; saveAddress?: boolean; file?: string } | null;
  if (!b?.draft || typeof b.draft !== "object") return NextResponse.json({ ok: false, error: "Nothing to send." }, { status: 400 });
  if (b.step === "sheet") return NextResponse.json(await sampleSheetForDraft(b.draft));
  if (b.step === "send") {
    const file = typeof b.file === "string" && b.file.length < 2_000_000 ? new Uint8Array(Buffer.from(b.file, "base64")) : undefined;
    const r = await sendSampleRequest(b.draft, { saveAddress: !!b.saveAddress }, file?.length ? file : undefined);
    // The browser already has the file: don't send it back.
    return NextResponse.json(r.ok && r.sent === "app" && file?.length ? { ...r, file: undefined } : r);
  }
  return NextResponse.json({ ok: false, error: "Unknown step." }, { status: 400 });
}
