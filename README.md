# Lead Parser

Photograph the paper you collect at a trade show — business cards and printed
exhibitor directory pages — and get a clean CSV of leads.

The flow is deliberately three steps, because the middle one matters:

1. **Capture.** Drop in photos or PDF scans, from a phone or a desktop.
2. **Review.** Every extracted lead lands in an editable table next to the
   image it came from, with a confidence badge and a duplicate flag.
3. **Export.** Download the rows you want as a CSV.

A business card yields one lead. A directory page yields one lead per exhibitor
listing — booth numbers and stand categories included.

Leads accumulate in the app and survive a refresh, so you can work through a
show over several sessions and export once at the end.

## Setup

```sh
npm install
cp .env.example .env      # put your Anthropic API key in it
npm run dev               # UI on http://localhost:5173, API on :3000
```

That is the whole setup. Extraction runs on `claude-opus-5` by default;
override with `ANTHROPIC_MODEL` if you need to.

For a single-origin production run:

```sh
npm run build && npm start   # everything on http://localhost:3000
```

## Where the data lives

Nothing is stored server-side. Uploaded images exist in memory for the length of
one request and are never written to disk; the extracted leads come straight
back in the response.

From there they live in your browser's local storage, saved on every edit, and
stay until you clear them. Two consequences worth knowing:

- **They are tied to that browser on that device.** A different laptop, or a
  cleared browser profile, means an empty list. The CSV is the thing you keep.
- **Source thumbnails do not survive a refresh.** A handful of photos would
  exhaust the ~5 MB storage budget on their own, so only lead data is saved.
  After a reload the source column shows filenames instead of thumbnails.

If storage fills up or is unavailable (private browsing, for instance), the app
says so plainly and keeps working in memory for that session.

## How extraction works

Each uploaded page is sent to Claude as one request with a JSON Schema attached
via `output_config.format`, so the response is guaranteed to match the lead
contract rather than being coaxed into JSON by prompt text. Pages are processed
concurrently — a stack of twelve directory pages does not go through one at a
time.

The extraction prompt is built around one rule: **transcribe, never infer.** The
model is told not to construct an email from a name plus a company domain, not
to expand abbreviations, and not to fill in a country because a booth is in one.
A field it cannot read comes back empty, and a reading it is unsure of comes
back marked `low` confidence with the specific doubt recorded in the notes
column. An empty result on an unreadable page is a correct result; a plausible
fabrication is a poisoned CRM record.

Images are downscaled in the browser to 2576px on the long edge before upload —
that is the resolution ceiling the model reads at, so this costs nothing in
accuracy while cutting upload time and token spend on 4000px phone photos. PDFs
are sent through untouched.

## Duplicates

Expo directories overlap heavily with the cards you collect at the same show, so
any lead matching an earlier row in your list gets a `dupe` badge. The first
occurrence is never flagged — only the repeat — and the flag is advisory:
uncheck the row if you agree, keep it if the match is coincidental.

Matching is by email when one is present, since that is the only reliably unique
field. Otherwise it falls back to company + person name, normalized for case,
punctuation, and corporate suffixes (`Acme, Inc.` matches `ACME Inc`). A name
with no company attached is never treated as a duplicate — two different people
can share a name.

## The CSV

Columns: `Captured At`, `Source File`, `Source Kind`, `Full Name`, `Job Title`,
`Company`, `Email`, `Phone`, `Website`, `Booth`, `Address`, `Categories`,
`Notes`, `Confidence`.

`Source File` and `Source Kind` are kept deliberately — when a row looks wrong
three weeks later, they tell you which photo to go back to.

The file is RFC 4180 with a UTF-8 BOM, so Excel opens it with accents intact.
Downloaded rows are marked `exported` and deselected rather than deleted, so a
second download does not repeat them and nothing disappears before you mean it
to. Clear them with *clear exported* once they are safely in your CRM.

Cells beginning `=` or `@` are prefixed with an apostrophe so a company name
printed as `=HYPERLINK(...)` cannot execute when the file is opened. Phone
numbers beginning `+` are deliberately left alone — quoting those would corrupt
the most common field in the export to defend against a case that does not
occur.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | — | Required for extraction |
| `ANTHROPIC_MODEL` | `claude-opus-5` | Extraction model |
| `EXTRACTION_EFFORT` | `medium` | `low`–`max`; raise for dense or degraded pages |
| `PORT` | `3000` | API port |
| `MAX_FILES_PER_REQUEST` | `12` | Upload batch cap |
| `MAX_FILE_BYTES` | `20971520` | Per-file cap (20 MB) |

## Known limits

- A single page whose listings exceed one 16k-token response is rejected with a
  message telling you to split it, rather than being silently truncated.
- Reading a directory page costs real tokens. `EXTRACTION_EFFORT=low` is
  noticeably cheaper and is usually fine for crisp printed directories; raise it
  for handwriting or poor photos.
- The list is per-browser, with no sync between devices or people. If several
  people are capturing at one show, each exports their own CSV and you merge
  them afterwards.
