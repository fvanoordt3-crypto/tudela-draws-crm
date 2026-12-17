// Shown the instant a menu item or link is clicked, while the page's data is on its way.
// Without it a click showed nothing until the whole page was ready, which felt like lag.
// Deliberately plain (grey outlines, no words) so it fits every page and both languages.
export default function Loading() {
  const bar = "animate-pulse rounded-md bg-stone-200/70";
  return (
    <div aria-busy="true" aria-live="polite" className="space-y-5">
      <span className="sr-only">Loading…</span>
      <div className={`${bar} h-8 w-48`} />
      <div className="grid gap-3 sm:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="rounded-xl border border-line bg-white p-4">
            <div className={`${bar} h-3 w-20`} />
            <div className={`${bar} mt-3 h-6 w-24`} />
          </div>
        ))}
      </div>
      <div className="rounded-xl border border-line bg-white">
        {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
          <div key={i} className="flex items-center gap-3 border-b border-line px-4 py-3.5 last:border-b-0">
            <div className={`${bar} h-9 w-9 shrink-0 rounded-full`} />
            <div className="flex-1 space-y-2">
              <div className={`${bar} h-3.5`} style={{ width: `${38 + ((i * 17) % 30)}%` }} />
              <div className={`${bar} h-3`} style={{ width: `${22 + ((i * 11) % 20)}%` }} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
