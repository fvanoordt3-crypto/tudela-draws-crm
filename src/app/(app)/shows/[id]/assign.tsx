"use client";

import { useTransition } from "react";
import { assignLead } from "@/app/actions/shows";

export function AssignOwner({ contactId, showId, ownerId, people }: { contactId: string; showId: string; ownerId: string; people: { id: string; full_name: string }[] }) {
  const [pending, start] = useTransition();
  return (
    <select
      aria-label="Owner"
      disabled={pending}
      defaultValue={ownerId}
      onChange={(e) => start(async () => void (await assignLead(contactId, e.target.value, showId)))}
      className="w-32 rounded-lg border border-line bg-white px-2 py-1 text-xs"
    >
      {people.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
    </select>
  );
}
