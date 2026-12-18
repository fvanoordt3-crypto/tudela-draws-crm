import { MoreList } from "@/components/nav";
import { getT, requireProfile } from "@/lib/session";

export default async function MorePage() {
  const me = await requireProfile();
  const { t, lang } = await getT();
  return (
    <div className="mx-auto max-w-lg space-y-4">
      <h1 className="text-xl font-semibold">{lang === "it" ? "Más" : "More"}</h1>
      <MoreList t={t} lang={lang} role={me.role} />
    </div>
  );
}
