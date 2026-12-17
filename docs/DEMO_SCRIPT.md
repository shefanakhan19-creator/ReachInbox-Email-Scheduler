# Demo Video Script (target 4:45, hard limit 5:00)

**Before recording:** `docker compose up -d`; backend + frontend running; Google and Slack credentials configured; a Slack channel visible in a second window; two terminals ready (one with backend logs); Ethereal inbox tab open; a *fresh* hourly window (avoid recording in the last minute of an hour). Pre-create one Ethereal sender so you do not wait on it. Use a small hourly limit and delay for the live demo.

| Time | Show | Say |
|---|---|---|
| 0:00-0:20 | Architecture slide or README diagram | "Full-stack email scheduler. MySQL is the source of truth, BullMQ delayed jobs in Redis do the scheduling, a Lua script enforces delay and hourly limits atomically. No cron." |
| 0:20-0:50 | Login page -> Continue with Google -> dashboard header | "Real Google OAuth. The dashboard shows my name, email and avatar, and routes are protected." (Optionally open a private window on `/dashboard` to show the redirect.) |
| 0:50-1:30 | Compose New Email: sender, subject, body, upload `sample/recipients.csv`, set start = now, delay `4`, hourly limit `5` | "20 recipients detected. Delay 4 s, limit 5 per hour." Click **Schedule**. |
| 1:30-2:15 | Scheduled Emails tab filling, then Sent tab; open an Ethereal **Preview** | "Emails go out one by one, 4 seconds apart. Sent tab shows status and time." |
| 2:15-3:00 | Rate limit: after 5 sends, Scheduled tab shows the rest with next-hour times; Slack channel shows the alert | "At the limit the remaining 15 were rescheduled to the next hour automatically, in order. One Slack alert, not fifteen." Show Disconnect/Connect Slack buttons briefly. |
| 3:00-3:30 | Bull Board at `/admin/queues` | "Live queue: delayed, active, completed counts." |
| 3:30-4:10 | Stop backend (Ctrl+C), show Scheduled tab data unaffected after restart; start backend; point at the log line `Reconciliation finished` | "Stop the server mid-schedule. Everything is in MySQL and Redis. On restart, reconciliation re-creates any missing job and nothing is sent twice." Optionally `FLUSHALL` Redis first and show `requeued: N`. |
| 4:10-4:40 | Type a recipient fragment in the search box on both tabs | "Search is powered by Elasticsearch and scoped to my own emails." |
| 4:40-5:00 | `npm test` summary or terminal showing tests passing | "Automated tests cover the rate limiter, concurrency, rescheduling, recovery and duplicate prevention." |

**Tips:** do one dry run; keep the browser zoomed to 110%; hide `.env` files; never show client secrets; trim silences when editing.
