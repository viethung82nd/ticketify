# Portfolio demo automation

Playwright drives the real app through six journeys, checks every state it shows against the API,
and records a 1080p video with English captions. Design and findings:
[demo-implementation-plan.md](demo-implementation-plan.md).

The demo never touches the dev database: it has its own database, Redis database, bucket and ports,
and no payment gateway. A booking is confirmed the way the product does it without a gateway: a
cash sale at the counter (POS).

## Commands

| Command | What it does |
|---|---|
| `pnpm demo:check` | Readiness: safe target, Postgres + demo snapshot (fresh showtimes), Redis, demo bucket; warns about Mailpit, ffmpeg, TMDB token |
| `pnpm demo:setup` | Creates `ticketify_demo`, applies the migrations, runs the dev seed on it (TMDB movies, a week of showtimes) plus a second customer and "Phòng Demo", then snapshots it as `ticketify_demo_template`. About a minute |
| `pnpm demo:reset` | Drops `ticketify_demo`, clones it from the snapshot, flushes Redis database 13. A few seconds, safe to repeat |
| `pnpm demo:run` | Reset, build the API, run all scenarios fast (no video, no captions) |
| `pnpm demo:record` | Reset, build the API, run all scenarios recorded, then make the videos and `manifest.json` |
| `pnpm demo:compose` | Make the videos and manifest again from the last recording (e.g. after installing ffmpeg) |
| `pnpm demo:validate` | Check the artifacts: all present and non-empty, no failed scenario, no secret in logs, README placeholder |

First time:

```bash
docker compose up -d
pnpm install
pnpm --filter @ticketify/web exec playwright install chromium   # if not installed yet
# TMDB_READ_ACCESS_TOKEN in .env (movies come from TMDB)
pnpm demo:setup
pnpm demo:check
pnpm demo:record
pnpm demo:validate
```

Run `pnpm demo:setup` again when `demo:check` says the showtimes ran out (the seed plans 7 days
from the day it runs), and before a demo day: a cashier opens a till only inside a rostered shift,
and the seed rosters the counter accounts from yesterday to 14 days ahead. Scenario 04 signs the
cashier in by the hour (cinema time): `quay@` from 08:00 to 20:00, `quay.toi@` (Tối 18:00–01:00)
until 01:00, and `quay.test@` ("Ca test" 00:00–23:59, a dev-seed shift) from 01:00 to 08:00. To
try the counter by hand out of hours, sign in as `quay.test@` too. Each `demo:run`/`demo:record` starts from `demo:reset`; the Playwright runs
start their own API (port 3200), worker and web build (port 4273), so stop nothing else.

Run a single scenario: `pnpm demo:reset` then
`pnpm --filter @ticketify/web exec playwright test -c demo/playwright.demo.config.ts --project=record -g "03"`.
Add `--headed` to watch.

## Scenarios

| # | Shows | Verified on the API |
|---|---|---|
| 01 | Home, catalogue, movie page, day, showtime, seat map (guest) | movie page title; seat map renders every seat the API returns |
| 02 | Customer signs in, picks two VIP seats, holds them, sees the summary and countdown, cancels | booking PENDING with the seats HELD, then EXPIRED with the seats AVAILABLE |
| 03 | Two customers in two browser contexts press "Tiếp tục" for the same seat at once | exactly one PENDING booking, the other refused; a direct `POST /bookings` for the seat → `409 SEAT_UNAVAILABLE`; the worker expires the hold (EXPIRED); `seat:released` received over Socket.IO by the other session, whose map shows the seat free; that customer then holds it |
| 04 | Admin schedules a show 20 min ahead; cashier opens a till, holds two seats, takes cash; the QR ticket; door check-in and a second scan | seats HELD then SOLD; booking CONFIRMED; 2 tickets ISSUED with QR PNGs; another account gets 404 on the tickets; a forged QR signature → NOT_FOUND; check-in OK then ALREADY_USED; both tickets CHECKED_IN |
| 05 | Admin dashboard, bookings, movies; manager schedule grid | manager: own cinema 200, other cinema 404; `GET /admin/showtimes`: manager 403, customer 403, anonymous 401 |
| 06 | Slides: architecture, lifecycle, concurrency, Redis, BullMQ, QR tickets, auth, testing, measured load test | each slide names the file it comes from |

Every scenario also fails on a browser console error, a page error, a failed request or an HTTP 5xx.

## Output

`artifacts/demo-output/` (git-ignored; change with `DEMO_OUTPUT_DIR`):

```text
video/ticketify-demo.mp4                  main video (every scenario, in order)
video/ticketify-booking-demo.mp4          01 + 02
video/ticketify-concurrency-demo.mp4      03, two sessions side by side
video/ticketify-lifecycle-demo.mp4        04
clips/*.webm                              raw Playwright recordings, one per browser context
screenshots/<project>/*.png               milestones
logs/<project>/*.log                      console, page errors, failed requests (tokens redacted)
results/<project>.json                    status, verified facts and errors per scenario
manifest.json                             every artifact with its size; every video generated / blocked / skipped
```

A video is made only when every scenario it shows passed. MP4 needs `ffmpeg` with libx264 on PATH
(Windows: `winget install Gyan.FFmpeg`); without it the videos are marked `blocked` and the WebM
clips are still there. Do not commit the recordings.

## Environment variables

All optional; defaults match `docker-compose.yml`. None is a secret.

| Variable | Default |
|---|---|
| `DEMO_DATABASE_URL` | `postgresql://ticketify:ticketify@localhost:5432/ticketify_demo` (must be local and named `ticketify_demo…`) |
| `DEMO_REDIS_URL` | `redis://localhost:6379/13` (logical database 1–15, never 0) |
| `DEMO_S3_ENDPOINT`, `DEMO_S3_ACCESS_KEY`, `DEMO_S3_SECRET_KEY`, `DEMO_S3_BUCKET` | RustFS from Compose, bucket `ticketify-demo` |
| `DEMO_PASSWORD` | `ticketify-demo-2026`: every seeded account in the demo database |
| `DEMO_API_PORT`, `DEMO_WEB_PORT` | `3200`, `4273` |
| `DEMO_HOLD_TTL_SECONDS` | `30` (production default 600); the demo runs with no payment grace period |
| `DEMO_CAPTIONS` | `0` turns captions and title cards off |
| `DEMO_OUTPUT_DIR` | `artifacts/demo-output` |
| `TMDB_READ_ACCESS_TOKEN` | read from `.env` by `demo:setup` only |

The API and worker get demo-only JWT and QR secrets from the Playwright config, not from `.env`.

## Limits

- Online payment is not part of the demo: it needs a bank transfer confirmed by SePay's webhook.
  The pay button is never pressed; `POST /payments/sepay` would answer `503 PAYMENT_NOT_CONFIGURED`.
- The customer-side QR ticket page needs an online payment, so the QR shown is the one the API
  issues for the counter sale (`GET /staff/bookings/:id/print`).
- Movies change with TMDB's "now playing" list on each `demo:setup`; scenarios pick movies at run
  time.
- Scenario 04 skips itself between 23:35 and 00:00 (Vietnam): the door only lists today's shows.
- Slides use the system font (the app's own pages use Be Vietnam Pro).
