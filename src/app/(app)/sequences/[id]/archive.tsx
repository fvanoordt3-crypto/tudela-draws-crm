"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { archiveSequence } from "@/app/actions/sequences";
import { Button } from "@/components/ui";
import { useT } from "@/components/i18n-provider";

export function ArchiveSequence({ id }: { id: string }) {
  const { lang } = useT();
  const router = useRouter();
  const [pending, start] = useTransition();
  const q = lang === "it" ? "¿Archivar la secuencia? Se detiene para todas las personas en curso." : "Archive this sequence? It stops for everyone still in it.";
  return <Button size="sm" variant="danger" disabled={pending} onClick={() => confirm(q) && start(async () => { await archiveSequence(id); router.push("/sequences"); })}>{lang === "it" ? "Archivar" : "Archive"}</Button>;
}
