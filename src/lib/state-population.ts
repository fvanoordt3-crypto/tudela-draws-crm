// People per US state, in millions (US Census Bureau, July 2024 estimates, rounded).
// Used on the Map to size the markets where we have nobody yet.
export const STATE_POP: Record<string, number> = {
  AL: 5.16, AK: 0.74, AZ: 7.58, AR: 3.09, CA: 39.43, CO: 5.96, CT: 3.68, DE: 1.05, DC: 0.7, FL: 23.37,
  GA: 11.18, HI: 1.45, ID: 2.0, IL: 12.71, IN: 6.92, IA: 3.24, KS: 2.97, KY: 4.59, LA: 4.6, ME: 1.41,
  MD: 6.26, MA: 7.14, MI: 10.14, MN: 5.79, MS: 2.94, MO: 6.25, MT: 1.14, NE: 2.01, NV: 3.27, NH: 1.41,
  NJ: 9.5, NM: 2.13, NY: 19.87, NC: 11.05, ND: 0.8, OH: 11.88, OK: 4.1, OR: 4.27, PA: 13.08, RI: 1.11,
  SC: 5.48, SD: 0.92, TN: 7.23, TX: 31.29, UT: 3.5, VT: 0.65, VA: 8.81, WA: 7.96, WV: 1.77, WI: 5.96, WY: 0.59,
};

/** "39.4M" / "740K". */
export function popText(millions: number | undefined): string {
  if (!millions) return "";
  return millions >= 1 ? `${millions.toFixed(1).replace(/\.0$/, "")}M` : `${Math.round(millions * 1000)}K`;
}
