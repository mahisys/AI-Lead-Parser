import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { emptyLead } from "@shared/lead";

import { LeadTable } from "./components/LeadTable";
import { Login } from "./components/Login";
import { Uploader } from "./components/Uploader";
import { UnauthorizedError, currentUser, extract, logout } from "./lib/api";
import { mapWithConcurrency } from "./lib/concurrency";
import { downloadCsv } from "./lib/csv";
import { prepareForUpload } from "./lib/image";
import { findDuplicateIds, makeRow, toCapturedLead, type LeadRow } from "./lib/rows";
import { clearStoredRows, loadRows, saveRows } from "./lib/storage";

type Notice = { kind: "info" | "success" | "error"; text: string } | null;

type Auth = { state: "checking" } | { state: "out" } | { state: "in"; username: string };

export function App() {
  const [auth, setAuth] = useState<Auth>({ state: "checking" });
  const [files, setFiles] = useState<File[]>([]);
  const [rows, setRows] = useState<LeadRow[]>(() => loadRows());
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [storageWarning, setStorageWarning] = useState<string | null>(null);
  const [previewFile, setPreviewFile] = useState<string | null>(null);

  const previewsRef = useRef<Record<string, string>>({});
  previewsRef.current = previews;

  // A session may already exist from a previous visit — ask the server rather
  // than trusting anything held in the page.
  useEffect(() => {
    currentUser()
      .then((username) => setAuth(username ? { state: "in", username } : { state: "out" }))
      .catch(() => setAuth({ state: "out" }));
  }, []);

  // Every edit is written straight back to storage — there is no save button,
  // and a refresh mid-show should cost nothing.
  useEffect(() => {
    const outcome = saveRows(rows);
    setStorageWarning(outcome.ok ? null : outcome.reason);
  }, [rows]);

  // Object URLs are only valid for this page load; they are freed on unmount.
  useEffect(() => {
    return () => {
      for (const url of Object.values(previewsRef.current)) URL.revokeObjectURL(url);
    };
  }, []);

  const duplicateIds = useMemo(() => findDuplicateIds(rows), [rows]);
  const selectedRows = useMemo(() => rows.filter((row) => row.selected), [rows]);
  const exportedCount = useMemo(() => rows.filter((row) => row.exportedAt).length, [rows]);

  const handleExtract = useCallback(async () => {
    if (files.length === 0) return;
    setBusy(true);
    setNotice(null);

    let prepared: File[];
    try {
      prepared = await Promise.all(files.map(prepareForUpload));
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof Error ? error.message : String(error) });
      setBusy(false);
      return;
    }

    // Thumbnails go up front so rows have something to point at as they land.
    const nextPreviews = { ...previewsRef.current };
    for (const file of prepared) {
      if (file.type.startsWith("image/") && !nextPreviews[file.name]) {
        nextPreviews[file.name] = URL.createObjectURL(file);
      }
    }
    setPreviews(nextPreviews);

    setProgress({ done: 0, total: prepared.length });

    const failures: string[] = [];
    const warnings: string[] = [];
    let found = 0;
    let sessionLost = false;

    // One request per page rather than one for the whole batch. A single page
    // finishes well inside any platform's request timeout, a slow page cannot
    // hold up the rest, and rows appear as each page is read instead of after
    // the slowest one.
    await mapWithConcurrency(prepared, 3, async (file) => {
      if (sessionLost) return;

      try {
        const response = await extract([file]);

        const newRows = response.results.flatMap((result) =>
          result.leads.map((lead) =>
            makeRow(lead, { sourceFile: result.sourceFile, sourceKind: result.sourceKind }),
          ),
        );
        found += newRows.length;
        if (newRows.length > 0) setRows((current) => [...current, ...newRows]);

        for (const result of response.results) {
          for (const warning of result.warnings) warnings.push(`${result.sourceFile}: ${warning}`);
        }
        for (const failure of response.errors) failures.push(`${failure.sourceFile}: ${failure.error}`);
      } catch (error) {
        if (error instanceof UnauthorizedError) {
          sessionLost = true;
        } else {
          failures.push(`${file.name}: ${error instanceof Error ? error.message : String(error)}`);
        }
      } finally {
        setProgress((current) => (current ? { ...current, done: current.done + 1 } : current));
      }
    });

    setProgress(null);
    setBusy(false);

    if (sessionLost) {
      setAuth({ state: "out" });
      setNotice({
        kind: "error",
        text: "Your session expired. Sign in again — your leads are still here.",
      });
      return;
    }

    // Only clear the queue of pages that were actually read.
    setFiles([]);

    const messages = [
      `Found ${found} lead${found === 1 ? "" : "s"} across ` +
        `${prepared.length} page${prepared.length === 1 ? "" : "s"}.`,
      ...failures,
      ...warnings,
    ];
    setNotice({ kind: failures.length > 0 ? "error" : "success", text: messages.join("  •  ") });
  }, [files]);

  const handleSignOut = useCallback(async () => {
    const unexported = rows.filter((row) => !row.exportedAt).length;
    if (
      unexported > 0 &&
      !window.confirm(
        `${unexported} lead${unexported === 1 ? " has" : "s have"} not been downloaded yet. ` +
          `They stay saved in this browser, but sign out anyway?`,
      )
    ) {
      return;
    }

    await logout();
    setAuth({ state: "out" });
  }, [rows]);

  const handleDownload = useCallback(() => {
    if (selectedRows.length === 0) return;

    downloadCsv(selectedRows.map(toCapturedLead));

    // Rows stay in the list — the user clears them when they are ready — but
    // they are marked and deselected so the next download does not repeat them.
    const stamp = new Date().toISOString();
    const exportedIds = new Set(selectedRows.map((row) => row.id));
    setRows((current) =>
      current.map((row) =>
        exportedIds.has(row.id)
          ? { ...row, selected: false, exportedAt: row.exportedAt ?? stamp }
          : row,
      ),
    );

    setNotice({
      kind: "success",
      text: `Downloaded ${selectedRows.length} lead${selectedRows.length === 1 ? "" : "s"} as CSV. They stay in the list until you clear them.`,
    });
  }, [selectedRows]);

  const updateRow = useCallback((id: string, patch: Partial<LeadRow>) => {
    setRows((current) => current.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  }, []);

  const removeRow = useCallback((id: string) => {
    setRows((current) => current.filter((row) => row.id !== id));
  }, []);

  const addBlankRow = useCallback(() => {
    setRows((current) => [
      ...current,
      makeRow(emptyLead(), { sourceFile: "manual entry", sourceKind: "other" }),
    ]);
  }, []);

  const clearExported = useCallback(() => {
    setRows((current) => current.filter((row) => !row.exportedAt));
    setNotice({ kind: "info", text: "Cleared the rows you had already downloaded." });
  }, []);

  const clearAll = useCallback(() => {
    const message =
      `Delete all ${rows.length} lead${rows.length === 1 ? "" : "s"}? ` +
      `This cannot be undone — download a CSV first if you still need them.`;
    if (!window.confirm(message)) return;

    setRows([]);
    clearStoredRows();
    setNotice({ kind: "info", text: "Cleared the list." });
  }, [rows.length]);

  const lowConfidenceCount = selectedRows.filter((row) => row.confidence === "low").length;

  if (auth.state === "checking") {
    return <div className="booting">Loading…</div>;
  }

  if (auth.state === "out") {
    return <Login onSignedIn={(username) => setAuth({ state: "in", username })} />;
  }

  return (
    <div className="app">
      <header className="topbar">
        <div>
          <h1>Lead Parser</h1>
          <p className="subtitle">Paper in, CSV out.</p>
        </div>
        <div className="topbar__right">
          <span className="pill pill--good">
            {rows.length === 0
              ? "no leads saved"
              : `${rows.length} lead${rows.length === 1 ? "" : "s"} saved on this device`}
          </span>
          <span className="topbar__user">
            {auth.username}
            <button type="button" className="linkbutton" onClick={handleSignOut}>
              sign out
            </button>
          </span>
        </div>
      </header>

      <main>
        <Uploader
          files={files}
          busy={busy}
          progress={progress}
          onFilesChange={setFiles}
          onExtract={handleExtract}
        />

        {storageWarning && (
          <div className="notice notice--error" role="alert">
            {storageWarning}
          </div>
        )}

        {notice && (
          <div className={`notice notice--${notice.kind}`} role="status">
            {notice.text}
            <button
              type="button"
              className="notice__close"
              onClick={() => setNotice(null)}
              aria-label="Dismiss"
            >
              ×
            </button>
          </div>
        )}

        {rows.length > 0 ? (
          <section className="panel panel--flush">
            <div className="review__header">
              <h2>
                Leads <span className="count">{rows.length}</span>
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
                {exportedCount > 0 && (
                  <button type="button" className="linkbutton" onClick={clearExported}>
                    clear {exportedCount} exported
                  </button>
                )}
                <button type="button" className="linkbutton linkbutton--danger" onClick={clearAll}>
                  clear all
                </button>
              </div>
            </div>

            <LeadTable
              rows={rows}
              duplicateIds={duplicateIds}
              previews={previews}
              onChange={updateRow}
              onRemove={removeRow}
              onPreview={setPreviewFile}
            />
          </section>
        ) : (
          <p className="empty">
            Nothing here yet. Upload a stack of business cards or exhibitor directory pages to get started —
            leads stay on this device until you clear them.
          </p>
        )}
      </main>

      {rows.length > 0 && (
        <footer className="actionbar">
          <span className="actionbar__status">
            {selectedRows.length} of {rows.length} selected
            {duplicateIds.size > 0 && ` · ${duplicateIds.size} flagged as duplicates`}
          </span>

          <div className="actionbar__right">
            {lowConfidenceCount > 0 && (
              <span className="warnpill">
                {lowConfidenceCount} low-confidence row{lowConfidenceCount === 1 ? "" : "s"} selected
              </span>
            )}
            <button
              type="button"
              className="button"
              disabled={selectedRows.length === 0}
              onClick={handleDownload}
            >
              Download {selectedRows.length} as CSV
            </button>
          </div>
        </footer>
      )}

      {previewFile && previews[previewFile] && (
        <div
          className="lightbox"
          role="dialog"
          aria-label={previewFile}
          onClick={() => setPreviewFile(null)}
        >
          <img src={previews[previewFile]} alt={previewFile} />
        </div>
      )}
    </div>
  );
}
