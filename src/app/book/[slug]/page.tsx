import type { Metadata } from "next";
import { headers } from "next/headers";
import { BOOK_TEXT, bookingLang, freeSlots } from "@/lib/booking";
import { anonDb, busyTimes, loadBookingPage } from "@/lib/booking.server";
import { BookingForm } from "./booking-form";

// Public: a client books a time with one rep. No sign-in (middleware lets /book through untouched).
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const info = await loadBookingPage(anonDb(), (await params).slug.toLowerCase());
  return { title: info ? `${info.name} · Tudela Draws` : "Tudela Draws", robots: { index: false, follow: false } };
}

export default async function BookPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ lang?: string }> }) {
  const [{ slug }, sp, h] = await Promise.all([params, searchParams, headers()]);
  const lang = bookingLang(sp.lang, h.get("accept-language"));
  const T = BOOK_TEXT[lang];
  const db = anonDb();
  const info = await loadBookingPage(db, slug.toLowerCase());
  const other = lang === "it" ? "en" : "it";
  const langLink = <a href={`?lang=${other}`} className="text-xs font-medium text-stone-500 underline-offset-2 hover:underline">{other === "it" ? "Español" : "English"}</a>;

  if (!info) {
    return (
      <main className="mx-auto max-w-md px-4 py-16 text-center">
        <p className="text-sm text-stone-600">{T.notFound}</p>
        <div className="mt-4">{langLink}</div>
      </main>
    );
  }
  const { busy } = await busyTimes(db, info);
  const slots = info.ready ? freeSlots(info, busy, Date.now()) : [];

  return (
    <main className="mx-auto max-w-3xl px-4 py-8 sm:py-12">
      <div className="mb-6 flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-brand-600">{T.sub}</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">{T.title(info.name)}</h1>
          <p className="mt-1 text-sm text-stone-600">{T.length(info.meeting_min)}{info.video ? ` · ${T.video}` : ""}</p>
          {info.intro && <p className="mt-2 max-w-prose whitespace-pre-line text-sm text-stone-700">{info.intro}</p>}
        </div>
        {langLink}
      </div>
      <BookingForm slug={info.slug} lang={lang} slots={slots} minutes={info.meeting_min} />
      <p className="mt-8 text-center text-xs text-stone-400">{T.privacy}</p>
    </main>
  );
}
