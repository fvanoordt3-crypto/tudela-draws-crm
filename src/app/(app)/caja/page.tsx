import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/session";
import { loadShop } from "@/lib/shop.server";
import { CheckoutFlow } from "@/components/shop/checkout-flow";

// The iPad checkout for the store and ferias: tap products, the customer types their details, pay, confirm.
export const dynamic = "force-dynamic";

export default async function CajaPage() {
  await requireProfile();
  const { products, pay } = await loadShop(await createClient());
  return (
    <div>
      <div className="mx-auto max-w-5xl px-4 pt-4">
        <div className="flex items-center justify-between"><h1 className="text-2xl font-semibold">Caja</h1><a href="/pedidos" className="rounded-lg bg-white px-3 py-1.5 text-sm ring-1 ring-stone-200">Pedidos y boletas</a></div>
        <p className="text-sm text-stone-500">Toca los productos, pasa el iPad al cliente para sus datos, cobra y confirma. La venta, el stock y la boleta se hacen solos.</p>
      </div>
      <CheckoutFlow mode="store" products={products} pay={pay} />
    </div>
  );
}
