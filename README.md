# ReachInbox Full-Stack Email Job Scheduler

A production-style email scheduler: sign in with Google, upload a CSV/TXT recipient list, and the system sends the emails **one by one, at the pace you choose**, through your own SMTP senders (Ethereal for testing). Hourly limits, minimum delays and restarts are handled by a Redis + BullMQ job pipeline backed by MySQL.

| Layer | Technology |
|---|---|
| Backend | Node.js 20+, TypeScript, Express, MySQL 8 (`mysql2`), Redis 7, BullMQ 5, Nodemailer, Elasticsearch 8, Bull Board |
| Frontend | React 18 + Vite + TypeScript, Tailwind CSS 3, Axios, React Router |
| Auth / integrations | Real Google OAuth 2.0, real Slack OAuth 2.0 (incoming webhook), Ethereal SMTP |
| Infrastructure | Docker Compose (MySQL, Redis with AOF persistence, Elasticsearch) |

> **No cron anywhere.** No `node-cron`, Agenda or OS cron. Time-based work is done only by BullMQ delayed jobs.

---

## 1. Honest status (read this first)

**Design reference:** only the text brief was available when this project was generated. **No requirement screenshots and no Figma file were provided**, so the UI is an original design that implements every screen and control listed in the brief (login, dashboard, tabs, compose modal, tables, search, Slack controls). It is *not* a pixel match of the Figma. If your Figma differs, re-check the screenshots against the "Requirement map" below and adjust styles in `frontend/src` (Tailwind classes only; no logic changes needed).

**Verified in the build environment** (real services, not mocks): TypeScript build of both apps, 64 backend tests (unit + integration against real MariaDB/MySQL-compatible DB, real Redis and real BullMQ workers, with a local SMTP server and a local fake Slack webhook), compiled server boot, Bull Board rendering behind auth, CORS preflight for the frontend origin.

**Not verified here (you must test these with your own credentials/infrastructure):**

| Not tested | Why | How you test it |
|---|---|---|
| Real Google login | needs your Google OAuth client | Section 4.3 |
| Real Slack OAuth + real Slack message | needs your Slack app | Section 4.4 |
| Ethereal account creation / delivery | sandbox had no route to ethereal.email | "Create Ethereal sender" button, then open the **Preview** link |
| Elasticsearch live indexing and search | Elasticsearch could not run in the sandbox. Only the request construction is unit-tested (mocked client) | `docker compose up -d`, schedule emails, use the search box |
| Frontend in a real browser | no browser available. It type-checks and builds, but visual/interaction behaviour is untested | `npm run dev` in `frontend/` |
| MySQL 8 itself | tests ran on MariaDB 10.11 (same SQL dialect used) | Run the tests against the Compose MySQL (Section 6) |
| Docker Compose | Docker not available. The YAML is syntax-checked only | `docker compose up -d` |
| Browser behaviour of cookies across `localhost:5173` -> `localhost:4000` | not testable without a browser | Log in once; if the session does not stick see Troubleshooting |

---

## 2. Quick start

```bash
# 0. Prerequisites: Node 20+, Docker Desktop, Git
unzip ReachInbox-Email-Scheduler.zip && cd ReachInbox-Email-Scheduler

# 1. Infrastructure
docker compose up -d
docker compose ps                      # mysql / redis / elasticsearch -> healthy (ES needs ~1 min)

# 2. Backend
cd backend
cp .env.example .env                   # then edit .env (Section 4)
npm install
npm run dev                            # API + embedded worker on http://localhost:4000

# 3. Frontend (second terminal)
cd frontend
cp .env.example .env
npm install
npm run dev                            # http://localhost:5173
```

Open http://localhost:5173 and click **Continue with Google**.

Windows tip: use `copy .env.example .env` instead of `cp`.

---

## 3. Features mapped to the requirements

### Backend
| Requirement | Where / how |
|---|---|
| REST APIs for scheduling | `POST /api/emails/schedule` (multipart), list/summary/search endpoints. See `docs/API.md` |
| MySQL persistence | `backend/sql/schema.sql`, applied automatically on boot (`src/db/migrate.ts`) |
| BullMQ delayed jobs on Redis | `src/queues/emailQueue.ts`: one delayed job per email, `jobId = email-<id>` |
| Multiple senders | `senders` table, per-user; per-sender rate-limit and delay state in Redis |
| Ethereal SMTP | "Create Ethereal sender" (calls `nodemailer.createTestAccount`) or paste your own Ethereal credentials |
| Elasticsearch indexing + search | `src/services/searchService.ts`, `GET /api/search`; auto re-index on boot when out of sync; `npm run reindex` |
| Live BullMQ dashboard | Bull Board at `http://localhost:4000/admin/queues` (login required) |
| Configurable concurrency | `WORKER_CONCURRENCY` (per process) and any number of worker processes |
| Configurable min delay between sends | "Delay between emails" per batch; default `DEFAULT_DELAY_SECONDS` |
| Configurable hourly limit per sender | "Hourly email limit" per batch; default `DEFAULT_HOURLY_LIMIT` |
| Atomic Redis rate limiting across workers/instances | One Lua script (`src/services/rateLimiter.ts`); **no in-memory counters** |
| Auto-reschedule to next hourly window | Lua script reserves a slot in the first future window with capacity |
| Order preserved | See 5.3 |
| 1,000+ jobs | `tests/integration/scale.test.ts`: 1,500 jobs scheduled in ~0.3 s; 1,000 emails delivered exactly once to a local SMTP sink |
| Persistence across restarts | MySQL is the source of truth; Redis uses AOF; startup reconciliation |
| Duplicate prevention | Job ids, `UNIQUE(batch_id, recipient)`, idempotency keys, atomic DB claim. See 5.6 |
| MySQL <-> Redis reconciliation | `src/services/reconcileService.ts` (boot + `POST /api/admin/reconcile`) |
| Retries and error handling | Transient SMTP errors back off exponentially; permanent errors fail fast; central error middleware |
| SMTP delivery ambiguity | Documented in 5.7 and implemented in `src/utils/smtpErrors.ts` |

### Slack
Real OAuth 2.0 (`incoming-webhook` scope): **Connect Slack** -> Slack consent -> callback stores the webhook **AES-256-GCM encrypted** per user. **Disconnect** deletes it; **Connect** again re-creates it. A real message is posted when a sender hits its hourly limit, at most once per sender per hour (Redis `SET NX` + a MySQL unique row). If Slack is not connected, or Slack is down, the scheduler keeps working. Notifications start working right after connecting, with no redeploy (the webhook is read from MySQL at notification time).

### Frontend
Google login/logout, protected routes, profile header (name, email, picture), Scheduled / Sent tabs, Compose modal (sender, subject, body, CSV/TXT upload with parse + count, start time, delay, hourly limit), Elasticsearch search box, Slack controls, senders manager, loading skeletons, empty states, success/error toasts, responsive layout, 5-second auto-refresh.

### Code quality and security
Controllers / routes / services / models / middleware / queues / workers / utils; strict TypeScript; zod validation; centralised error handler; httpOnly + SameSite=Lax session cookie (JWT); OAuth `state` validation (Google: signed cookie, constant-time compare; Slack: single-use server-side state); every query scoped by `user_id`; parameterised SQL everywhere; secrets only in `.env`; SMTP passwords and Slack webhooks encrypted at rest; Helmet, CORS allow-list, rate limiting on auth/API; webhook host allow-list (`hooks.slack.com`).

---

## 4. Configuration

### 4.1 Generate secrets
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```
Run it twice. Put one value in `SESSION_SECRET` and the other in `ENCRYPTION_KEY` (must be exactly 64 hex characters). **Never reuse these between environments; changing `ENCRYPTION_KEY` makes stored SMTP passwords/Slack webhooks unreadable.**

### 4.2 `backend/.env`
Everything is documented inside `backend/.env.example`. The defaults match `docker-compose.yml`, so you only have to set the two secrets and the Google/Slack credentials. To run without Elasticsearch set `ELASTICSEARCH_ENABLED=false` (search then returns 503; everything else works).

### 4.3 Google OAuth setup
1. Go to <https://console.cloud.google.com/> and create (or pick) a project.
2. **APIs & Services -> OAuth consent screen**: choose *External*, fill app name + your email, save. Under **Test users** add the Google account(s) you will log in with (required while the app is in "Testing").
3. **APIs & Services -> Credentials -> Create credentials -> OAuth client ID** -> Application type **Web application**.
4. **Authorized redirect URIs**: add exactly `http://localhost:4000/auth/google/callback`
5. Copy the **Client ID** and **Client secret** into `backend/.env` as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. Restart the backend.

### 4.4 Slack OAuth setup
1. Go to <https://api.slack.com/apps> -> **Create New App** -> *From scratch* -> pick a workspace you can install apps into.
2. **OAuth & Permissions**:
   - **Redirect URLs** -> Add `http://localhost:4000/auth/slack/callback` -> Save.
   - **Scopes -> Bot Token Scopes** -> add `incoming-webhook`.
3. **Basic Information -> App Credentials**: copy **Client ID** and **Client Secret** into `SLACK_CLIENT_ID` / `SLACK_CLIENT_SECRET`. Restart the backend.
4. In the dashboard click **Connect Slack**, pick a channel on Slack's consent page, **Allow**. Click **Send test message** to verify.

If Slack refuses the `http://localhost` redirect URL, expose the backend through an HTTPS tunnel (e.g. `ngrok http 4000` or `cloudflared tunnel --url http://localhost:4000`), add `https://<tunnel>/auth/slack/callback` in Slack and set `SLACK_REDIRECT_URI` to the same value. The callback does not depend on the session cookie, so this works while you keep using the app on `localhost:5173`.

### 4.5 Ethereal (test SMTP)
- **Automatic:** dashboard -> *Manage senders* -> **Create Ethereal sender** (the backend requests a fresh account from ethereal.email).
- **Your own account:** create one at <https://ethereal.email/create>, then *Manage senders* -> **Add your own SMTP** with host `smtp.ethereal.email`, port `587`, the username/password shown, and the username as "From email".
- Ethereal never delivers real mail. Open <https://ethereal.email/messages> (log in with the account) or use the **Preview** link in the Sent table.

---

## 5. Architecture

```
React (Vite)  --cookie-->  Express API  ---->  MySQL  (source of truth)
                               |                 ^
                               v                 | status updates
                         BullMQ queue (Redis) --> Worker process(es) --> Nodemailer --> SMTP (Ethereal)
                               ^                    |
   startup reconciliation -----'                    |-- Redis Lua script: min-delay + hourly limit (atomic)
                                                    |-- Elasticsearch: index/update every status change
                                                    '-- Slack webhook: "hourly limit reached" (deduplicated)
```

### 5.1 Scheduling
`POST /api/emails/schedule` parses the CSV/TXT, then **in one MySQL transaction** inserts the batch and one `emails` row per recipient (`status=scheduled`, `scheduled_at = start + i * delay`). After commit it adds one **BullMQ delayed job** per email (`jobId=email-<id>`, `delay = scheduled_at - now`) with `addBulk` in chunks of 500. Workers wake up exactly when jobs become due.

### 5.2 Persistence and restarts
* MySQL holds every email row. Redis holds delayed jobs and has **AOF persistence** (`appendonly yes`) in Docker Compose.
* Restarting the API/worker loses nothing: jobs are in Redis. On every start, `reconcile()` also compares MySQL with Redis and re-creates any job that is missing (Redis wiped, enqueue interrupted, job failed/stalled).
* A row stuck in `sending` (process died mid-send) older than `SENDING_STALE_MS` becomes `unknown`. It is **never** auto-resent.

### 5.3 Rate limiting, delay and ordering (the core)
For every job the worker runs **one atomic Lua script** in Redis (`src/services/rateLimiter.ts`):

1. **Minimum delay:** key `lastsend:<sender>` holds the sender's last send time. If `now < last + delay` the job is re-delayed to `last + delay`. **No quota is consumed while waiting.**
2. **Hourly limit:** counter `rl:<sender>:<hour-bucket>` (UTC clock hour). If the current hour is full, the script walks forward to the first **future hour with capacity**, reserves a slot there (`INCR`) and returns the new time `windowStart + position * spacing`. The job is moved there with `moveToDelayed` and remembers its reservation, so it is rescheduled **at most once** (no repeated thrashing) and original order is preserved because positions are handed out in the order jobs hit the limit.

Because the check-and-increment is one Lua script, it is atomic for any number of workers **and any number of server instances**. There are no in-memory counters. Tests prove it: 60 simultaneous callers with limit 10 give exactly 10 `ok`; two real workers with limit 8 and 20 emails send exactly 8.

Limit semantics: the counter is **per sender per UTC hour**; the limit value used is the one of the batch being processed. Windows are fixed clock hours, not sliding.

### 5.4 Concurrency
`WORKER_CONCURRENCY` jobs run in parallel per worker process. Scale out with `npm run start:worker` in more terminals/machines (set `RUN_WORKER_IN_API=false` on the API if you want API and workers separate). The Lua script serialises sends per sender, so more concurrency never violates delay or limit.

### 5.5 Elasticsearch
Every create/status change re-indexes the email (`_id = email id`, idempotent). Queries always include `term: { userId }`, so users can only search their own mail. If Elasticsearch is down, scheduling and sending are unaffected (errors are logged); on the next boot the index is rebuilt automatically when document counts differ (`npm run reindex` or `POST /api/admin/reindex` force it).

### 5.6 Duplicate prevention (defence in depth)
1. Deterministic BullMQ `jobId = email-<id>`: a second `add` is ignored.
2. `UNIQUE(batch_id, recipient)` in MySQL and de-duplication of the parsed list.
3. `Idempotency-Key` per batch: `UNIQUE(user_id, idempotency_key)`; the UI sends one key per compose session, so a double click or network retry schedules once.
4. **Atomic claim:** `UPDATE emails SET status='sending' ... WHERE id=? AND status='scheduled'`. Only one worker can win, even if two jobs exist for one email (tested with a rogue duplicate job).
5. Stalled-job replays find `status != scheduled` and exit without sending.

### 5.7 SMTP delivery ambiguity (documented decision)
SMTP has no transactions. If the connection drops *after* the message body was transmitted, the server may or may not have accepted it. Retrying risks a duplicate; not retrying risks a loss. Policy (`src/utils/smtpErrors.ts`):

| Situation | Verdict | Result |
|---|---|---|
| 5xx reply, bad credentials, bad envelope | permanent | `failed` |
| 4xx reply, or error before any message data was sent (connect/EHLO/AUTH/RCPT) | transient | retry with exponential backoff, up to `MAX_SEND_ATTEMPTS`, then `failed` |
| Timeout/socket loss during or after DATA, or unclassifiable error | **ambiguous** | `unknown`, **never retried automatically** |
| Process crash while `sending` | ambiguous | `unknown` after `SENDING_STALE_MS` |

Every email carries a deterministic `Message-ID` (`<email-<id>.<batch>@reachinbox-scheduler.local>`) stored in MySQL, so an operator can search the SMTP provider's logs for `unknown` rows and resolve them manually. This heuristic relies on Nodemailer's `error.command` field and is conservative by design (it prefers `unknown` over a duplicate).

### 5.8 Folder structure
```
ReachInbox-Email-Scheduler/
├── docker-compose.yml  .gitignore  README.md
├── docs/            API.md, DEMO_SCRIPT.md, postman/
├── sample/          recipients.csv, recipients.txt, recipients-with-problems.csv, recipients-1000.csv
├── backend/
│   ├── sql/schema.sql
│   ├── src/{config,controllers,routes,services,models,middleware,queues,workers,utils,types,db,scripts}
│   ├── src/server.ts (API + embedded worker)   src/worker.ts (stand-alone worker)
│   └── tests/{unit,integration}
└── frontend/
    └── src/{api,components,context,hooks,lib,pages}
```

### 5.9 Database schema
See `backend/sql/schema.sql` (users, senders, slack_connections, batches, emails, rate_limit_alerts). Key indexes: `UNIQUE(batch_id, recipient)`, `(user_id, status, scheduled_at)`, `(user_id, status, processed_at)`, `(status, sending_at)`.

---

## 6. Running the tests

Integration tests use a separate database (`email_scheduler_test`) and Redis key prefix (`reachinbox_test`), so they never touch your data. They need MySQL + Redis (Compose provides both):

```bash
docker compose up -d mysql redis
cd backend
npm test                    # everything (~90 s)
npm run test:unit           # no infrastructure needed
npm run test:integration
```
If MySQL/Redis are unreachable, integration suites **skip themselves** and say so.

Result in the build environment: **64 tests passed** (8 files): 17 unit, 6 rate-limiter (Redis), 30 HTTP API, 9 end-to-end scheduler, 2 scale. Typecheck and build of both apps pass.

What the end-to-end suite proves: ordered delivery with min-delay spacing; hourly limit enforced across two concurrent workers; automatic reschedule to the next window in order; exactly one Slack alert per window; scheduler keeps working with Slack disconnected and alerts resume after reconnecting; duplicate prevention (idempotency key, rogue duplicate job, unique constraint); permanent (550) and transient (connection refused) failures; recovery after losing all Redis data; `sending` -> `unknown`; jobs survive a worker restart; 1,500 jobs scheduled and 1,000 delivered exactly once.

### Manual test checklist
| Scenario | How |
|---|---|
| Google login / logout | Login page -> Google -> dashboard shows name, email, avatar -> **Log out** returns to login |
| Single email | Compose -> type one address -> Schedule |
| Bulk | Upload `sample/recipients.csv` (20 addresses) |
| Bad data | Upload `sample/recipients-with-problems.csv`: form shows 2 valid, 1 invalid, 1 duplicate |
| Multiple senders | Create two Ethereal senders; schedule one batch with each |
| Min delay | Delay `5`, 5 recipients: Sent times are >= 5 s apart |
| Hourly limit + reschedule | Limit `3`, delay `1`, 6 recipients: 3 send, 3 stay Scheduled with next-hour times. Slack alert arrives once |
| Concurrent workers | `npm run start:worker` in 2 extra terminals and set `RUN_WORKER_IN_API=false`; limit still holds |
| Slack | Connect, **Send test message**, trigger the limit, Disconnect, trigger again: no message, app fine; reconnect: alerts resume |
| Elasticsearch | Type part of a recipient or subject in the search box |
| Bull Board | "Queue dashboard" link or `http://localhost:4000/admin/queues` |
| Restart recovery | Schedule 10 emails 5 minutes ahead, Ctrl+C the backend, start it again: jobs still delayed, then sent. Optionally `docker compose restart redis` (AOF) |
| Redis loss | `docker exec reachinbox_redis redis-cli FLUSHALL`, restart backend: log shows `requeued: N` |
| Duplicate prevention | Double-click **Schedule**: one batch. Replay the same `Idempotency-Key` in Postman: `duplicate: true` |
| Failed email | Add a sender with a wrong port (e.g. `smtp.ethereal.email:1`): status ends `Failed` after 3 attempts |
| 1,000+ jobs | Upload `sample/recipients-1000.csv` with start time tomorrow: Bull Board shows 1,000 delayed jobs, nothing is sent. (`npm run generate:csv -- 5000` makes bigger files) |
| Unauthorized access | Open `http://localhost:4000/api/emails/scheduled` in a private window: `401`. Open `/dashboard` logged out: redirects to login |

### Postman
Import `docs/postman/ReachInbox.postman_collection.json`. Log in through the browser first, copy the `session` cookie value (DevTools -> Application -> Cookies -> `localhost`) into the collection variable `session`, and run the requests.

---

## 7. Submission

### Push to a private GitHub repository
```bash
cd ReachInbox-Email-Scheduler
git init
git add .
git status                       # confirm .env files are NOT listed
git commit -m "feat: full-stack email job scheduler"
git branch -M main
# create an empty PRIVATE repo on github.com (no README), then:
git remote add origin https://github.com/<you>/<repo>.git
git push -u origin main
```
Grant access: repo -> **Settings -> Collaborators -> Add people** -> add **Mitrajit** and **Yadav036** (look up their exact usernames in the invitation field) -> choose *Read* (or what the instructions require) -> they must accept the email invitation. Check no secret was committed: `git log -p | grep -i -E "client_secret|SESSION_SECRET=[0-9a-f]{20}"` must print nothing.

### Plagiarism / originality
This code base was written for this assignment and is not copied from any candidate repository. Read it, run it and be ready to explain it (Section 5 is the interview cheat-sheet). Follow the company's rules about disclosing tool assistance.

### Demo video (max 5 min)
Script: `docs/DEMO_SCRIPT.md`.

---

## 8. Assumptions, limitations, trade-offs

* **Fixed hourly windows** (UTC clock hours), not a sliding window. A burst at :59 and another at :00 can both happen. Chosen for atomic O(1) Redis counters.
* **Limit per sender, value per batch.** If two batches use the same sender with different limits, the counter is shared but each job compares against its own batch's limit.
* **Min-delay waiters wake together.** When several due jobs wait for the same slot they wake at the same instant; one wins and the others re-delay. Correctness holds, but exact FIFO between simultaneously-due jobs is "as much as possible" (as the brief allows).
* **A failed attempt consumes its hourly quota slot** (conservative).
* **Reconciliation runs at start-up and on demand, not periodically** (no cron/timers by design). If Redis loses jobs while the API keeps running, call `POST /api/admin/reconcile` or restart.
* **Elasticsearch drift:** if ES is down while statuses change, the boot-time check only compares counts. Run `npm run reindex` to force full consistency.
* **Slack** uses an incoming webhook (one channel chosen at consent time). Revoked webhooks are detected on the next post and the connection is removed.
* **Custom SMTP host** is user-supplied; in a multi-tenant production deployment you would block private IP ranges (SSRF) and add per-user quotas.
* **Admin access:** Bull Board and `/api/admin/*` need a signed-in user; set `ADMIN_EMAILS` to restrict. With it empty, any signed-in user is admin in development and nobody in production.
* **Plain-text email bodies** (an HTML copy is generated by escaping and preserving line breaks). No unsubscribe links, bounce handling or open tracking.
* **Sessions** are stateless 7-day JWT cookies; logout clears the cookie but cannot revoke a stolen token before expiry.
* **Frontend has no automated tests.** Backend scheduler behaviour is the tested surface.
* Ports 3306/6379/9200 are exposed with default dev passwords in `docker-compose.yml`: change them for anything beyond local development.

## 9. Troubleshooting

| Symptom | Fix |
|---|---|
| Backend exits with "Invalid environment configuration" | Fill the keys it lists in `backend/.env`; `ENCRYPTION_KEY` must be 64 hex chars |
| `ECONNREFUSED 3306` / `6379` | `docker compose up -d`, wait until `healthy` |
| Port 3306/6379 already in use | Stop the local MySQL/Redis or change the left side of the port mapping and the `.env` |
| Elasticsearch container keeps restarting | Give Docker >= 4 GB RAM; on Linux: `sudo sysctl -w vm.max_map_count=262144` |
| "Google OAuth is not configured" | Set `GOOGLE_CLIENT_ID/SECRET`, restart backend |
| Google `redirect_uri_mismatch` | The redirect URI in Google Cloud must be exactly `http://localhost:4000/auth/google/callback` |
| Google "Access blocked: app not verified" | Add your account under OAuth consent screen -> Test users |
| Login loops back to /login | Open the app at `http://localhost:5173` (not `127.0.0.1`) and keep the API at `http://localhost:4000`; cookies are per-host |
| Search shows "temporarily unavailable" | Elasticsearch is not up yet (`curl localhost:9200`) |
| "Could not create an Ethereal account" | The backend needs internet access to ethereal.email; or add your own SMTP credentials |
| Emails stay Scheduled | Check the backend log; with `RUN_WORKER_IN_API=false` start a worker; check start time is in the future by design |
