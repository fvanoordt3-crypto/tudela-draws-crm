"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import clsx from "clsx";
import { BOOK_TEXT, type BLang } from "@/lib/booking";
import { bookSlot, type BookResult } from "@/app/actions/booking";

/** Days with free times down the side (or on top on a phone), the day's times, then the client's details. */
export function BookingForm({ slug, lang, slots, minutes }: { slug: string; lang: BLang; slots: number[]; minutes: number }) {
  const T = BOOK_TEXT[lang];
  const loc = lang === "it" ? "es-PE" : "en-US";
  // The visitor's own time zone: worked out in the browser, so the first paint waits for it.
  const [tz, setTz] = useState<string | null>(null);
  useEffect(() => { setTz(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"); }, []);
  const [day, setDay] = useState<string | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const [shownAt, setShownAt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Extract<BookResult, { ok: true }> | null>(null);
  const [pending, start] = useTransition();
  const [taken, setTaken] = useState<Set<number>>(new Set());

  const byDay = useMemo(() => {
    const m = new Map<string, number[]>();
    if (!tz) return m;
    const key = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" });
    for (const s of slots) {
      if (taken.has(s)) continue;
      const k = key.format(new Date(s));
      m.set(k, [...(m.get(k) ?? []), s]);
    }
    return m;
  }, [slots, tz, taken]);
  const days = [...byDay.keys()];
  const current = day && byDay.has(day) ? day : days[0] ?? null;

  if (!tz) return <div className="h-64 animate-pulse rounded-2xl border border-line bg-white" />;
  const fmtDay = (d: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(loc, { timeZone: "UTC", ...o }).format(new Date(`${d}T12:00:00Z`));
  const fmtTime = (ms: number) => new Intl.DateTimeFormat(loc, { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(new Date(ms));
  const fmtFull = (ms: number) => new Intl.DateTimeFormat(loc, { timeZone: tz, weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" }).format(new Date(ms));

  if (done) {
    return (
      <section className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5">
        <h2 className="text-lg font-semibold text-emerald-900">✓ {T.doneTitle}</h2>
        <p className="mt-1 text-sm text-emerald-900">{fmtFull(Date.parse(done.startIso))} · {T.length(done.minutes)}</p>
        <p className="mt-3 text-sm text-stone-700">{done.invited ? T.doneInvite(done.email) : T.doneNoInvite}</p>
        {done.google && (
          <div className="mt-3 flex flex-wrap gap-2 text-sm">
            <a href={done.google} target="_blank" rel="noopener noreferrer" className="rounded-lg border border-line bg-white px-3 py-1.5 font-medium hover:bg-stone-50">{T.google}</a>
            <a href={done.outlook} target="_blank" rel="noopener noreferrer" className="rounded-lg border border-line bg-white px-3 py-1.5 font-medium hover:bg-stone-50">{T.outlook}</a>
            <a href={done.ics} download="meeting.ics" className="rounded-lg border border-line bg-white px-3 py-1.5 font-medium hover:bg-stone-50">{T.ics}</a>
          </div>
        )}
      </section>
    );
  }

  if (!days.length) return <p className="rounded-2xl border border-line bg-white p-5 text-sm text-stone-600">{T.none}</p>;

  const submit = (f: FormData) => {
    if (picked == null) return;
    setError(null);
    start(async () => {
      const r = await bookSlot({
        slug, start: new Date(picked).toISOString(), lang, shownAt,
        name: String(f.get("name") ?? ""), email: String(f.get("email") ?? ""), company: String(f.get("company") ?? ""),
        phone: String(f.get("phone") ?? ""), note: String(f.get("note") ?? ""), website: String(f.get("website") ?? ""),
      }).catch(() => ({ ok: false as const, error: "failed" }));
      if (r.ok) { setDone(r); return; }
      setError(T.errors[r.error] ?? T.errors.failed);
      if (r.error === "taken" || r.error === "time") { setTaken((t) => new Set(t).add(picked)); setPicked(null); }
    });
  };

  if (picked != null) {
    const box = "mt-1 w-full rounded-lg border border-line bg-white px-3 py-2 text-base sm:text-sm focus:border-brand-500 focus:outline-none";
    return (
      <form action={submit} className="rounded-2xl border border-line bg-white p-5">
        <p className="text-sm font-semibold">{fmtFull(picked)} · {T.length(minutes)}</p>
        <button type="button" onClick={() => setPicked(null)} className="mt-1 text-xs font-medium text-brand-600 hover:underline">← {T.back}</button>
        <h2 className="mt-4 text-sm font-semibold">{T.yourDetails}</h2>
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          <label className="text-xs text-stone-600">{T.name}<input name="name" required maxLength={120} autoComplete="name" className={box} /></label>
          <label className="text-xs text-stone-600">{T.email}<input name="email" type="email" required maxLength={200} autoComplete="email" className={box} /></label>
          <label className="text-xs text-stone-600">{T.company} <span className="text-stone-400">({T.optional})</span><input name="company" maxLength={160} autoComplete="organization" className={box} /></label>
          <label className="text-xs text-stone-600">{T.phone} <span className="text-stone-400">({T.optional})</span><input name="phone" type="tel" maxLength={40} autoComplete="tel" className={box} /></label>
          <label className="text-xs text-stone-600 sm:col-span-2">{T.note} <span className="text-stone-400">({T.optional})</span><textarea name="note" rows={3} maxLength={1500} className={box} /></label>
          {/* Never shown to people: bots that fill every box are quietly ignored. */}
          <label aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">Website<input name="website" tabIndex={-1} autoComplete="off" /></label>
        </div>
        {error && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
        <button type="submit" disabled={pending} className="mt-4 w-full rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60 sm:w-auto">
          {pending ? T.sending : T.confirm}
        </button>
      </form>
    );
  }

  return (
    <section className="rounded-2xl border border-line bg-white p-4 sm:p-5">
      {error && <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
      <div className="grid gap-5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div>
          <h2 className="mb-2 text-sm font-semibold">{T.pick}</h2>
          <div className="flex gap-2 overflow-x-auto pb-1 sm:grid sm:grid-cols-3 sm:overflow-visible">
            {days.map((d) => (
              <button key={d} type="button" onClick={() => setDay(d)}
                className={clsx("shrink-0 rounded-lg border px-3 py-2 text-center text-sm", d === current ? "border-brand-600 bg-brand-600 text-white" : "border-line bg-white hover:border-brand-500/60")}>
                <span className="block text-xs uppercase">{fmtDay(d, { weekday: "short" })}</span>
                <span className="block font-semibold">{fmtDay(d, { day: "numeric", month: "short" })}</span>
              </button>
            ))}
          </div>
        </div>
        <div>
          <h2 className="mb-2 text-sm font-semibold">{T.times}{current ? ` · ${fmtDay(current, { weekday: "long", day: "numeric", month: "long" })}` : ""}</h2>
          <div className="grid max-h-80 grid-cols-3 gap-2 overflow-y-auto pr-1">
            {(current ? byDay.get(current) ?? [] : []).map((s) => (
              <button key={s} type="button" onClick={() => { setPicked(s); setShownAt(Date.now()); setError(null); }}
                className="rounded-lg border border-brand-500/40 px-2 py-2 text-sm font-medium text-brand-700 hover:bg-brand-50">
                {fmtTime(s)}
              </button>
            ))}
          </div>
        </div>
      </div>
      <p className="mt-4 text-xs text-stone-500">{T.tzNote(tz.replace(/_/g, " "))}</p>
    </section>
  );
}
