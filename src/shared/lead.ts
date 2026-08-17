/**
 * The lead shape shared by the extraction backend, the review UI, and the
 * Google Sheets writer. Field order here is the column order in the sheet.
 */

export type Confidence = "high" | "medium" | "low";

export type SourceKind = "business_card" | "directory_page" | "other";

export interface Lead {
  fullName: string;
  jobTitle: string;
  company: string;
  email: string;
  phone: string;
  website: string;
  address: string;
  boothNumber: string;
  categories: string[];
  notes: string;
  confidence: Confidence;
}

/** A lead plus the provenance the UI and the sheet care about. */
export interface CapturedLead extends Lead {
  sourceFile: string;
  sourceKind: SourceKind;
}

/** One uploaded image or PDF, after extraction. */
export interface ExtractionResult {
  sourceFile: string;
  sourceKind: SourceKind;
  pageSummary: string;
  warnings: string[];
  leads: Lead[];
  usage: {
    inputTokens: number;
    outputTokens: number;
  };
}

export interface ExtractionError {
  sourceFile: string;
  error: string;
}

export interface ExtractResponse {
  model: string;
  results: ExtractionResult[];
  errors: ExtractionError[];
  /** Dedupe keys already present in the sheet, so the UI can flag repeats. */
  existingKeys: string[];
}

export interface SheetStatus {
  connected: boolean;
  spreadsheetTitle?: string;
  spreadsheetId?: string;
  tabName?: string;
  dataRowCount?: number;
  serviceAccountEmail?: string;
  error?: string;
}

export interface AppendResponse {
  appended: number;
  skippedDuplicates: number;
  updatedRange: string | null;
}

/** Columns written to the sheet, in order. */
export const SHEET_HEADERS = [
  "Captured At",
  "Source File",
  "Source Kind",
  "Full Name",
  "Job Title",
  "Company",
  "Email",
  "Phone",
  "Website",
  "Booth",
  "Address",
  "Categories",
  "Notes",
  "Confidence",
] as const;

export function emptyLead(): Lead {
  return {
    fullName: "",
    jobTitle: "",
    company: "",
    email: "",
    phone: "",
    website: "",
    address: "",
    boothNumber: "",
    categories: [],
    notes: "",
    confidence: "high",
  };
}

/**
 * Dedupe key for a lead. Email wins when present because it is the only field
 * that is reliably unique; otherwise fall back to company + person.
 * Returns "" when there is not enough information to compare on.
 */
export function dedupeKey(lead: Pick<Lead, "email" | "company" | "fullName">): string {
  const email = lead.email.trim().toLowerCase();
  if (email) return `email:${email}`;

  const company = normalizeLoose(lead.company);
  const person = normalizeLoose(lead.fullName);
  if (company && person) return `name:${company}|${person}`;
  if (company) return `company:${company}`;
  return "";
}

function normalizeLoose(value: string): string {
  return value
    .toLowerCase()
    .replace(/[.,''`"()]/g, "")
    .replace(/\b(inc|llc|ltd|limited|gmbh|corp|corporation|co|company|sa|srl|bv|nv|plc|pvt)\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
