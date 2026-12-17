"use client";

import { Plus } from "lucide-react";
import type { CompanyHit } from "@/app/actions/contacts";

/** Opens New contact with this company already picked. */
export function AddPersonButton({ company, label }: { company: CompanyHit; label: string }) {
  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new CustomEvent("quick-add:open", { detail: company }))}
      className="inline-flex items-center gap-1 rounded-lg bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-700"
    >
      <Plus size={15} /> {label}
    </button>
  );
}
