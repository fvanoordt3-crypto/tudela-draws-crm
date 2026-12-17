// Suggests which CRM field each spreadsheet column belongs to, from its header.
// Headers seen in Italian sales files are listed as synonyms.

import { fold } from "./picklists";

export type ImportField =
  | "crm_id"
  | "first_name"
  | "last_name"
  | "full_name"
  | "email"
  | "email_personal"
  | "phone"
  | "mobile"
  | "linkedin_url"
  | "job_title"
  | "company_name"
  | "vat_number"
  | "website"
  | "channel"
  | "status"
  | "relationship"
  | "buying_role"
  | "address"
  | "city"
  | "province"
  | "country"
  | "lead_source"
  | "tags"
  | "last_contacted_at"
  | "last_contact_type"
  | "next_step"
  | "next_step_at"
  | "notes"
  | "review_note" // what a document reader was unsure of: the row is flagged for a person to check
  | "custom" // keep the column as a custom field
  | "ignore";

export const FIELD_LABELS: Record<ImportField, { it: string; en: string }> = {
  crm_id: { it: "ID CRM", en: "CRM ID" },
  first_name: { it: "Nombre", en: "First name" },
  last_name: { it: "Apellido", en: "Last name" },
  full_name: { it: "Nombre y apellido", en: "Full name" },
  email: { it: "Correo", en: "Work email" },
  email_personal: { it: "Correo personal", en: "Personal email" },
  phone: { it: "Teléfono", en: "Phone" },
  mobile: { it: "Celular", en: "Mobile" },
  linkedin_url: { it: "Perfil de LinkedIn", en: "LinkedIn URL" },
  job_title: { it: "Cargo", en: "Job title" },
  company_name: { it: "Empresa", en: "Company" },
  vat_number: { it: "RUC / DNI", en: "VAT number" },
  website: { it: "Sitio web", en: "Website" },
  channel: { it: "Categoría", en: "Category" },
  status: { it: "Estado", en: "Status" },
  relationship: { it: "Relación", en: "Relationship" },
  buying_role: { it: "Rol de compra", en: "Buying role" },
  address: { it: "Dirección", en: "Address" },
  city: { it: "Ciudad", en: "City" },
  province: { it: "Departamento", en: "State" },
  country: { it: "País", en: "Country" },
  lead_source: { it: "Fuente", en: "Lead source" },
  tags: { it: "Etiquetas", en: "Tags" },
  last_contacted_at: { it: "Último contacto", en: "Last contacted" },
  last_contact_type: { it: "Tipo de último contacto", en: "Last contact type" },
  next_step: { it: "Próximo paso", en: "Next step" },
  next_step_at: { it: "Fecha del próximo paso", en: "Next step date" },
  notes: { it: "Notas", en: "Notes" },
  review_note: { it: "Por revisar", en: "Needs check" },
  custom: { it: "Campo personalizado", en: "Custom field" },
  ignore: { it: "Ignorar", en: "Ignore" },
};

const SYNONYMS: Record<Exclude<ImportField, "custom" | "ignore">, string[]> = {
  crm_id: ["crm id", "id crm", "maestri id", "crm_id"],
  first_name: ["nome", "first name", "firstname", "name first", "given name", "nome referente", "nome contatto"],
  last_name: ["cognome", "last name", "lastname", "surname", "family name", "cognome referente"],
  full_name: ["nome e cognome", "nominativo", "referente", "contatto", "contact", "contact name", "full name", "name", "persona", "cliente referente"],
  email: ["email", "e mail", "mail", "indirizzo email", "email lavoro", "work email", "email aziendale", "posta elettronica"],
  email_personal: ["email personale", "personal email", "mail personale", "email privata"],
  phone: ["telefono", "tel", "phone", "telephone", "tel ufficio", "telefono fisso", "fisso", "numero", "numero telefono", "office phone", "phone number", "work phone", "business phone"],
  mobile: ["cellulare", "cell", "mobile", "cellulare referente", "whatsapp", "mobile phone", "cel", "cell phone", "cellphone", "mobile number"],
  linkedin_url: ["linkedin", "profilo linkedin", "linkedin url", "url linkedin"],
  job_title: ["ruolo", "posizione", "qualifica", "carica", "job title", "title", "titolo", "mansione", "funzione", "position", "role", "job"],
  company_name: ["azienda", "ragione sociale", "societa", "ditta", "company", "company name", "cliente", "locale", "insegna", "attivita", "nome azienda", "account", "business", "business name", "customer", "store", "distributor name"],
  vat_number: ["partita iva", "p iva", "piva", "p iva cf", "vat", "vat number", "codice fiscale p iva", "iva", "ein", "tax id"],
  website: ["sito", "sito web", "website", "web", "url", "www"],
  channel: ["canale", "channel", "tipologia", "tipo cliente", "categoria", "settore", "segmento", "tipo", "industry", "category", "type", "business type", "customer type", "industry category", "industry type", "categoria cliente"],
  status: ["stato", "status", "stato cliente", "fase", "situazione", "stage", "client lead prospect"],
  relationship: ["relazione", "rapporto", "temperatura", "relationship", "calore"],
  buying_role: ["ruolo acquisto", "buying role", "decisore", "decision maker", "decision maker?"],
  address: ["indirizzo", "address", "via", "indirizzo sede", "street", "street address"],
  city: ["citta", "comune", "city", "localita", "town"],
  province: ["provincia", "prov", "pr", "province", "sigla provincia", "state", "st", "us state", "state/province"],
  country: ["paese", "nazione", "country", "stato estero"],
  lead_source: ["fonte", "source", "lead source", "origine", "provenienza", "come conosciuto", "how we met", "show", "met at", "originated by", "origin", "originated", "met through", "where met", "fonte contatto", "lead origin"],
  tags: ["tag", "tags", "etichette", "etichetta", "prodotti", "linee prodotto"],
  last_contacted_at: ["ultimo contatto", "data ultimo contatto", "last contact", "last contacted", "ultima visita", "ultima chiamata", "last visit", "last call", "last conversation", "last contact date"],
  last_contact_type: ["type of contact", "contact type", "tipo contatto", "tipo di contatto", "last contact type", "tipo ultimo contatto", "how contacted", "contact method", "last touch"],
  next_step: ["prossimo passo", "prossima azione", "next step", "azione", "da fare", "todo", "follow up", "next action", "to do", "action", "actions", "azioni", "next steps", "action item"],
  next_step_at: ["data prossimo passo", "data richiamo", "richiamare il", "next step date", "follow up date", "data follow up", "scadenza", "follow-up date", "due date", "next contact", "deadline", "entro", "due by"],
  review_note: ["needs check", "da controllare", "to check", "check"],
  notes: ["note", "notes", "commenti", "osservazioni", "annotazioni", "memo", "descrizione", "comments", "comment", "description"],
};

// Columns our own Excel export adds that should not come back in as data.
const IGNORED_HEADERS = ["stato email", "email status", "proprietario", "owner", "added by", "aggiunto da", "assigned to", "assegnato a", "trade show", "shared on", "date added", "added on", "created on", "data inserimento"];

/** Suggest a field for each header. Each field is used at most once (first, best match wins). */
export function suggestMapping(headers: string[]): ImportField[] {
  const used = new Set<ImportField>();
  const result: ImportField[] = headers.map(() => "custom");
  const folded = headers.map((h) => fold(h ?? ""));
  folded.forEach((h, i) => {
    if (IGNORED_HEADERS.includes(h)) result[i] = "ignore";
  });

  // Pass 1: exact synonym matches. Pass 2: header contains a synonym of 4+ letters.
  for (const pass of [1, 2]) {
    folded.forEach((h, i) => {
      if (result[i] !== "custom" || !h) return; // already decided
      for (const [field, syns] of Object.entries(SYNONYMS) as [ImportField, string[]][]) {
        if (used.has(field)) continue;
        const hit =
          pass === 1
            ? syns.some((s) => fold(s) === h)
            : syns.some((s) => fold(s).length >= 4 && new RegExp(`(^| )${fold(s)}( |$)`).test(h));
        if (hit) {
          result[i] = field;
          used.add(field);
          return;
        }
      }
    });
  }
  folded.forEach((h, i) => {
    if (!h || IGNORED_HEADERS.includes(h)) result[i] = "ignore";
  });
  // A separate first + last name beats a combined name column.
  if (used.has("first_name") && used.has("last_name")) {
    const i = result.indexOf("full_name");
    if (i >= 0) result[i] = "custom";
  }
  return result;
}

/** Stable signature of a file's headers, used to remember a rep's mapping for re-uploads. */
export function headerSignature(headers: string[]): string {
  return headers.map((h) => fold(h ?? "")).join("|");
}
