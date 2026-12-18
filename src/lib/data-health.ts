// Data health: which people records need fixing, and why.
// Each issue is a to-do a rep can click and fix on the contact page (joe, 16 Dec):
// quick adds with gaps, typos in email or phone, no status, no way to reach them,
// card scans still to check, likely duplicates and people nobody has followed up.

import { ContactIndex } from "./dedupe";
import { normalizePhone, companyKey } from "./normalize";

export type IssueKey =
  | "duplicate"
  | "card_check"
  | "unreachable"
  | "bad_email"
  | "bad_phone"
  | "name"
  | "no_company"
  | "no_state"
  | "no_status"
  | "no_next_step"
  | "never_contacted";

/** Most urgent first: the order of the chips and of each person's badges. */
export const ISSUE_ORDER: IssueKey[] = ["duplicate", "card_check", "unreachable", "bad_email", "bad_phone", "name", "no_company", "no_state", "no_status", "no_next_step", "never_contacted"];

export const ISSUE_TEXT: Record<IssueKey, { en: string; it: string; fixEn: string; fixIt: string }> = {
  duplicate: { en: "Possible duplicate", it: "Posible duplicado", fixEn: "Same person entered twice. Keep one, archive the other.", fixIt: "La misma persona ingresada dos veces. Toca Combinar: los datos de ambas se juntan en una." },
  card_check: { en: "Card scan to check", it: "Tarjeta por revisar", fixEn: "Read from a business card. Check the details and tap Looks right.", fixIt: "Leído de una tarjeta. Revisa los datos y toca Está bien." },
  unreachable: { en: "No way to reach", it: "Sin datos de contacto", fixEn: "No working email or phone. Add one.", fixIt: "Ningún correo o teléfono válido. Agrega uno." },
  bad_email: { en: "Email wrong or bouncing", it: "Correo errado o rebotado", fixEn: "The email has a typo or bounced. Correct it.", fixIt: "El correo tiene un error o rebotó. Corrígelo." },
  bad_phone: { en: "Phone looks wrong", it: "Teléfono errado", fixEn: "Too few or too many digits. Correct the number.", fixIt: "Faltan o sobran dígitos. Corrige el número." },
  name: { en: "Name incomplete", it: "Nombre incompleto", fixEn: "First or last name missing, or typed oddly.", fixIt: "Falta nombre o apellido, o está escrito de forma extraña." },
  no_company: { en: "No company", it: "Sin empresa", fixEn: "Link the person to their company.", fixIt: "Si es cliente empresa, vincula la persona a su empresa." },
  no_state: { en: "No state, no AE", it: "Sin departamento, sin vendedor", fixEn: "Without a state no Account Executive gets this person. Add the state.", fixIt: "Sin departamento ningún vendedor lo recibe. Agrega el departamento." },
  no_status: { en: "No status", it: "Sin estado", fixEn: "Pick prospect, lead or client.", fixIt: "Elige prospecto, lead o cliente." },
  no_next_step: { en: "No next step", it: "Sin próximo paso", fixEn: "Active person with nothing planned. Set a next step.", fixIt: "Persona activa sin nada programado. Pon un próximo paso." },
  never_contacted: { en: "Never contacted", it: "Nunca contactado", fixEn: "Added over 2 weeks ago, no call, visit or email logged.", fixIt: "Agregado hace más de 2 semanas, ninguna actividad registrada." },
};

export interface HealthContact {
  id: string;
  first_name: string | null;
  last_name: string | null;
  full_name: string | null;
  email: string | null;
  email_status: string | null;
  phone: string | null;
  mobile: string | null;
  linkedin_url?: string | null;
  company_id: string | null;
  company_name: string | null;
  province: string | null;
  status: string | null;
  next_step_at: string | null;
  last_contacted_at: string | null;
  created_at: string;
  tags: string[] | null;
  owner_id?: string | null;
  do_not_contact?: boolean | null;
  custom?: Record<string, unknown> | null;
  companyProvince?: string | null;
  audience?: string | null;
}

export interface ContactIssues {
  issues: IssueKey[];
  /** for duplicates: the other record and why they match */
  twin?: { id: string; name: string; why: string };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;
const ACTIVE = new Set(["prospect", "lead", "client"]);
const NEVER_DAYS = 14;

const isForeign = (c: HealthContact) => {
  const country = (c.custom as { country?: unknown } | null | undefined)?.country;
  return typeof country === "string" && country !== "" && country.toUpperCase() !== "PE";
};

function badName(c: HealthContact): boolean {
  const first = (c.first_name ?? "").trim();
  const last = (c.last_name ?? "").trim();
  if (!first || !last) return true;
  const full = `${first} ${last}`;
  if (/[@\d]/.test(full)) return true; // an email or a number typed in the name box
  // all lower case or ALL CAPS longer words: typed in a hurry
  const letters = full.replace(/[^A-Za-zÀ-ÿ]/g, "");
  return letters.length > 3 && (letters === letters.toLowerCase() || (letters === letters.toUpperCase() && letters.length > 5));
}

/** Every record's problems, using the whole team's list to spot duplicates. */
export function findIssues(all: HealthContact[], today = new Date()): Map<string, ContactIssues> {
  const out = new Map<string, ContactIssues>();
  const neverCutoff = new Date(today.getTime() - NEVER_DAYS * 86400000).toISOString();
  const add = (id: string, k: IssueKey) => {
    const e = out.get(id) ?? { issues: [] };
    if (!e.issues.includes(k)) e.issues.push(k);
    out.set(id, e);
  };

  for (const c of all) {
    const emailOk = !!c.email && EMAIL_RE.test(c.email.trim()) && !["invalid", "bounced"].includes(c.email_status ?? "");
    const phones = [c.phone, c.mobile].filter((p): p is string => !!p && !!p.trim());
    const phoneOk = phones.some((p) => normalizePhone(p).ok);
    if (c.email && !emailOk) add(c.id, "bad_email");
    if (phones.some((p) => !normalizePhone(p).ok)) add(c.id, "bad_phone");
    if (!emailOk && !phoneOk) add(c.id, "unreachable");
    if ((c.tags ?? []).includes("check-card")) add(c.id, "card_check");
    if (!c.status) add(c.id, "no_status");
    // Tudela: a consumer (someone who bought a towel) needs a name and a way to reach them, nothing more.
    // No company, sales rep, next step or first name only is normal for them, so it is not flagged.
    if (c.audience === "consumer") {
      if (!(c.first_name ?? "").trim() || /[@\d]/.test(`${c.first_name ?? ""} ${c.last_name ?? ""}`)) add(c.id, "name");
      continue;
    }
    if (badName(c)) add(c.id, "name");
    if (!c.company_id && !(c.company_name ?? "").trim()) add(c.id, "no_company");
    if (!isForeign(c) && !c.province && !c.companyProvince) add(c.id, "no_state");
    if (c.status && ACTIVE.has(c.status) && !c.next_step_at && !c.do_not_contact) add(c.id, "no_next_step");
    if (!c.last_contacted_at && c.created_at < neverCutoff && c.status !== "not_interested") add(c.id, "never_contacted");
  }

  // Duplicates: same email, phone or LinkedIn, or a very similar name at the same company.
  const index = new ContactIndex<HealthContact & { first_name: string; last_name: string; company_key: string }>();
  const sorted = [...all].sort((a, b) => a.created_at.localeCompare(b.created_at));
  for (const c of sorted) {
    const m = { ...c, first_name: c.first_name ?? "", last_name: c.last_name ?? "", company_key: companyKey(c.company_name ?? "") };
    const hit = index.find({ ...m, id: null });
    if (hit.kind !== "none" && hit.match && hit.match.id !== c.id) {
      const why = hit.reasons.join(" + ");
      add(c.id, "duplicate");
      add(hit.match.id, "duplicate");
      out.get(c.id)!.twin = { id: hit.match.id, name: hit.match.full_name ?? "", why };
      const other = out.get(hit.match.id)!;
      if (!other.twin) other.twin = { id: c.id, name: c.full_name ?? "", why };
    }
    index.add(m);
  }

  for (const e of out.values()) e.issues.sort((a, b) => ISSUE_ORDER.indexOf(a) - ISSUE_ORDER.indexOf(b));
  return out;
}

/** How many records have each problem. */
export function countIssues(found: Map<string, ContactIssues>, ids?: Set<string>): Record<IssueKey, number> {
  const n = Object.fromEntries(ISSUE_ORDER.map((k) => [k, 0])) as Record<IssueKey, number>;
  for (const [id, e] of found) {
    if (ids && !ids.has(id)) continue;
    for (const k of e.issues) n[k]++;
  }
  return n;
}

/** The columns the checks need, for a contacts select. */
export const HEALTH_COLUMNS = "id, first_name, last_name, full_name, email, email_status, phone, mobile, linkedin_url, company_id, company_name, province, status, next_step_at, last_contacted_at, created_at, tags, owner_id, do_not_contact, custom, audience, companies!contacts_company_id_fkey(province)";
