"use client";

import { LogOut } from "lucide-react";
import { signOut } from "@/app/actions/session";
import { Button } from "@/components/ui";
import type { Lang } from "@/lib/i18n";

export function LanguageAndSignOut({ lang }: { lang: Lang }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span />
      <form action={signOut}><Button variant="secondary"><LogOut size={15} /> {lang === "it" ? "Salir" : "Sign out"}</Button></form>
    </div>
  );
}
