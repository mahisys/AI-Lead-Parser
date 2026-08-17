import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { dedupeKey, emptyLead, type CapturedLead, type SheetStatus } from "@shared/lead";

import { LeadTable, type LeadRow } from "./components/LeadTable";
import { Uploader } from "./components/Uploader";
import { appendLeads, extract, fetchSheetStatus } from "./lib/api";
import { prepareForUpload } from "./lib/image";

type Notice = { kind: "info" | "success" | "error"; text: string } | null;

export function App() {
  const [files, setFiles] = useState<File[]>([]);
  const [rows, setRows] = useState<LeadRow[]>([]);
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [existingKeys, setExistingKeys] = useState<Set<string>>(new Set());
  const [sheet, setSheet] = useState<SheetStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [previewFile, setPreviewFile] = useState<string | null>(null);

  const previewsRef = useRef<Record<string, string>>({});
  previewsRef.current = previews;

  useEffect(() => {
    fetchSheetStatus()
      .then(setSheet)
      .catch((error: Error) => setSheet({ connected: false, error: error.message }));
  }, []);

  // Object URLs live as long as the rows that reference them.
  useEffect(() => {
    return () => {
      for (const url of Object.values(previewsRef.current)) URL.revokeObjectURL(url);
    };
  }, []);

  const selectedRows = useMemo(() => rows.filter((row) => row.selected), [rows]);

  const handleExtract = useCallback(async () => {
    if (files.length === 0) return;
    setBusy(true);
    setNotice({ kind: "info", text: "Reading the pages…" });

    try {
      const prepared = await Promise.all(files.map(prepareForUpload));
      const response = await extract(prepared);

      const nextPreviews: Record<string, string> = { ...previewsRef.current };
      for (const file of prepared) {
        if (file.type.startsWith("image/") && !nextPreviews[file.name]) {
          nextPreviews[file.name] = URL.createObjectURL(file);
        }
      }
      setPreviews(nextPreviews);

      const keys = new Set(response.existingKeys);
      setExistingKeys(keys);

      const newRows: LeadRow[] = [];
      for (const result of response.results) {
        for (const lead of result.leads) {
          const key = dedupeKey(lead);
          newRows.push({
            ...lead,
            id: crypto.randomUUID(),
            sourceFile: result.sourceFile,
            sourceKind: result.sourceKind,
            selected: true,
            isDuplicate: Boolean(key) && keys.has(key),
          });
        }
      }

      setRows((current) => [...current, ...newRows]);
      setFiles([]);

      const pageWarnings = response.results.flatMap((r) =>
        r.warnings.map((w) => `${r.sourceFile}: ${w}`),
      );
      const messages: string[] = [
        `Found ${newRows.length} lead${newRows.length === 1 ? "" : "s"} across ${response.results.length} page${response.results.length === 1 ? "" : "s"}.`,
      ];
      for (const failure of response.errors) messages.push(`${failure.sourceFile}: ${failure.error}`);
      for (const warning of pageWarnings) messages.push(warning);

      setNotice({
        kind: response.errors.length > 0 ? "error" : "success",
        text: messages.join("  •  "),
      });
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(false);
    }
  }, [files]);

  const handleSend = useCallback(async () => {
    if (selectedRows.length === 0) return;
    setSending(true);
    setNotice({ kind: "info", text: "Writing to Google Sheets…" });

    const payload: CapturedLead[] = selectedRows.map((row) => ({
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
      sourceFile: row.sourceFile,
      sourceKind: row.sourceKind,
    }));

    try {
      const result = await appendLeads(payload, skipDuplicates);
      const sentIds = new Set(selectedRows.map((row) => row.id));
      setRows((current) => current.filter((row) => !sentIds.has(row.id)));

      const skipped = result.skippedDuplicates
        ? ` ${result.skippedDuplicates} duplicate${result.skippedDuplicates === 1 ? "" : "s"} skipped.`
        : "";
      setNotice({
        kind: "success",
        text: `Wrote ${result.appended} lead${result.appended === 1 ? "" : "s"} to the sheet.${skipped}`,
      });

      fetchSheetStatus().then(setSheet).catch(() => undefined);
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof Error ? error.message : String(error) });
    } finally {
      setSending(false);
    }
  }, [selectedRows, skipDuplicates]);

  const updateRow = useCallback((id: string, patch: Partial<LeadRow>) => {
    setRows((current) =>
      current.map((row) => {
        if (row.id !== id) return row;
        const next = { ...row, ...patch };
        // Editing an identifying field can change duplicate status.
        if ("email" in patch || "company" in patch || "fullName" in patch) {
          const key = dedupeKey(next);
          next.isDuplicate = Boolean(key) && existingKeys.has(key);
        }
        return next;
      }),
    );
  }, [existingKeys]);

  const removeRow = useCallback((id: string) => {
    setRows((current) => current.filter((row) => row.id !== id));
  }, []);

  const addBlankRow = useCallback(() => {
    setRows((current) => [
      ...current,
      {
        ...emptyLead(),
        id: crypto.randomUUID(),
        sourceFile: "manual entry",
        sourceKind: "other",
        selected: true,
        isDuplicate: false,
      },
    ]);
  }, []);

  const lowConfidenceCount = selectedRows.filter((row) => row.confidence === "low").length;

  return (
    <div className="app">
      <header className="topbar">
        <div>
          <h1>Lead Parser</h1>
          <p className="subtitle">Paper in, Google Sheets out.</p>
        </div>
        <SheetPill status={sheet} />
      </header>

      <main>
        <Uploader files={files} busy={busy} onFilesChange={setFiles} onExtract={handleExtract} />

        {notice && (
          <div className={`notice notice--${notice.kind}`} role="status">
            {notice.text}
            <button type="button" className="notice__close" onClick={() => setNotice(null)} aria-label="Dismiss">
              ×
            </button>
          </div>
        )}

        {rows.length > 0 ? (
          <section className="panel panel--flush">
            <div className="review__header">
              <h2>
                Review <span className="count">{rows.length}</span>
              </h2>
              <div className="review__tools">
                <button type="button" className="linkbutton" onClick={addBlankRow}>
                  add row
                </button>
                <button
                  type="button"
                  className="linkbutton"
                  onClick={() => setRows((c) => c.map((r) => ({ ...r, selected: true })))}
                >
                  select all
                </button>
                <button
                  type="button"
                  className="linkbutton"
                  onClick={() => setRows((c) => c.map((r) => ({ ...r, selected: false })))}
                >
                  select none
                </button>
              </div>
            </div>

            <LeadTable
              rows={rows}
              previews={previews}
              onChange={updateRow}
              onRemove={removeRow}
              onPreview={setPreviewFile}
            />
          </section>
        ) : (
          <p className="empty">
            Nothing to review yet. Upload a stack of business cards or exhibitor directory pages to get started.
          </p>
        )}
      </main>

      {rows.length > 0 && (
        <footer className="actionbar">
          <label className="toggle">
            <input
              type="checkbox"
              checked={skipDuplicates}
              onChange={(event) => setSkipDuplicates(event.target.checked)}
            />
            Skip leads already in the sheet
          </label>

          <div className="actionbar__right">
            {lowConfidenceCount > 0 && (
              <span className="warnpill">
                {lowConfidenceCount} low-confidence row{lowConfidenceCount === 1 ? "" : "s"} selected
              </span>
            )}
            <button
              type="button"
              className="button"
              disabled={sending || selectedRows.length === 0 || !sheet?.connected}
              onClick={handleSend}
              title={sheet?.connected ? undefined : "Connect a Google Sheet first"}
            >
              {sending ? "Sending…" : `Send ${selectedRows.length} to Sheets`}
            </button>
          </div>
        </footer>
      )}

      {previewFile && previews[previewFile] && (
        <div className="lightbox" role="dialog" aria-label={previewFile} onClick={() => setPreviewFile(null)}>
          <img src={previews[previewFile]} alt={previewFile} />
        </div>
      )}
    </div>
  );
}

function SheetPill({ status }: { status: SheetStatus | null }) {
  if (!status) return <span className="pill pill--idle">checking sheet…</span>;

  if (!status.connected) {
    return (
      <span className="pill pill--bad" title={status.error}>
        sheet not connected
      </span>
    );
  }

  return (
    <span className="pill pill--good" title={`${status.spreadsheetTitle} → ${status.tabName}`}>
      {status.spreadsheetTitle ?? "sheet"} · {status.dataRowCount ?? 0} rows
    </span>
  );
}
