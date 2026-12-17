# API Documentation

Base URL: `http://localhost:4000`. All `/api/*` routes need the `session` cookie (httpOnly, set after Google login). Errors are JSON: `{ "error": "message", "code": "OPTIONAL_CODE" }`.

| Status | Meaning |
|---|---|
| 400 | Validation failed (`code: VALIDATION_ERROR` / `UPLOAD_ERROR`) |
| 401 | Not signed in (`UNAUTHENTICATED`) |
| 403 | Admin only |
| 404 | Not found or not yours (data is always scoped to the signed-in user) |
| 409 | Conflict (duplicate sender, sender still in use, Slack not connected) |
| 429 | Rate limited (60 auth requests / 15 min, 600 API requests / min per IP) |
| 502 / 503 | Upstream problem (Ethereal, Slack, Elasticsearch) / feature not configured |

## Authentication

| Method & path | Description |
|---|---|
| `GET /auth/google` | Starts Google OAuth (redirect). 503 if not configured |
| `GET /auth/google/callback` | OAuth callback: validates `state`, exchanges the code, creates/updates the user, sets the cookie, redirects to `FRONTEND_URL/dashboard` |
| `POST /auth/logout` | Clears the cookie. `{ "ok": true }` |
| `GET /api/me` | `{ id, email, name, picture }` |
| `GET /api/config` | `{ defaults: { delaySeconds, hourlyLimit }, maxRecipients, googleConfigured, slackConfigured, searchEnabled, bullBoardUrl }` |

## Senders

| Method & path | Body | Response |
|---|---|---|
| `GET /api/senders` | - | `Sender[]` |
| `POST /api/senders` | `{ name, fromEmail, smtpHost, smtpPort, smtpSecure, smtpUser?, smtpPass? }` | 201 `Sender` (password stored encrypted, never returned) |
| `POST /api/senders/ethereal` | - | 201 `Sender` (new Ethereal test account) |
| `DELETE /api/senders/:id` | - | `{ ok: true }`; 409 if it has scheduled emails or past batches |

`Sender = { id, name, fromEmail, smtpHost, smtpPort, smtpSecure, isEthereal }`

## Emails

### `POST /api/emails/schedule`
`multipart/form-data`

| Field | Required | Notes |
|---|---|---|
| `senderId` | yes | must belong to you |
| `subject` | yes | single line, max 500 |
| `body` | yes | plain text |
| `startAt` | yes | ISO-8601 (UTC or with offset). Past values are clamped to "now" |
| `delaySeconds` | yes | 0-3600, minimum gap between sends of this sender (decimals allowed) |
| `hourlyLimit` | yes | integer >= 1, emails per sender per UTC hour |
| `file` | no* | `.csv` / `.txt`, max 5 MB |
| `recipients` | no* | extra addresses, comma/space/newline separated |
| `idempotencyKey` | no | or header `Idempotency-Key` (8-64 chars). Same key => same batch, nothing new scheduled |

\* at least one valid address must come from `file` and/or `recipients`.

Addresses are lower-cased, validated and de-duplicated. Tokens without `@` (headers, names) are ignored.

Response `201` (or `200` with `duplicate: true` for a replayed key):
```json
{ "batchId": 12, "total": 20, "firstScheduledAt": "2026-12-17T10:00:00.000Z", "lastScheduledAt": "2026-12-17T10:00:38.000Z",
  "duplicate": false, "enqueued": true, "invalidCount": 1, "duplicateCount": 2 }
```
`enqueued:false` means Redis was unreachable at that moment; the rows are saved and start-up reconciliation creates the jobs.

### `GET /api/emails/scheduled` and `GET /api/emails/sent`
Query: `page` (default 1), `pageSize` (default 20, max 100). Scheduled = `scheduled` + `sending`, ordered by time; Sent = `sent`, `failed`, `unknown`, newest first.
```json
{ "items": [ { "id": 1, "recipient": "a@b.co", "subject": "Hi", "status": "sent", "scheduledAt": "...", "sentAt": "...",
               "error": null, "previewUrl": "https://ethereal.email/message/...", "senderEmail": "x@ethereal.email" } ],
  "total": 42, "page": 1, "pageSize": 20 }
```
Statuses: `scheduled`, `sending`, `sent`, `failed`, `unknown` (delivery outcome ambiguous; see README 5.7).

### `GET /api/emails/summary`
`{ scheduled, sent, failed, unknown, total }` (`total` = sent + failed + unknown).

### `GET /api/search?q=text&view=scheduled|sent&page=1&pageSize=20`
Elasticsearch search over recipient, subject, body and error, restricted to the caller's emails and the tab's statuses. Same response shape as the list endpoints. 503 if Elasticsearch is disabled/unreachable.

## Slack

| Method & path | Description |
|---|---|
| `GET /auth/slack` | Starts Slack OAuth (browser navigation; redirects to login if no session) |
| `GET /auth/slack/callback` | Completes OAuth, stores the encrypted webhook, redirects to `FRONTEND_URL/dashboard?slack=connected|denied|error` |
| `GET /api/slack/status` | `{ configured, connected, teamName, channel, connectedAt }` |
| `POST /api/slack/test` | Posts a test message. 409 if not connected |
| `DELETE /api/slack` | Disconnects (deletes the stored webhook) |

## Operations

| Method & path | Description |
|---|---|
| `GET /health` | `{ mysql: "up|down", redis: "up|down" }` (200 / 503), no auth |
| `GET /admin/queues` | Bull Board live dashboard (signed-in admin) |
| `POST /api/admin/reconcile` | Runs MySQL <-> Redis reconciliation. `{ markedUnknown, scheduledInMysql, alreadyQueued, requeued }` |
| `POST /api/admin/reindex` | Rebuilds the Elasticsearch index from MySQL. `{ indexed }` |

## cURL example
```bash
curl -b "session=$SESSION" -H "Idempotency-Key: demo-key-0001" \
  -F senderId=1 -F subject="Hello" -F body="Hi there" \
  -F startAt=2026-12-18T09:00:00Z -F delaySeconds=5 -F hourlyLimit=20 \
  -F file=@sample/recipients.csv http://localhost:4000/api/emails/schedule
```
