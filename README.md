# Lead Parser

Photograph the paper you collect at a trade show — business cards and printed
exhibitor directory pages — and get structured lead rows in a Google Sheet.

The flow is deliberately three steps, because the middle one matters:

1. **Capture.** Drop in photos or PDF scans, from a phone or a desktop.
2. **Review.** Every extracted lead lands in an editable table next to the
   image it came from, with a confidence badge and a duplicate flag. Nothing
   reaches the sheet until a human has looked at it.
3. **Log.** Selected rows are appended to your sheet.

A business card yields one lead. A directory page yields one lead per exhibitor
listing — booth numbers and stand categories included.

## Setup

### 1. Install

```sh
npm install
cp .env.example .env
```

### 2. Anthropic API key

Put your key in `.env` as `ANTHROPIC_API_KEY`. Extraction runs on
`claude-opus-5` by default; override with `ANTHROPIC_MODEL` if you need to.

### 3. Google Sheets service account

The app writes as a service account, so there is no login flow — you share the
sheet with a robot and it appends rows.

1. In the [Google Cloud Console](https://console.cloud.google.com/), create (or
   pick) a project and enable the **Google Sheets API**.
2. Create a **service account**, then under its *Keys* tab add a key of type
   **JSON**. Save the downloaded file as `service-account.json` in the project
   root — `.gitignore` already excludes it.
3. Copy the service account's email (it looks like
   `something@your-project.iam.gserviceaccount.com`).
4. Create the destination spreadsheet, add a tab named `Leads`, and **share the
   spreadsheet with that email address as an Editor**. This step is the one
   people miss; without it every write returns a permission error.
5. Copy the spreadsheet id out of its URL —
   `docs.google.com/spreadsheets/d/`**`<this part>`**`/edit` — into
   `GOOGLE_SHEET_ID` in `.env`.

The header row is written automatically the first time the app appends to an
empty tab.

### 4. Run

```sh
npm run dev      # UI on http://localhost:5173, API on :3000
```

For a single-origin production run:

```sh
npm run build && npm start   # everything on http://localhost:3000
```

The status pill in the top right tells you whether the sheet is reachable, and
names the specific problem when it is not.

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
every extraction pass compares against what is already in the sheet. Rows that
match get a `dupe` badge, and the action bar's *skip leads already in the sheet*
toggle (on by default) filters them out at write time, including duplicates
within the same batch.

Matching is by email when one is present, since that is the only reliably unique
field. Otherwise it falls back to company + person name, normalized for case,
punctuation, and corporate suffixes (`Acme, Inc.` matches `ACME Inc`). A name
with no company attached is never treated as a duplicate — two different people
can share a name.

## Sheet columns

`Captured At`, `Source File`, `Source Kind`, `Full Name`, `Job Title`,
`Company`, `Email`, `Phone`, `Website`, `Booth`, `Address`, `Categories`,
`Notes`, `Confidence`

`Source File` and `Source Kind` are kept deliberately — when a row looks wrong
three weeks later, they tell you which photo to go back to.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | — | Required for extraction |
| `ANTHROPIC_MODEL` | `claude-opus-5` | Extraction model |
| `EXTRACTION_EFFORT` | `medium` | `low`–`max`; raise for dense or degraded pages |
| `GOOGLE_SHEET_ID` | — | Required for writes |
| `GOOGLE_SHEET_TAB` | `Leads` | Destination tab |
| `GOOGLE_SERVICE_ACCOUNT_KEY_FILE` | — | Path to the JSON key |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | — | The key inline, as an alternative |
| `PORT` | `3000` | API port |
| `MAX_FILES_PER_REQUEST` | `12` | Upload batch cap |
| `MAX_FILE_BYTES` | `20971520` | Per-file cap (20 MB) |

## Known limits

- A single page whose listings exceed one 16k-token response is rejected with a
  message telling you to split it, rather than being silently truncated.
- Reading a directory page costs real tokens. `EXTRACTION_EFFORT=low` is
  noticeably cheaper and is usually fine for crisp printed directories; raise it
  for handwriting or poor photos.
- Nothing is persisted server-side. Extracted leads live in the browser tab
  until you send them, so a refresh loses unsent review rows.
