/**
 * The lead shape shared by the extraction backend and the review UI.
 * Field order in CSV_HEADERS is the column order of the exported CSV.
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

/** A lead plus the provenance worth keeping once it leaves the page it came from. */
export interface CapturedLead extends Lead {
  capturedAt: string;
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
}

/** CSV columns, in order. */
export const CSV_HEADERS = [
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

export function toCsvRow(lead: CapturedLead): string[] {
  return [
    lead.capturedAt,
    lead.sourceFile,
    lead.sourceKind,
    lead.fullName,
    lead.jobTitle,
    lead.company,
    lead.email,
    lead.phone,
    lead.website,
    lead.boothNumber,
    lead.address,
    lead.categories.join(", "),
    lead.notes,
    lead.confidence,
  ];
}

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
 * Returns "" when there is not enough information to compare on — a bare name
 * is never a match, since two people can share one.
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
