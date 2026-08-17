import { CSV_HEADERS, toCsvRow, type CapturedLead } from "@shared/lead";

/**
 * A cell that starts with `=` or `@` is a spreadsheet formula, not data. These
 * leads come off paper the user did not write, so a company name printed as
 * `=HYPERLINK(...)` would execute on open. Prefixing with an apostrophe is the
 * standard mitigation.
 *
 * The usual advice also covers `+` and `-`, but a leading `+` is how half the
 * phone numbers in this dataset are printed, and quoting those would corrupt
 * the most common field in the export to defend against a case that does not
 * occur. So `+` is guarded only when it is not a plausible phone number, and
 * `-` — rare as a leading character in lead data — is guarded outright.
 */
function neutralizeFormula(value: string): string {
  if (!value) return value;

  const first = value[0];
  const looksLikePhone = /^\+[\d\s().-]+$/.test(value);

  if (first === "=" || first === "@" || first === "-" || first === "\t" || first === "\r") {
    return `'${value}`;
  }
  if (first === "+" && !looksLikePhone) {
    return `'${value}`;
  }
  return value;
}

function escapeCell(value: string): string {
  const safe = neutralizeFormula(value);
  return /[",\n\r]/.test(safe) || safe !== safe.trim() ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCsv(leads: CapturedLead[]): string {
  const lines = [
    CSV_HEADERS.map(escapeCell).join(","),
    ...leads.map((lead) => toCsvRow(lead).map(escapeCell).join(",")),
  ];
  // CRLF per RFC 4180; the BOM makes Excel read it as UTF-8 rather than latin-1.
  return "﻿" + lines.join("\r\n") + "\r\n";
}

export function downloadCsv(leads: CapturedLead[], filename = defaultFilename()): void {
  const blob = new Blob([toCsv(leads)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);

  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();

  // Revoking immediately can cancel the download in some browsers.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function defaultFilename(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp =
    `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}` +
    `-${pad(now.getHours())}${pad(now.getMinutes())}`;
  return `leads-${stamp}.csv`;
}
