/**
 * How far to slide a pop-up sideways so it stays on screen (8 px margin).
 * Positive = move right, negative = move left. A pop-up wider than the screen is pinned to the left edge.
 */
export function fitShift(left: number, right: number, viewport: number, margin = 8): number {
  const width = right - left;
  if (width >= viewport - 2 * margin) return margin - left;
  if (left < margin) return margin - left;
  if (right > viewport - margin) return viewport - margin - right;
  return 0;
}
