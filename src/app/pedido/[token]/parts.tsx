"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

/** The customer uploads the Yape/Plin/transfer screenshot into their order's folder. */
export function VoucherUpload({ token }: { token: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const upload = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) return setError("La imagen pesa más de 5 MB.");
    setBusy(true); setError(null);
    const db = createClient();
    const ext = (file.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) || "jpg";
    const path = `${token}/${Date.now()}.${ext}`;
    const { error: e1 } = await db.storage.from("vouchers").upload(path, file, { contentType: file.type || undefined });
    if (e1) { setBusy(false); return setError("No se pudo subir. Intenta otra vez o envíalo por WhatsApp."); }
    const { data, error: e2 } = await db.rpc("shop_voucher_sent", { p_token: token, p_path: path });
    setBusy(false);
    if (e2 || (data as { error?: string } | null)?.error) return setError((data as { error?: string } | null)?.error ?? "No se pudo guardar.");
    router.refresh();
  };
  return (
    <label className="block cursor-pointer rounded-2xl bg-brand-600 px-6 py-4 text-center text-lg font-semibold text-white">
      {busy ? "Subiendo…" : "Subir captura del pago"}
      <input type="file" accept="image/*,application/pdf" className="hidden" disabled={busy} onChange={(e) => upload(e.target.files?.[0])} />
      {error && <span className="mt-2 block text-sm font-normal text-red-100">{error}</span>}
    </label>
  );
}

export function PrintButton() {
  return <button onClick={() => window.print()} className="rounded-xl bg-stone-900 px-5 py-3 text-white">Descargar / imprimir</button>;
}
