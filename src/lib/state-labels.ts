/**
 * Where each US state's name sits on the territory map, and what text it shows at a given zoom.
 * Points are hand-placed inside each state (a plain centre misses Florida, Michigan, Louisiana...).
 */
export const STATE_LABEL_POINT: Record<string, [number, number]> = {
  AL: [32.8, -86.8], AK: [64.5, -152.5], AZ: [34.3, -111.7], AR: [34.9, -92.4], CA: [37.2, -119.6],
  CO: [39.0, -105.5], CT: [41.6, -72.7], DE: [39.0, -75.5], DC: [38.9, -77.03], FL: [28.3, -81.7],
  GA: [32.7, -83.4], HI: [20.8, -156.9], ID: [44.2, -114.6], IL: [40.0, -89.2], IN: [39.9, -86.3],
  IA: [42.0, -93.5], KS: [38.5, -98.4], KY: [37.5, -85.3], LA: [31.0, -92.3], ME: [45.3, -69.2],
  MD: [39.3, -76.8], MA: [42.3, -71.8], MI: [43.6, -84.7], MN: [46.3, -94.3], MS: [32.7, -89.7],
  MO: [38.4, -92.5], MT: [47.0, -109.6], NE: [41.5, -99.8], NV: [39.3, -116.6], NH: [43.7, -71.6],
  NJ: [40.1, -74.6], NM: [34.4, -106.1], NY: [42.9, -75.5], NC: [35.5, -79.4], ND: [47.5, -100.5],
  OH: [40.3, -82.8], OK: [35.6, -97.5], OR: [43.9, -120.6], PA: [40.9, -77.8], RI: [41.7, -71.5],
  SC: [33.9, -80.9], SD: [44.4, -100.2], TN: [35.8, -86.4], TX: [31.3, -99.3], UT: [39.3, -111.7],
  VT: [44.0, -72.7], VA: [37.6, -78.7], WA: [47.4, -120.5], WV: [38.6, -80.6], WI: [44.6, -89.9],
  WY: [43.0, -107.5],
  MX: [23.8, -102.5],
};

/** States too small for their full name until the map is zoomed well in. */
const TINY = new Set(["DC", "RI", "DE", "CT", "NJ", "MD", "MA", "NH", "VT"]);

/**
 * Label text for a state at a zoom level: the two-letter code on the country view, the full
 * name once zoomed in (small north-east states keep their code a little longer), nothing for DC
 * until it can be told apart from Maryland.
 */
export function stateLabel(code: string, name: string, zoom: number): string {
  if (code === "DC" && zoom < 7) return "";
  if (zoom < 5) return code;
  if (TINY.has(code) && zoom < 7) return code;
  return name;
}
