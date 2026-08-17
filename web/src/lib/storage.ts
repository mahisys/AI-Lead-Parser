import { emptyLead } from "@shared/lead";

import type { LeadRow } from "./rows";

/**
 * Leads live in the browser until the user clears them, so a refresh mid-show
 * costs nothing. Only lead data is stored — source images are not, because a
 * handful of photos would blow the ~5 MB localStorage budget on their own.
 */

const STORAGE_KEY = "lead-parser/rows/v1";

export function loadRows(): LeadRow[] {
  let raw: string | null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch {
    return []; // private mode, storage disabled — run in-memory
  }
  if (!raw) return [];

  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(reviveRow).filter((row): row is LeadRow => row !== null);
  } catch {
    return [];
  }
}

export type SaveOutcome = { ok: true } | { ok: false; reason: string };

export function saveRows(rows: LeadRow[]): SaveOutcome {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(rows));
    return { ok: true };
  } catch (error) {
    const quotaExceeded =
      error instanceof DOMException &&
      (error.name === "QuotaExceededError" || error.name === "NS_ERROR_DOM_QUOTA_REACHED");

    return {
      ok: false,
      reason: quotaExceeded
        ? "Browser storage is full, so this list is no longer being saved. Download a CSV and clear " +
          "exported rows to free it up — your current rows are still here until you reload."
        : "Could not save to browser storage. Rows will be lost on reload — download a CSV to keep them.",
    };
  }
}

export function clearStoredRows(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* nothing to clear */
  }
}

/**
 * Stored rows come from an older run of this app, so they are trusted but not
 * guaranteed — a shape change between versions should drop bad rows, not crash
 * the page on load.
 */
function reviveRow(raw: unknown): LeadRow | null {
  if (typeof raw !== "object" || raw === null) return null;
  const obj = raw as Record<string, unknown>;

  const text = (key: string): string => (typeof obj[key] === "string" ? (obj[key] as string) : "");
  const id = text("id");
  if (!id) return null;

  return {
    ...emptyLead(),
    fullName: text("fullName"),
    jobTitle: text("jobTitle"),
    company: text("company"),
    email: text("email"),
    phone: text("phone"),
    website: text("website"),
    address: text("address"),
    boothNumber: text("boothNumber"),
    categories: Array.isArray(obj.categories)
      ? obj.categories.filter((c): c is string => typeof c === "string")
      : [],
    notes: text("notes"),
    confidence:
      obj.confidence === "high" || obj.confidence === "medium" || obj.confidence === "low"
        ? obj.confidence
        : "medium",
    capturedAt: text("capturedAt") || new Date().toISOString(),
    sourceFile: text("sourceFile"),
    sourceKind:
      obj.sourceKind === "business_card" || obj.sourceKind === "directory_page" || obj.sourceKind === "other"
        ? obj.sourceKind
        : "other",
    id,
    selected: obj.selected !== false,
    exportedAt: typeof obj.exportedAt === "string" ? obj.exportedAt : null,
  };
}
