/**
 * Lima and Callao districts (plus the south beaches) with an approximate center point, for the district map.
 * Tudela sells mostly inside Lima, so the district matters more than the department.
 * To add one: put its name (lowercase, no accents) and [latitude, longitude].
 */
export const LIMA_DISTRICTS: Record<string, { name: string; at: [number, number] }> = {
  miraflores: { name: "Miraflores", at: [-12.1211, -77.0297] },
  surco: { name: "Santiago de Surco", at: [-12.1459, -76.9939] },
  "santiago de surco": { name: "Santiago de Surco", at: [-12.1459, -76.9939] },
  "san isidro": { name: "San Isidro", at: [-12.0977, -77.0365] },
  "san borja": { name: "San Borja", at: [-12.1069, -76.9999] },
  chorrillos: { name: "Chorrillos", at: [-12.1686, -77.0244] },
  "la molina": { name: "La Molina", at: [-12.079, -76.9407] },
  surquillo: { name: "Surquillo", at: [-12.1128, -77.0207] },
  magdalena: { name: "Magdalena del Mar", at: [-12.0909, -77.07] },
  "magdalena del mar": { name: "Magdalena del Mar", at: [-12.0909, -77.07] },
  barranco: { name: "Barranco", at: [-12.1495, -77.0211] },
  "pueblo libre": { name: "Pueblo Libre", at: [-12.0745, -77.0634] },
  "san miguel": { name: "San Miguel", at: [-12.0776, -77.0912] },
  "jesus maria": { name: "Jesús María", at: [-12.073, -77.0447] },
  lince: { name: "Lince", at: [-12.0839, -77.0353] },
  "san luis": { name: "San Luis", at: [-12.0767, -76.997] },
  ate: { name: "Ate", at: [-12.0263, -76.918] },
  "cercado de lima": { name: "Cercado de Lima", at: [-12.0464, -77.0428] },
  lima: { name: "Cercado de Lima", at: [-12.0464, -77.0428] },
  "la victoria": { name: "La Victoria", at: [-12.073, -77.0164] },
  brena: { name: "Breña", at: [-12.0589, -77.0517] },
  rimac: { name: "Rímac", at: [-12.0294, -77.0306] },
  "los olivos": { name: "Los Olivos", at: [-11.9917, -77.0706] },
  "san martin de porres": { name: "San Martín de Porres", at: [-12.013, -77.085] },
  smp: { name: "San Martín de Porres", at: [-12.013, -77.085] },
  "san juan de lurigancho": { name: "San Juan de Lurigancho", at: [-11.98, -77.0] },
  sjl: { name: "San Juan de Lurigancho", at: [-11.98, -77.0] },
  "san juan de miraflores": { name: "San Juan de Miraflores", at: [-12.1585, -76.97] },
  sjm: { name: "San Juan de Miraflores", at: [-12.1585, -76.97] },
  "villa maria del triunfo": { name: "Villa María del Triunfo", at: [-12.1612, -76.9306] },
  "villa el salvador": { name: "Villa El Salvador", at: [-12.2133, -76.9367] },
  comas: { name: "Comas", at: [-11.9333, -77.05] },
  independencia: { name: "Independencia", at: [-11.994, -77.0547] },
  "santa anita": { name: "Santa Anita", at: [-12.043, -76.971] },
  "el agustino": { name: "El Agustino", at: [-12.044, -76.998] },
  cieneguilla: { name: "Cieneguilla", at: [-12.118, -76.815] },
  chaclacayo: { name: "Chaclacayo", at: [-11.975, -76.77] },
  chosica: { name: "Chosica", at: [-11.943, -76.709] },
  pachacamac: { name: "Pachacámac", at: [-12.2307, -76.86] },
  lurin: { name: "Lurín", at: [-12.274, -76.8705] },
  "punta hermosa": { name: "Punta Hermosa", at: [-12.3347, -76.8239] },
  "punta negra": { name: "Punta Negra", at: [-12.366, -76.795] },
  "san bartolo": { name: "San Bartolo", at: [-12.3878, -76.78] },
  "santa maria del mar": { name: "Santa María del Mar", at: [-12.404, -76.776] },
  pucusana: { name: "Pucusana", at: [-12.481, -76.797] },
  asia: { name: "Asia", at: [-12.783, -76.559] },
  canete: { name: "Cañete", at: [-13.077, -76.387] },
  callao: { name: "Callao", at: [-12.0566, -77.1181] },
  bellavista: { name: "Bellavista", at: [-12.062, -77.108] },
  "la perla": { name: "La Perla", at: [-12.069, -77.12] },
  "la punta": { name: "La Punta", at: [-12.072, -77.164] },
  ventanilla: { name: "Ventanilla", at: [-11.875, -77.127] },
};

export const COUNTRY_NAME: Record<string, string> = {
  US: "Estados Unidos", DE: "Alemania", ES: "España", CU: "Cuba", EC: "Ecuador", CL: "Chile", CO: "Colombia", MX: "México", CR: "Costa Rica",
  BR: "Brasil", AR: "Argentina", GB: "Inglaterra", FR: "Francia", IT: "Italia", AU: "Australia", CA: "Canadá",
};

const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim().replace(/\s+/g, " ");

export const districtOf = (place: string | null | undefined) => (place ? LIMA_DISTRICTS[fold(place)] ?? null : null);
