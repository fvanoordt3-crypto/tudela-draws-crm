"use client";

import { createContext, useContext } from "react";
import { dict, type Dict, type Lang } from "@/lib/i18n";

const Ctx = createContext<{ t: Dict; lang: Lang }>({ t: dict.en, lang: "en" });

export function I18nProvider({ lang, children }: { lang: Lang; children: React.ReactNode }) {
  return <Ctx.Provider value={{ t: dict[lang], lang }}>{children}</Ctx.Provider>;
}

export const useT = () => useContext(Ctx);
