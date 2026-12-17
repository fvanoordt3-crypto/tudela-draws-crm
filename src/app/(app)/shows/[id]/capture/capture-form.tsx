"use client";

import { useState } from "react";
import { QuickAddForm, SavedList, type ShowRef } from "@/components/quick-add";

export function CaptureForm({ show }: { show: ShowRef }) {
  const [saved, setSaved] = useState<{ id: string; name: string }[]>([]);
  return (
    <div className="rounded-2xl border border-line bg-white p-4 sm:p-5">
      <QuickAddForm show={show} onDone={(id, name) => setSaved((s) => [{ id, name }, ...s])} />
      <SavedList items={saved} />
    </div>
  );
}
