import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { PayInfo, ShopProduct } from "@/components/shop/checkout-flow";

const publicUrl = (path: string | null | undefined) =>
  !path ? null : path.startsWith("/") || path.startsWith("https://") ? path : `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/shop/${path}`;

/** Products, delivery % and payment details for the checkout screens. */
export async function loadShop(db: SupabaseClient): Promise<{ products: ShopProduct[]; pay: PayInfo }> {
  const { data } = await db.rpc("shop_catalog");
  const d = (data ?? {}) as { products?: ShopProduct[]; delivery_pcts?: string | null; pay_bank?: string | null; pay_yape_qr?: string | null; pay_plin_qr?: string | null; pay_yape_number?: string | null };
  return {
    products: (d.products ?? []).map((p) => ({ ...p, price: Number(p.price), stock: Number(p.stock) })),
    pay: { bank: d.pay_bank ?? null, yapeQr: publicUrl(d.pay_yape_qr), plinQr: publicUrl(d.pay_plin_qr), yapeNumber: d.pay_yape_number ?? null, deliveryPcts: d.delivery_pcts ?? null },
  };
}
