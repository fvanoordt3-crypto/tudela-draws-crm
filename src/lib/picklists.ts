// Standard picklists for Tudela Draws CRM. Values are stored in the database as the
// `value` (stable, English, snake_case); labels are shown in the user's language.
// To add a value: append it here and to the matching CHECK constraint in the
// migration. Never delete a value that is in use; mark it `archived: true`.

export type Lang = "it" | "en";

export interface PickOption {
  value: string;
  it: string;
  en: string;
  /** Extra spellings found in reps' spreadsheets, matched during import. */
  synonyms?: string[];
  archived?: boolean;
}

// Categories and statuses follow the words the US sales team already uses
// in their spreadsheets (interviews, 2 Dec 2026).
export const CHANNELS: PickOption[] = [
  { value: "consumer", it: "Consumidor final", en: "Consumer", synonyms: ["cliente final", "d2c", "b2c", "persona"] },
  { value: "surf_shop", it: "Surf shop / tienda", en: "Surf shop / store", synonyms: ["surf shop", "tienda", "boutique"] },
  { value: "surf_school", it: "Escuela de surf", en: "Surf school", synonyms: ["escuela", "surf school"] },
  { value: "hotel", it: "Hotel / hostal", en: "Hotel / hostel", synonyms: ["hostal", "hostel", "resort"] },
  { value: "brand", it: "Marca (colaboración)", en: "Brand (collab)", synonyms: ["marca", "collab", "colaboracion"] },
  { value: "corporate", it: "Empresa (regalos corporativos)", en: "Company (corporate gifts)", synonyms: ["corporativo", "empresa", "regalos"] },
  { value: "food_service", it: "Restaurante / café (murales)", en: "Restaurant / café (murals)", synonyms: ["restaurant", "food service", "foodservice", "horeca", "ristorante", "hotel", "pizzeria", "restaurant/food service"] },
  { value: "specialty_retail", it: "Concept store / galería", en: "Concept store / gallery", synonyms: ["specialty", "deli", "gourmet", "independent", "gastronomia", "salumeria", "cheese shop", "market"] },
  { value: "distributor", it: "Mayorista / distribuidor", en: "Wholesaler", synonyms: ["distribuzione", "distributori", "dist", "wholesaler", "wholesale", "grossista", "foodservice distributor"] },
  { value: "other", it: "Otro", en: "Other", synonyms: ["altro", "varie", "misc", "overstock", "liquidator", "airline", "airlines"] },
  { value: "broker", it: "Intermediario / Agente", en: "Broker", archived: true, synonyms: ["agente", "agent", "rappresentante", "brokers"] },
  { value: "retail_chain", it: "Cadena retail", en: "Retail chain", archived: true, synonyms: ["retail", "grocery", "supermarket", "chain", "gdo", "supermercato", "club store", "grocery chain"] },
  { value: "caterer", it: "Catering", en: "Caterer", archived: true, synonyms: ["catering", "caterers"] },
  { value: "manufacturer", it: "Fabricante", en: "Manufacturer", archived: true, synonyms: ["manufacturing", "co-packer", "copacker", "produttore", "private label"] },
  { value: "importer", it: "Importador", en: "Importer", archived: true, synonyms: ["importatore", "import", "importers"] },
];

export const CONTACT_STATUSES: PickOption[] = [
  { value: "prospect", it: "Prospecto", en: "Prospect", synonyms: ["da contattare", "to contact", "target", "new", "nuovo"] },
  { value: "lead", it: "Lead (interesado)", en: "Lead", synonyms: ["interested", "interessato", "qualified", "warm lead", "contacted", "contattato"] },
  { value: "client", it: "Cliente", en: "Client", synonyms: ["cliente", "customer", "active", "attivo", "account"] },
  { value: "former_client", it: "Ex cliente", en: "Former client", synonyms: ["ex cliente", "former customer", "lost", "inactive", "inattivo"] },
  { value: "not_interested", it: "No interesado", en: "Not interested", synonyms: ["non interessato", "no", "declined", "not ready"] },
];

export const RELATIONSHIPS: PickOption[] = [
  { value: "cold", it: "Frío", en: "Cold", synonyms: ["freddo", "fredda"] },
  { value: "warm", it: "Tibio", en: "Warm", synonyms: ["tiepido", "tiepida", "medio"] },
  { value: "hot", it: "Caliente", en: "Hot", synonyms: ["caldo", "calda"] },
  { value: "champion", it: "Fan", en: "Champion", synonyms: ["champion", "sostenitore", "amico", "fan"] },
];

export const BUYING_ROLES: PickOption[] = [
  { value: "decision_maker", it: "Decisor", en: "Decision maker", synonyms: ["titolare", "owner", "ceo", "amministratore", "decisore", "proprietario"] },
  { value: "influencer", it: "Influenciador", en: "Influencer", synonyms: ["chef", "influencer"] },
  { value: "buyer", it: "Comprador", en: "Buyer", synonyms: ["buyer", "acquisti", "responsabile acquisti", "purchasing"] },
  { value: "user", it: "Usuario", en: "User" },
  { value: "gatekeeper", it: "Filtro", en: "Gatekeeper", synonyms: ["segreteria", "segretaria", "reception", "centralino"] },
];

export const ACTIVITY_TYPES: PickOption[] = [
  { value: "call", it: "Llamada", en: "Call", synonyms: ["chiamata", "telefonata", "phone", "phone call", "called"] },
  { value: "visit", it: "Visita", en: "Visit", synonyms: ["visita", "in person", "store visit", "drop in"] },
  { value: "ride_along", it: "Salida con distribuidor", en: "Ride-along" },
  { value: "trade_show", it: "Feria", en: "Trade show", synonyms: ["fiera", "show", "expo", "toi", "taste of italy"] },
  { value: "meeting", it: "Reunión", en: "Meeting", synonyms: ["riunione", "zoom", "teams", "video call", "appointment"] },
  { value: "email", it: "Correo", en: "Email", synonyms: ["mail", "e mail", "emailed"] },
  { value: "message", it: "Mensaje", en: "Message", synonyms: ["text", "sms", "whatsapp", "messaggio", "linkedin", "texted"] },
  { value: "sample", it: "Muestra enviada", en: "Sample sent" },
  { value: "note", it: "Nota", en: "Note" },
];

// Deals: the stages agreed in the plan, with a Sampling step because food
// buyers almost always taste before they list a product. Reps asked on 16 Dec
// to drop Qualified and Negotiation: old deals there now sit in New lead and
// Proposal sent (see LEGACY_STAGES and crm-import/33-deal-stages-temperature.sql).
export const DEAL_STAGES: (PickOption & { probability: number; open: boolean })[] = [
  { value: "new", it: "Nuevo", en: "New lead", probability: 10, open: true },
  { value: "sampling", it: "Muestras", en: "Sampling", probability: 35, open: true },
  { value: "proposal", it: "Propuesta enviada", en: "Proposal sent", probability: 55, open: true },
  { value: "won", it: "Ganado", en: "Won", probability: 100, open: false },
  { value: "lost", it: "Perdido", en: "Lost", probability: 0, open: false },
];

/** Stages that were removed, and where their deals go now. */
export const LEGACY_STAGES: Record<string, string> = { qualified: "new", negotiation: "proposal" };
export const normalizeStage = (stage: string) => LEGACY_STAGES[stage] ?? stage;

/** How keen the buyer is on THIS deal (Michele, 16 Dec). Not the same as a contact's
 *  relationship (Cold / Warm / Hot / Champion), so it has its own name, icons and colours. */
export const DEAL_TEMPERATURES: (PickOption & { hint: { en: string; it: string } })[] = [
  { value: "hot", it: "Caliente", en: "Hot", hint: { en: "Buyer is keen, moving fast.", it: "El cliente está interesado, avanza rápido." } },
  { value: "mild", it: "Tibia", en: "Mild", hint: { en: "Interested, no rush.", it: "Interesado, sin apuro." } },
  { value: "cold", it: "Fría", en: "Cold", hint: { en: "Slow or unsure, keep it alive.", it: "Lento o inseguro, hay que mantenerlo vivo." } },
];

// The rep's own call for deals expected to close this month, reviewed in the
// weekly forecast meeting (sales expert interview, 8 Dec 2026). Separate from
// the stage: the stage says where the deal is, the call says how sure the rep is.
export const FORECAST_CALLS: (PickOption & { hint: { en: string; it: string } })[] = [
  { value: "commit", it: "Seguro", en: "Commit", hint: { en: "Will close this month. You stake your word on it.", it: "Se cierra este mes. Pones la cara por él." } },
  { value: "best_case", it: "Probable", en: "Best case", hint: { en: "Very likely, a few details left.", it: "Muy probable, faltan detalles." } },
  { value: "stretch", it: "Posible", en: "Stretch", hint: { en: "Could close this month, not sure yet.", it: "Podría cerrarse este mes, no es seguro." } },
];

export const DEAL_KINDS: PickOption[] = [
  { value: "new_account", it: "Cliente nuevo", en: "New account" },
  { value: "distributor_listing", it: "Distribuidor", en: "Distributor listing", archived: true },
  { value: "chain_placement", it: "Venta a tiendas", en: "Chain placement" },
  { value: "food_service", it: "Restaurante / hotel", en: "Food service", archived: true },
  { value: "reorder", it: "Recompra / ampliación", en: "Reorder / expansion" },
  { value: "brand_collab", it: "Colaboración con marca", en: "Brand collab" },
  { value: "licensing", it: "Licencia de arte", en: "Art licensing" },
  { value: "mural", it: "Mural / arte por encargo", en: "Mural / commission" },
  { value: "corporate_gift", it: "Regalos corporativos", en: "Corporate gifts" },
  { value: "wholesale", it: "Venta por mayor a tienda", en: "Wholesale to store" },
  { value: "other", it: "Otro", en: "Other" },
];

/** What the deal sells: our own brand, the customer's label, or both. The value stays one number. */
export const DEAL_TYPES: PickOption[] = [
  { value: "maestri_brand", it: "Marca Tudela Draws", en: "Tudela Draws brand" },
  { value: "private_label", it: "Colaboración (marca del cliente)", en: "Private label" },
  { value: "mixed", it: "Mixto", en: "Mixed" },
];

export const LOST_REASONS: PickOption[] = [
  { value: "price", it: "Precio", en: "Price" },
  { value: "competitor", it: "Competidor", en: "Went with a competitor" },
  { value: "shelf_space", it: "Sin espacio en tienda", en: "No shelf space" },
  { value: "no_need", it: "No lo necesita", en: "No need" },
  { value: "timing", it: "Tiempos", en: "Timing" },
  { value: "no_response", it: "Sin respuesta", en: "Went silent" },
  { value: "other", it: "Otro", en: "Other" },
];

export const ACTIVITY_OUTCOMES: PickOption[] = [
  { value: "reached", it: "Contestó", en: "Reached" },
  { value: "no_answer", it: "No contesta", en: "No answer" },
  { value: "voicemail", it: "Mensaje en buzón", en: "Left voicemail" },
  { value: "callback", it: "Volver a llamar", en: "Call back" },
  { value: "meeting_set", it: "Reunión agendada", en: "Meeting set" },
  { value: "order", it: "Pedido", en: "Order" },
  { value: "not_interested", it: "No interesado", en: "Not interested" },
];

export const EMAIL_STATUSES: PickOption[] = [
  { value: "unchecked", it: "No verificado", en: "Not checked" },
  { value: "valid", it: "Válido", en: "Valid" },
  { value: "risky", it: "Por verificar", en: "Risky" },
  { value: "invalid", it: "No válido", en: "Invalid" },
  { value: "bounced", it: "Rebotado", en: "Bounced" },
];

export const ROLES: PickOption[] = [
  { value: "admin", it: "Administrador", en: "Admin" },
  { value: "manager", it: "Encargado de ventas", en: "Sales manager" },
  { value: "rep", it: "Vendedor", en: "Account Executive" },
  { value: "viewer", it: "Solo lectura", en: "Read only" },
];

export const LEAD_SOURCES: PickOption[] = [
  { value: "spreadsheet_import", it: "Importado de Excel", en: "Spreadsheet import" },
  { value: "trade_fair", it: "Feria", en: "Trade show", synonyms: ["fiera", "show", "trade show", "plma", "fancy food", "summer fancy food", "winter fancy food", "iddba", "expo", "fair", "taste of italy", "toi", "food show", "pizza expo"] },
  { value: "distributor_referral", it: "Referido por distribuidor", en: "Distributor referral", synonyms: ["distributor", "ride along", "ride-along"] },
  { value: "market_visit", it: "Visita a tienda", en: "Market visit", synonyms: ["store visit", "market", "walk in"] },
  { value: "referral", it: "Recomendación", en: "Referral", synonyms: ["passaparola", "referenza", "segnalazione"] },
  { value: "ecommerce", it: "Tienda online", en: "Online store", synonyms: ["e-commerce", "ecommerce", "shopify", "online store", "shop", "negozio online"] },
  { value: "website", it: "Formulario de la web", en: "Website form", synonyms: ["sito", "website", "web form", "contact form", "modulo"] },
  { value: "booking_link", it: "Enlace de reservas", en: "Booking link", synonyms: ["booking", "calendly", "prenotazione"] },
  { value: "inbound", it: "Nos contactó", en: "Reached out to us", synonyms: ["inbound", "email in entrata", "reached out", "called us"] },
  { value: "cold_outreach", it: "Contacto en frío", en: "Cold outreach", synonyms: ["freddo", "cold call", "porta a porta"] },
  { value: "menu_tool", it: "Búsqueda de negocios", en: "Restaurant menu search", synonyms: ["menu tool", "menu search", "lorenzo"] },
  { value: "existing_customer", it: "Cliente existente", en: "Existing customer" },
  { value: "instagram", it: "Instagram", en: "Instagram", synonyms: ["ig", "insta", "dm"] },
  { value: "whatsapp", it: "WhatsApp", en: "WhatsApp", synonyms: ["wa", "wsp", "whats"] },
  { value: "popup", it: "Feria / pop-up", en: "Pop-up / market", synonyms: ["pop up", "feria", "bazar"] },
  { value: "trip", it: "Viaje de trabajo", en: "Business trip", synonyms: ["trip", "viaggio", "travel", "road trip"] },
  { value: "other", it: "Otro", en: "Other" },
];

export function label(list: PickOption[], value: string | null | undefined, lang: Lang): string {
  if (!value) return "";
  const opt = list.find((o) => o.value === value);
  return opt ? opt[lang] : value;
}

/** Strip accents, lowercase and collapse spaces, for loose text comparison. */
export function fold(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9&]+/g, " ")
    .trim();
}

/**
 * Match free text from a spreadsheet to a picklist value. Returns null when
 * nothing matches, so the import can flag the cell instead of guessing.
 */
export function matchPicklist(list: PickOption[], raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const v = fold(String(raw));
  if (!v) return null;
  for (const o of list) {
    if (o.archived) continue;
    if (fold(o.value.replace(/_/g, " ")) === v || fold(o.it) === v || fold(o.en) === v) return o.value;
  }
  for (const o of list) {
    if (o.archived) continue;
    if (o.synonyms?.some((s) => fold(s) === v)) return o.value;
  }
  // Partial: a synonym appears as a whole word inside the cell ("Ristorante Da Mario", "PLMA2025").
  const v2 = v.replace(/\d+/g, " ").replace(/\s+/g, " ").trim();
  for (const o of list) {
    if (o.archived) continue;
    const words = [o.it, o.en, ...(o.synonyms ?? [])].map(fold).filter((w) => w.length >= 3);
    if (words.some((w) => { const re = new RegExp(`(^| )${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}( |$)`); return re.test(v) || re.test(v2); })) return o.value;
  }
  return null;
}
