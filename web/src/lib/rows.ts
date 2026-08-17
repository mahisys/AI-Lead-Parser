import { dedupeKey, type CapturedLead, type Lead, type SourceKind } from "@shared/lead";

/** A captured lead plus the review-table state that never leaves the browser. */
export interface LeadRow extends CapturedLead {
  id: string;
  selected: boolean;
  /** Set the first time this row was included in a CSV download. */
  exportedAt: string | null;
}

/**
 * Ids of rows whose dedupe key already appeared earlier in the list. Derived on
 * every render rather than stored, so editing an email re-evaluates the flag
 * for that row and for anything that was matching it.
 */
export function findDuplicateIds(rows: LeadRow[]): Set<string> {
  const seen = new Set<string>();
  const duplicates = new Set<string>();

  for (const row of rows) {
    const key = dedupeKey(row);
    if (!key) continue;
    if (seen.has(key)) duplicates.add(row.id);
    else seen.add(key);
  }
  return duplicates;
}

export function makeRow(
  lead: Lead,
  source: { sourceFile: string; sourceKind: SourceKind },
): LeadRow {
  return {
    ...lead,
    capturedAt: new Date().toISOString(),
    sourceFile: source.sourceFile,
    sourceKind: source.sourceKind,
    id: crypto.randomUUID(),
    selected: true,
    exportedAt: null,
  };
}

export function toCapturedLead(row: LeadRow): CapturedLead {
  return {
    capturedAt: row.capturedAt,
    sourceFile: row.sourceFile,
    sourceKind: row.sourceKind,
    fullName: row.fullName,
    jobTitle: row.jobTitle,
    company: row.company,
    email: row.email,
    phone: row.phone,
    website: row.website,
    address: row.address,
    boothNumber: row.boothNumber,
    categories: row.categories,
    notes: row.notes,
    confidence: row.confidence,
  };
}
