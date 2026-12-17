"use client";

import { LogOut } from "lucide-react";
import { setLanguage, signOut } from "@/app/actions/session";
import { Button } from "@/components/ui";
import type { Lang } from "@/lib/i18n";

export function LanguageAndSignOut({ lang }: { lang: Lang }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="flex gap-1 rounded-lg bg-stone-100 p-1 text-sm">
        {(["en", "it"] as const).map((l) => (
          <button key={l} onClick={() => setLanguage(l)} className={l === lang ? "rounded-md bg-white px-3 py-1 font-medium shadow-sm" : "px-3 py-1 text-muted"}>{l === "en" ? "English" : "Español"}</button>
        ))}
      </div>
      <form action={signOut}><Button variant="secondary"><LogOut size={15} /> {lang === "it" ? "Salir" : "Sign out"}</Button></form>
    </div>
  );
}
