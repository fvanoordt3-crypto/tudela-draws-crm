// The pages visited in one browser tab, used by the "Back" link to return where the rep came from.

/** The trail after visiting `path`: returning to the page before drops a step instead of adding one. */
export function stepTrail(trail: string[], path: string, max = 30): string[] {
  if (trail[trail.length - 1] === path) return trail;
  const next = trail[trail.length - 2] === path ? trail.slice(0, -1) : [...trail, path];
  return next.slice(-max);
}

/**
 * The page before `path`. Works whether or not `path` was already recorded (the page's own
 * effects run before the layout records it), so it reads the trail as it will be after this visit.
 */
export function previousPage(trail: string[], path: string): string | null {
  const t = stepTrail(trail, path);
  return t.length > 1 ? t[t.length - 2] : null;
}
