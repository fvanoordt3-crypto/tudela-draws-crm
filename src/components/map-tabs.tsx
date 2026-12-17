import Link from "@/components/link";
import clsx from "clsx";

/** Map, Near me and Territories share one menu entry; these tabs switch between the pages. */
export function MapTabs({ active, lang }: { active: "map" | "territories" | "near"; lang: string }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const tab = (on: boolean) => clsx("rounded-lg px-3 py-1.5 text-sm font-medium", on ? "bg-brand-600 text-white" : "text-stone-600 hover:bg-stone-100");
  return (
    <div className="mb-4 inline-flex gap-1 rounded-xl border border-line bg-white p-1">
      <Link href="/map" className={tab(active === "map")}>{L("Map", "Mapa")}</Link>
      <Link href="/near" className={tab(active === "near")}>{L("Near me", "Cerca de mí")}</Link>
      <Link href="/territories" className={tab(active === "territories")}>{L("Territories", "Zonas")}</Link>
    </div>
  );
}
