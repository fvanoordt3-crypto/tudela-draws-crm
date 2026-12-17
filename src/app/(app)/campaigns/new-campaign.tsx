"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createCampaign } from "@/app/actions/campaigns";
import { Button, Card } from "@/components/ui";

import { TemplateChooser } from "@/components/email-tools";
import type { TemplateChoice as T } from "@/lib/campaign-templates";

/** Start a campaign: pick a ready-made template (grouped) or begin from a blank page. */
export function NewCampaign({ lang, templates }: { lang: "en" | "it"; templates: T[] }) {
  const L = (en: string, it: string) => (lang === "it" ? it : en);
  const router = useRouter();
  const [pending, start] = useTransition();
  const [err, setErr] = useState("");
  const go = (t?: T) => start(async () => {
    const r = await createCampaign(undefined, t?.subject, t?.body, t?.name);
    if ("error" in r && r.error) setErr(r.error); else if ("id" in r) router.push(`/campaigns/${r.id}`);
  });
  return (
    <Card title={L("New campaign", "Nueva campaña")}>
      <TemplateChooser lang={lang} templates={templates} onPick={go} disabled={pending} />
      <div className="mt-3"><Button variant="secondary" disabled={pending} onClick={() => go()}>{L("Start from a blank page", "Empezar con una página en blanco")}</Button></div>
      {err && <p className="mt-2 text-xs text-red-700">{err}</p>}
    </Card>
  );
}
