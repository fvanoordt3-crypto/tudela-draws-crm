import Link from "@/components/link";
import { X } from "lucide-react";

/**
 * The one "Clear filters" button used on every page that has filters.
 * Show it only while something is filtered. It takes the page back to its normal
 * starting view (for a rep that can be their own territory), not to an empty list.
 * Pass `href` on server pages (a plain link) or `onClick` in client components.
 */
export function ClearFilters({ lang, href, onClick, replace }: { lang: "it" | "en" | string; href?: string; onClick?: () => void; replace?: boolean }) {
  const label = lang === "it" ? "Limpiar filtros" : "Clear filters";
  const cls = "inline-flex shrink-0 items-center gap-1 rounded-full border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:border-brand-600 hover:text-brand-700";
  const body = <><X size={13} aria-hidden /> {label}</>;
  if (href) return <Link href={href} replace={replace} className={cls} data-clear-filters="">{body}</Link>;
  return <button type="button" onClick={onClick} className={cls} data-clear-filters="">{body}</button>;
}

/** True when the URL holds any filter other than the keys that are not filters (paging, tabs). */
export function hasFilters(sp: Record<string, string | string[] | undefined>, ignore: string[] = ["page"]): boolean {
  return Object.entries(sp).some(([k, v]) => !ignore.includes(k) && v !== undefined && v !== "");
}
