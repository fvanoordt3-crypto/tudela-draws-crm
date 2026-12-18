import type { Metadata } from "next";
import { anonDb } from "@/lib/booking.server";
import { loadShop } from "@/lib/shop.server";
import { CheckoutFlow } from "@/components/shop/checkout-flow";

// Public checkout link (Instagram bio, WhatsApp): no sign-in. The middleware lets /tienda through.
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Tienda · Tudela Draws", robots: { index: false, follow: false } };

export default async function TiendaPage() {
  const { products, pay } = await loadShop(anonDb());
  return (
    <main className="min-h-screen bg-canvas">
      <header className="mx-auto flex max-w-5xl items-center gap-3 px-4 pt-6">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/logo-black.png" alt="Tudela Draws" className="h-10 w-auto" />
        <p className="text-sm text-stone-600">Arte para llevar puesto. Elige, paga con Yape, Plin o transferencia, y te llega tu boleta al correo.</p>
      </header>
      <CheckoutFlow mode="web" products={products} pay={pay} />
    </main>
  );
}
