/**
 * Where each Peruvian department's name sits on the territory map (centre of its largest area,
 * worked out from public/geo/peru-departments.json), and what text it shows at a given zoom.
 */
export const STATE_LABEL_POINT: Record<string, [number, number]> = {
  AM: [-5.07, -78.05],
  AN: [-9.41, -77.67],
  AP: [-14.03, -72.97],
  AR: [-15.84, -72.47],
  AY: [-14.09, -74.09],
  CJ: [-6.43, -78.74],
  CL: [-11.94, -77.13],
  CU: [-13.19, -72.17],
  HC: [-9.42, -76.03],
  HV: [-13.03, -75.0],
  IC: [-14.23, -75.58],
  JU: [-11.54, -74.88],
  LB: [-6.35, -79.82],
  LI: [-11.79, -76.63],
  LL: [-7.92, -78.37],
  LO: [-4.12, -74.43],
  MD: [-11.98, -70.53],
  MO: [-16.86, -70.84],
  PA: [-10.4, -75.3],
  PI: [-5.13, -80.34],
  PU: [-14.93, -69.95],
  SM: [-7.04, -76.72],
  TA: [-17.65, -70.28],
  TU: [-3.86, -80.54],
  UC: [-9.62, -73.44],
};

/** States too small for their full name until the map is zoomed well in. */
const TINY = new Set(["CL", "TU", "LB"]);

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
