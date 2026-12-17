"use client";

import { useActionState } from "react";
import { updatePassword } from "@/app/actions/session";
import { Button, Input } from "@/components/ui";

export function PasswordForm({ label }: { label: string }) {
  const [state, action, pending] = useActionState(updatePassword, undefined);
  return (
    <form action={action} className="space-y-3">
      <Input name="password" type="password" minLength={10} required autoComplete="new-password" />
      {state?.error && <p className="text-sm text-red-700">{state.error}</p>}
      {state?.message && <p className="text-sm text-emerald-700">✓</p>}
      <Button disabled={pending}>{label}</Button>
    </form>
  );
}
