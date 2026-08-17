import type { AppendResponse, CapturedLead, ExtractResponse, SheetStatus } from "@shared/lead";

async function jsonOrThrow<T>(response: Response): Promise<T> {
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      payload && typeof payload === "object" && "error" in payload
        ? String((payload as { error: unknown }).error)
        : `Request failed (${response.status})`;
    throw new Error(message);
  }
  return payload as T;
}

export async function fetchSheetStatus(): Promise<SheetStatus> {
  return jsonOrThrow<SheetStatus>(await fetch("/api/sheets/status"));
}

export async function extract(files: File[]): Promise<ExtractResponse> {
  const form = new FormData();
  for (const file of files) form.append("files", file, file.name);
  return jsonOrThrow<ExtractResponse>(
    await fetch("/api/extract", { method: "POST", body: form }),
  );
}

export async function appendLeads(
  leads: CapturedLead[],
  skipDuplicates: boolean,
): Promise<AppendResponse> {
  return jsonOrThrow<AppendResponse>(
    await fetch("/api/leads/append", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ leads, skipDuplicates }),
    }),
  );
}
