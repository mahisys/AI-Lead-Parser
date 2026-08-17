import type { Confidence, Lead } from "@shared/lead";

import type { LeadRow } from "../lib/rows";

interface LeadTableProps {
  rows: LeadRow[];
  duplicateIds: Set<string>;
  previews: Record<string, string>;
  onChange: (id: string, patch: Partial<LeadRow>) => void;
  onRemove: (id: string) => void;
  onPreview: (sourceFile: string) => void;
}

const FIELDS: Array<{ key: keyof Lead; label: string; wide?: boolean }> = [
  { key: "fullName", label: "Name" },
  { key: "jobTitle", label: "Title" },
  { key: "company", label: "Company" },
  { key: "email", label: "Email" },
  { key: "phone", label: "Phone" },
  { key: "website", label: "Website" },
  { key: "boothNumber", label: "Booth" },
  { key: "address", label: "Address", wide: true },
  { key: "notes", label: "Notes", wide: true },
];

export function LeadTable({
  rows,
  duplicateIds,
  previews,
  onChange,
  onRemove,
  onPreview,
}: LeadTableProps) {
  return (
    <div className="tablewrap">
      <table className="leadtable">
        <thead>
          <tr>
            <th className="col-check">
              <span className="visually-hidden">Include</span>
            </th>
            <th className="col-flag">Flags</th>
            {FIELDS.map((field) => (
              <th key={field.key} className={field.wide ? "col-wide" : undefined}>
                {field.label}
              </th>
            ))}
            <th>Tags</th>
            <th className="col-source">Source</th>
            <th className="col-actions">
              <span className="visually-hidden">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className={row.selected ? undefined : "row--excluded"}>
              <td className="col-check">
                <input
                  type="checkbox"
                  checked={row.selected}
                  onChange={(event) => onChange(row.id, { selected: event.target.checked })}
                  aria-label={`Include ${row.fullName || row.company || "lead"} in the export`}
                />
              </td>

              <td className="col-flag">
                <ConfidenceBadge
                  value={row.confidence}
                  onChange={(confidence) => onChange(row.id, { confidence })}
                />
                {duplicateIds.has(row.id) && (
                  <span className="badge badge--dupe" title="An earlier row in this list matches this lead">
                    dupe
                  </span>
                )}
                {row.exportedAt && (
                  <span
                    className="badge badge--exported"
                    title={`Included in a CSV download on ${new Date(row.exportedAt).toLocaleString()}`}
                  >
                    exported
                  </span>
                )}
              </td>

              {FIELDS.map((field) => (
                <td key={field.key} className={field.wide ? "col-wide" : undefined}>
                  <input
                    className="cell"
                    value={row[field.key] as string}
                    placeholder="—"
                    onChange={(event) =>
                      onChange(row.id, { [field.key]: event.target.value } as Partial<LeadRow>)
                    }
                  />
                </td>
              ))}

              <td>
                <input
                  className="cell"
                  value={row.categories.join(", ")}
                  placeholder="—"
                  onChange={(event) =>
                    onChange(row.id, {
                      categories: event.target.value
                        .split(",")
                        .map((c) => c.trim())
                        .filter(Boolean),
                    })
                  }
                />
              </td>

              <td className="col-source">
                {previews[row.sourceFile] ? (
                  <button
                    type="button"
                    className="thumb"
                    onClick={() => onPreview(row.sourceFile)}
                    title={row.sourceFile}
                  >
                    <img src={previews[row.sourceFile]} alt="" />
                  </button>
                ) : (
                  <span className="col-source__name" title={row.sourceFile}>
                    {row.sourceFile}
                  </span>
                )}
              </td>

              <td className="col-actions">
                <button
                  type="button"
                  className="linkbutton"
                  onClick={() => onRemove(row.id)}
                  aria-label="Delete row"
                >
                  delete
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ConfidenceBadge({
  value,
  onChange,
}: {
  value: Confidence;
  onChange: (value: Confidence) => void;
}) {
  return (
    <select
      className={`badge badge--${value}`}
      value={value}
      onChange={(event) => onChange(event.target.value as Confidence)}
      title="Extraction confidence"
      aria-label="Extraction confidence"
    >
      <option value="high">high</option>
      <option value="medium">med</option>
      <option value="low">low</option>
    </select>
  );
}
