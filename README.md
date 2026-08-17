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
npm run add-user          # create an account; paste the line it prints into AUTH_USERS
npm run dev               # UI on http://localhost:5173, API on :3000
```

The server refuses to start with no accounts configured — see
[Access control](#access-control) below. Extraction runs on `claude-opus-5` by
default; override with `ANTHROPIC_MODEL` if you need to.

For a single-origin production run:

```sh
npm run build && npm start   # everything on http://localhost:3000
```

## Deploying to Render

`render.yaml` in the repo root is a Render blueprint, so most of this is
clicking through:

1. Push the branch, then in Render choose **New → Blueprint** and pick this
   repo. It reads `render.yaml` and proposes a free web service.
2. Render will ask for the two secrets that are deliberately not in the repo:
   - `ANTHROPIC_API_KEY`
   - `AUTH_USERS` — run `npm run add-user` locally and paste the line it prints
3. Deploy. `NODE_ENV=production` and `TRUST_PROXY=1` are set by the blueprint;
   both matter (Secure cookies and HSTS come from the first, working per-IP
   login throttling from the second).

Two things about the free plan worth planning around:

- **It sleeps after ~15 minutes idle**, and the next request takes roughly 50
  seconds to wake it. Open the URL once before you start scanning at a show
  rather than discovering this at the booth.
- **A redeploy or a wake-from-sleep signs everyone out**, because sessions are
  held in memory. Saved leads are unaffected — they are in your browser.

If you run with `NODE_ENV=production` locally over plain HTTP, login will appear
to fail: the session cookie is marked `Secure`, so the browser refuses to store
it without HTTPS. That is correct behaviour, not a bug — use `npm run dev`
locally.

## Access control

Every API route except `/api/health` requires a signed-in session. The account
list is fixed and lives only on the server — there is no signup, no password
reset, and no database.

**Accounts are configured, not compiled in.** `npm run add-user` prompts for a
username and password and prints an `AUTH_USERS` line containing a random salt
and an scrypt hash. Paste it into `.env`; add more accounts by comma-separating
entries. The password itself is never written anywhere, so neither the repo nor
the env file can give an account away — put it in a password manager, because
the only way to change one is to generate a new entry.

Passwords are deliberately *not* hardcoded into source files. Anything committed
lives in git history permanently, so a password in a `.ts` file is exposed to
everyone who clones the repo and cannot be un-leaked by editing it later.

What is enforced:

| Control | Behaviour |
| --- | --- |
| Password storage | scrypt, N=32768 — ~100 ms per verify, so an offline attack on a leaked hash list is expensive |
| Comparison | Constant-time; unknown usernames still run a full hash against a decoy salt, so response time does not reveal which accounts exist |
| Failed logins | Counted per IP **and** per username; past the threshold the lockout doubles each attempt to a 15-minute cap, and further attempts extend it |
| Lockout bypass | None — a correct password during a lockout is still refused |
| Error messages | Identical for a wrong password and an unknown user |
| Session cookie | `HttpOnly` (unreadable from JavaScript, so XSS cannot lift it), `SameSite=Strict`, `Secure` under `NODE_ENV=production`, 32 random bytes from the CSPRNG |
| Session lifetime | 12 h absolute, 2 h idle, both configurable; logout destroys it server-side |
| CSRF | `SameSite=Strict` plus an Origin check that rejects cross-site state-changing requests |
| Headers | CSP, `X-Frame-Options: DENY`, `nosniff`, `no-referrer`, HSTS in production |
| Startup | Refuses to boot with no accounts configured, rather than coming up open |

Set `TRUST_PROXY=1` when deploying behind Render, Fly, or any platform proxy.
Without it every request appears to come from the proxy's address and per-IP
throttling collapses into one shared bucket.

Two limits worth knowing. Sessions are held in memory, so a restart or redeploy
signs everyone out — correct, but worth expecting. And the SPA shell itself is
public: it contains no secrets and has to render the login screen. Everything
behind it is gated.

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

Signing out does **not** erase saved leads — that would destroy unexported work
on a mis-click. It means the device itself is the security boundary for lead
data: anyone with an unlocked browser profile can read it through developer
tools without logging in. Use full-disk encryption and a device passcode, and
clear the list once a show's leads are safely in your CRM.

## How extraction works

Each page is sent to Claude as its own request with a JSON Schema attached via
`output_config.format`, so the response is guaranteed to match the lead contract
rather than being coaxed into JSON by prompt text.

Pages go up three at a time — enough to keep a stack of directory pages moving
without tripping API rate limits. One request per page also means each request
finishes well inside any hosting platform's timeout, a slow page cannot hold up
the rest, and rows appear in the table as each page is read instead of after the
slowest one in the batch.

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
| `AUTH_USERS` | — | **Required.** Accounts as `user:salt:hash`, comma-separated |
| `SESSION_TTL_HOURS` | `12` | Absolute session lifetime |
| `SESSION_IDLE_HOURS` | `2` | Idle timeout |
| `MAX_LOGIN_FAILURES` | `5` | Failures before lockout begins |
| `TRUST_PROXY` | off | Set to `1` behind a platform proxy |
| `NODE_ENV` | — | `production` enables Secure cookies and HSTS |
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
