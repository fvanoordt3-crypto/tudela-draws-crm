"use server";

import { requireProfile } from "@/lib/session";
import { readSharedCard, type SharedCard } from "@/lib/shared-card";

/**
 * Read a digital business card a person shared with a QR code (HiHello, Popl, Blinq, a .vcf link...).
 * One request, made only when the rep scans the code, the same as opening the page in a browser:
 * these pages are public and made to hand out contact details. Only the page's "Save contact" file
 * (vCard) or its contact data block (schema.org Person) is used, so nothing is guessed.
 * Never LinkedIn (its terms forbid it) and never show or other sites.
 */
export async function readCardLink(url: string): Promise<{ card?: SharedCard; error?: "not_allowed" | "not_found" | "network" }> {
  const me = await requireProfile();
  if (me.role === "viewer") return { error: "not_allowed" };
  return readSharedCard(url, fetch);
}
