// Files kept on an account (quotes, proposals, contracts, photos) and meeting notes.
// Stored in the private sales-files bucket under accounts/<company>/<uploader>/ (crm-import/19).
import { safeFileName } from "@/lib/email-attachments";

/** Per file. Supabase's free plan holds 1 GB in all, so this keeps room for thousands of quotes. */
export const MAX_ACCOUNT_FILE_BYTES = 10 * 1024 * 1024;
export const ACCOUNT_FILE_ACCEPT = ".pdf,.png,.jpg,.jpeg,.webp,.heic,.xlsx,.xls,.csv,.doc,.docx,.ppt,.pptx,.txt";

export const FILE_KINDS = [
  { value: "quote", en: "Quote", it: "Cotización" },
  { value: "proposal", en: "Proposal", it: "Propuesta" },
  { value: "contract", en: "Contract", it: "Contrato" },
  { value: "photo", en: "Photo", it: "Fotos" },
  { value: "other", en: "Other", it: "Otro" },
] as const;
export type FileKindValue = (typeof FILE_KINDS)[number]["value"];

export function kindLabel(kind: string, lang: "en" | "it"): string {
  return (FILE_KINDS.find((k) => k.value === kind) ?? FILE_KINDS[4])[lang];
}

/** A first guess at the type from the file name, so most uploads need no extra tap. */
export function guessKind(name: string, mime?: string): FileKindValue {
  const n = name.toLowerCase();
  if (/quot|preventiv|cotiza|offer|offert|price|prezz|listin/.test(n)) return "quote";
  if (/propos|presentaz|deck|pitch/.test(n)) return "proposal";
  if (/contract|contratt|agreement|accordo|\bnda\b|terms/.test(n)) return "contract";
  if (mime?.startsWith("image/") || /\.(png|jpe?g|webp|heic|gif)$/.test(n)) return "photo";
  return "other";
}

/** Where an upload goes. The storage policy checks the 1st folder is "accounts" and the 3rd is the uploader. */
export function accountFilePath(companyId: string, userId: string, name: string, now = Date.now()): string {
  return `accounts/${companyId}/${userId}/${now}-${safeFileName(name)}`;
}

/** Activities that get their own notes page: meetings, visits and ride-alongs. */
export const MEETING_TYPES = ["meeting", "visit", "ride_along"];
export const isMeetingType = (type: string | null | undefined) => !!type && MEETING_TYPES.includes(type);

/** Room for a 2-hour call's full transcript (about 18,000 words) plus the summary (SQL 30). */
export const MAX_MEETING_NOTES = 250000;

export interface AccountFile {
  id: string;
  name: string;
  kind: string;
  path: string;
  size: number | null;
  mime: string | null;
  activity_id: string | null;
  uploaded_by: string | null;
  uploader: string | null;
  created_at: string;
}

/** A missing table/column means the admin hasn't run database step 19 yet. */
export const needsSetup = (msg?: string | null) => !!msg && /account_files|meeting_notes|schema cache|does not exist|42P01|42703/i.test(msg);
