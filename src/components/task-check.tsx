"use client";

import { useTransition } from "react";
import { Check } from "lucide-react";
import { completeTask } from "@/app/actions/contacts";

export function TaskCheck({ id, title }: { id: string; title: string }) {
  const [pending, start] = useTransition();
  return (
    <button
      onClick={() => start(() => completeTask(id))}
      disabled={pending}
      title={title}
      className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-stone-300 text-transparent transition hover:border-emerald-500 hover:text-emerald-500 disabled:opacity-40"
    >
      <Check size={12} strokeWidth={3} />
    </button>
  );
}
