"use client";

import type { ReactNode } from "react";

/** Fired by the email address on a contact page; ContactActions opens its email writer. */
export const COMPOSE_EVENT = "maestri:compose-email";

/**
 * The contact's email address: opens the CRM email writer (templates, files, price list) on this page.
 * Falls back to the rep's mail app only where the writer is not offered.
 */
export function ComposeEmailLink({ email, className, children }: { email: string; className?: string; children: ReactNode }) {
  return (
    <a href={`mailto:${email}`} className={className} onClick={(e) => { e.preventDefault(); window.dispatchEvent(new Event(COMPOSE_EVENT)); }}>{children}</a>
  );
}
