import { useCallback, useRef, useState } from "react";

import { formatBytes } from "../lib/image";

interface UploaderProps {
  files: File[];
  busy: boolean;
  onFilesChange: (files: File[]) => void;
  onExtract: () => void;
}

const ACCEPT = "image/jpeg,image/png,image/gif,image/webp,application/pdf";

export function Uploader({ files, busy, onFilesChange, onExtract }: UploaderProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const addFiles = useCallback(
    (incoming: FileList | null) => {
      if (!incoming || incoming.length === 0) return;
      const next = [...files];
      for (const file of Array.from(incoming)) {
        const duplicate = next.some(
          (f) => f.name === file.name && f.size === file.size && f.lastModified === file.lastModified,
        );
        if (!duplicate) next.push(file);
      }
      onFilesChange(next);
    },
    [files, onFilesChange],
  );

  return (
    <section className="panel">
      <div
        className={`dropzone${dragging ? " dropzone--active" : ""}`}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          addFiles(event.dataTransfer.files);
        }}
        onClick={() => inputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") inputRef.current?.click();
        }}
      >
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT}
          multiple
          capture="environment"
          hidden
          onChange={(event) => {
            addFiles(event.target.files);
            event.target.value = "";
          }}
        />
        <p className="dropzone__title">Drop cards and directory pages here</p>
        <p className="dropzone__hint">
          or tap to take a photo &middot; JPEG, PNG, WebP, GIF, PDF
        </p>
      </div>

      {files.length > 0 && (
        <ul className="filelist">
          {files.map((file, index) => (
            <li key={`${file.name}-${file.lastModified}-${index}`} className="filelist__item">
              <span className="filelist__name" title={file.name}>
                {file.name}
              </span>
              <span className="filelist__size">{formatBytes(file.size)}</span>
              <button
                type="button"
                className="linkbutton"
                disabled={busy}
                onClick={() => onFilesChange(files.filter((_, i) => i !== index))}
                aria-label={`Remove ${file.name}`}
              >
                remove
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="panel__actions">
        <button type="button" className="button" disabled={busy || files.length === 0} onClick={onExtract}>
          {busy ? "Reading…" : `Extract leads${files.length ? ` from ${files.length}` : ""}`}
        </button>
        {files.length > 0 && !busy && (
          <button type="button" className="linkbutton" onClick={() => onFilesChange([])}>
            clear
          </button>
        )}
      </div>
    </section>
  );
}
