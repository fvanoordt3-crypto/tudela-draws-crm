/** Sales seats: real reps who don't have a login yet. Their records are held by the admin
 *  with custom.sales_manager = seat key and custom.seat_pending = true until they join. */
export interface Seat { key: string; display_name: string; email?: string | null; territory?: string | null; profile_id?: string | null }

export type SeatNames = Map<string, string>;

export function seatNames(seats: Seat[] | null | undefined): SeatNames {
  return new Map((seats ?? []).map((s) => [s.key, s.display_name]));
}

/** Name to show as owner: the rep's seat while they haven't joined, otherwise the owner's name. */
export function ownerLabel(
  row: { custom?: Record<string, unknown> | null; profiles?: { full_name?: string | null } | null },
  names: SeatNames,
): string {
  const c = row.custom ?? {};
  if (c.seat_pending && typeof c.sales_manager === "string") return names.get(c.sales_manager) ?? c.sales_manager;
  return row.profiles?.full_name ?? "";
}
