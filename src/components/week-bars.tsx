/** Small weekly bar chart (one series). Hover a bar for the exact number. */
export function WeekBars({ data, label, lang, monthly = false }: { data: { week: string; n: number }[]; label: string; lang: "it" | "en"; monthly?: boolean }) {
  const W = 560, H = 140, padB = 22, padT = 16;
  const max = Math.max(1, ...data.map((d) => d.n));
  const slot = W / data.length;
  const bw = Math.min(28, slot * 0.6);
  const fmt = (w: string) => new Intl.DateTimeFormat(lang === "it" ? "es-PE" : "en-US", monthly ? { month: "short", timeZone: "UTC" } : { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${w}T00:00:00Z`));
  const peak = data.reduce((m, d, i) => (d.n > data[m].n ? i : m), 0);
  return (
    <figure className="w-full">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={label}>
        <line x1="0" x2={W} y1={H - padB} y2={H - padB} stroke="var(--color-line, #e7e5e4)" strokeWidth="1" />
        {data.map((d, i) => {
          const h = d.n === 0 ? 0 : Math.max(3, ((H - padB - padT) * d.n) / max);
          const x = i * slot + (slot - bw) / 2;
          const y = H - padB - h;
          const showLabel = monthly ? d.n > 0 : i === peak || i === data.length - 1;
          return (
            <g key={d.week} className="group">
              <rect x={i * slot} y={0} width={slot} height={H - padB} fill="transparent"><title>{`${fmt(d.week)}: ${d.n}`}</title></rect>
              {h > 0 && <path d={`M${x},${H - padB} V${y + 4} a4,4 0 0 1 4,-4 h${bw - 8} a4,4 0 0 1 4,4 V${H - padB} Z`} fill={!monthly && i === data.length - 1 ? "#0b717a" : "#d98a85"} className="pointer-events-none transition-opacity group-hover:opacity-80" />}
              {showLabel && d.n > 0 && <text x={x + bw / 2} y={y - 4} textAnchor="middle" fontSize="11" fill="#57534e" className="tabular">{d.n}</text>}
              {(monthly || i % 3 === 0 || i === data.length - 1) && <text x={x + bw / 2} y={H - 6} textAnchor="middle" fontSize="10" fill="#a8a29e">{fmt(d.week)}</text>}
            </g>
          );
        })}
      </svg>
      <figcaption className="sr-only">{data.map((d) => `${fmt(d.week)} ${d.n}`).join(", ")}</figcaption>
    </figure>
  );
}
