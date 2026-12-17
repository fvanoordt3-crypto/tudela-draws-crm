"use server";

import { requireProfile } from "@/lib/session";
import { routeStops } from "@/app/actions/deals";

/**
 * Exact points for the nearest accounts that have a street address but were never placed.
 * Uses the free US Census geocoder (no key) and saves each point on the account, so it happens once.
 * At most 20 per call, so a page visit never fires a burst of lookups.
 */
export async function pinAccounts(ids: string[]): Promise<{ id: string; lat: number; lon: number }[]> {
  await requireProfile();
  const stops = await routeStops(ids.slice(0, 20), "company");
  return stops.filter((s) => s.lat != null && s.lon != null).map((s) => ({ id: s.id, lat: s.lat!, lon: s.lon! }));
}
