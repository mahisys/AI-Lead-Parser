import { readFileSync } from "node:fs";

import { google, type sheets_v4 } from "googleapis";

import { config } from "./config.js";
import { SHEET_HEADERS, dedupeKey, type CapturedLead, type SheetStatus } from "../shared/lead.js";

const SCOPES = ["https://www.googleapis.com/auth/spreadsheets"];

interface Credentials {
  client_email: string;
  private_key: string;
}

let cached: { client: sheets_v4.Sheets; email: string } | null = null;

function loadCredentials(): Credentials {
  const raw = config.googleKeyJson
    ? config.googleKeyJson
    : config.googleKeyFile
      ? readFileSync(config.googleKeyFile, "utf8")
      : null;

  if (!raw) {
    throw new Error(
      "No Google service account credentials. Set GOOGLE_SERVICE_ACCOUNT_KEY_FILE to the path of " +
        "the downloaded JSON key, or GOOGLE_SERVICE_ACCOUNT_JSON to its contents.",
    );
  }

  let parsed: Partial<Credentials>;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("Google service account credentials are not valid JSON.");
  }

  if (!parsed.client_email || !parsed.private_key) {
    throw new Error("Service account JSON is missing client_email or private_key.");
  }

  return {
    client_email: parsed.client_email,
    // Key files pasted into a .env arrive with literal \n sequences.
    private_key: parsed.private_key.replace(/\\n/g, "\n"),
  };
}

function getClient(): { client: sheets_v4.Sheets; email: string } {
  if (cached) return cached;

  const creds = loadCredentials();
  const auth = new google.auth.JWT({
    email: creds.client_email,
    key: creds.private_key,
    scopes: SCOPES,
  });

  cached = { client: google.sheets({ version: "v4", auth }), email: creds.client_email };
  return cached;
}

function requireSheetId(): string {
  if (!config.sheetId) {
    throw new Error("GOOGLE_SHEET_ID is not set.");
  }
  return config.sheetId;
}

/** Verifies credentials and access, and reports what the tool can see. */
export async function getSheetStatus(): Promise<SheetStatus> {
  try {
    const { client, email } = getClient();
    const spreadsheetId = requireSheetId();

    const meta = await client.spreadsheets.get({ spreadsheetId, fields: "properties.title,sheets.properties.title" });
    const tabs = (meta.data.sheets ?? []).map((s) => s.properties?.title).filter(Boolean) as string[];

    if (!tabs.includes(config.sheetTab)) {
      return {
        connected: false,
        serviceAccountEmail: email,
        spreadsheetId,
        spreadsheetTitle: meta.data.properties?.title ?? undefined,
        error:
          `The spreadsheet has no tab named "${config.sheetTab}". ` +
          `Tabs found: ${tabs.join(", ") || "(none)"}. Create it, or set GOOGLE_SHEET_TAB.`,
      };
    }

    const rows = await readAllRows(client, spreadsheetId);

    return {
      connected: true,
      serviceAccountEmail: email,
      spreadsheetId,
      spreadsheetTitle: meta.data.properties?.title ?? undefined,
      tabName: config.sheetTab,
      dataRowCount: Math.max(0, rows.length - 1),
    };
  } catch (error) {
    return { connected: false, error: describeSheetError(error) };
  }
}

async function readAllRows(client: sheets_v4.Sheets, spreadsheetId: string): Promise<string[][]> {
  const response = await client.spreadsheets.values.get({
    spreadsheetId,
    range: `${config.sheetTab}!A:N`,
    majorDimension: "ROWS",
  });
  return (response.data.values ?? []) as string[][];
}

/**
 * Dedupe keys for everything already in the sheet, so the UI can flag a lead
 * the team already has before anyone writes it a second time.
 */
export async function getExistingKeys(): Promise<string[]> {
  const { client } = getClient();
  const rows = await readAllRows(client, requireSheetId());
  if (rows.length <= 1) return [];

  const keys = new Set<string>();
  // Column order matches SHEET_HEADERS: name=3, company=5, email=6.
  for (const row of rows.slice(1)) {
    const key = dedupeKey({
      fullName: row[3] ?? "",
      company: row[5] ?? "",
      email: row[6] ?? "",
    });
    if (key) keys.add(key);
  }
  return [...keys];
}

async function ensureHeaderRow(client: sheets_v4.Sheets, spreadsheetId: string): Promise<void> {
  const existing = await client.spreadsheets.values.get({
    spreadsheetId,
    range: `${config.sheetTab}!A1:N1`,
  });

  const firstRow = existing.data.values?.[0] ?? [];
  if (firstRow.length > 0) return;

  await client.spreadsheets.values.update({
    spreadsheetId,
    range: `${config.sheetTab}!A1`,
    valueInputOption: "RAW",
    requestBody: { values: [[...SHEET_HEADERS]] },
  });
}

export interface AppendOptions {
  skipDuplicates: boolean;
}

export async function appendLeads(
  leads: CapturedLead[],
  options: AppendOptions,
): Promise<{ appended: number; skippedDuplicates: number; updatedRange: string | null }> {
  const { client } = getClient();
  const spreadsheetId = requireSheetId();

  await ensureHeaderRow(client, spreadsheetId);

  let toWrite = leads;
  let skippedDuplicates = 0;

  if (options.skipDuplicates) {
    const existing = new Set(await getExistingKeys());
    const seenThisBatch = new Set<string>();
    toWrite = leads.filter((lead) => {
      const key = dedupeKey(lead);
      if (!key) return true;
      if (existing.has(key) || seenThisBatch.has(key)) {
        skippedDuplicates += 1;
        return false;
      }
      seenThisBatch.add(key);
      return true;
    });
  }

  if (toWrite.length === 0) {
    return { appended: 0, skippedDuplicates, updatedRange: null };
  }

  const capturedAt = new Date().toISOString();
  const values = toWrite.map((lead) => [
    capturedAt,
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
  ]);

  const response = await client.spreadsheets.values.append({
    spreadsheetId,
    range: `${config.sheetTab}!A:N`,
    valueInputOption: "RAW",
    insertDataOption: "INSERT_ROWS",
    requestBody: { values },
  });

  return {
    appended: toWrite.length,
    skippedDuplicates,
    updatedRange: response.data.updates?.updatedRange ?? null,
  };
}

export function describeSheetError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);

  if (message.includes("The caller does not have permission")) {
    let email = "the service account";
    try {
      email = getClient().email;
    } catch {
      /* fall through with the generic wording */
    }
    return (
      `Google denied access to the spreadsheet. Share it with ${email} ` +
      `and give that account Editor access.`
    );
  }
  if (message.includes("Requested entity was not found")) {
    return "No spreadsheet with that ID. Check GOOGLE_SHEET_ID — it is the long id in the sheet's URL.";
  }
  if (message.includes("invalid_grant")) {
    return "The service account key was rejected. It may be revoked, or the system clock may be out of sync.";
  }
  return message;
}
