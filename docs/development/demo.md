# Portfolio demo automation

Two separate things live here: the recorded video demo (this section to [Limits](#limits)) and
[live demo data](#live-demo-data) that keeps the dev database looking like a cinema in business.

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
| `pnpm demo:setup` | Creates `ticketify_demo`, applies the migrations, runs the dev seed on it (TMDB movies, 15 days of showtimes) plus a second customer and "Phòng Demo", then snapshots it as `ticketify_demo_template`. About a minute |
| `pnpm demo:restore` | Drops `ticketify_demo`, clones it from the snapshot, flushes Redis database 13. A few seconds, safe to repeat |
| `pnpm demo:run` | Restore, build the API, run all scenarios fast (no video, no captions) |
| `pnpm demo:record` | Restore, build the API, run all scenarios recorded, then make the videos and `manifest.json` |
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

Run `pnpm demo:setup` again when `demo:check` says the showtimes ran out (the seed plans 15 days
from the day it runs), and before a demo day: a cashier opens a till only inside a rostered shift,
and the seed rosters the counter accounts from yesterday to 14 days ahead. Scenario 04 signs the
cashier in by the hour (cinema time): `quay@` from 08:00 to 20:00, `quay.toi@` (Tối 18:00–01:00)
until 01:00, and `quay.test@` ("Ca test" 00:00–23:59, a dev-seed shift) from 01:00 to 08:00. To
try the counter by hand out of hours, sign in as `quay.test@` too. Each `demo:run`/`demo:record` starts from `demo:restore`; the Playwright runs
start their own API (port 3200), worker and web build (port 4273), so stop nothing else.

Run a single scenario: `pnpm demo:restore` then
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

## Live demo data

`apps/api/src/main.demo.ts` gives a database demo cinemas of its own, fills them with a past and
keeps them going: showtimes, online and counter sales, SePay payments, door check-ins, tills,
refunds, exchanges, snack stock and reviews. Everything goes through the services (the same checks
as a real sale); only static data (the demo cinemas with their rooms, seats, counters and staff)
is written directly. Time is faked with `DemoClock` (the app's `ClockService`, pinned per step).

**Demo cinemas**: `DEMO_CINEMA_COUNT` of them (default 4, at most 9), codes `DEMO-01`…, named
"Ticketify Demo Quận 1", "… Quận 7", "… Gò Vấp", "… Bình Thạnh"…, with 3, 2, 1, 2… rooms
(`src/modules/demo/config.ts`), `cinemas.is_demo = true`. Each has its seats, the three usual shift
templates and counters `Q01`, `Q02` (made with any cinema), a branch manager
`quanly.demo-0N@demo.local` (its one active manager), door checker `soatve.demo-0N@` and cashiers
`quay<n>.demo-0N@`. The real cinemas (`MAIN`, `THUDUC`), their managers, showtimes, orders, staff
and stock are never written to.

### Safety

Every command refuses unless `DEMO_MODE=true`, `NODE_ENV` is not `production`, and `DATABASE_URL`
points at localhost and a database named `ticketify` or `ticketify_demo` (or one listed in
`DEMO_DATABASES`), and `DEMO_SEPAY_WEBHOOK_SECRET` is set and differs from `SEPAY_WEBHOOK_SECRET`:
`src/modules/demo/demo-guard.ts`, re-exported by `prisma/demo/guard.ts`. They also refuse to write
when a cinema of theirs is not `is_demo` (a cinema `DEMO-0N` made by hand is never taken over, and
one switched off `is_demo` stops the next run).

- **Demo data is marked**: it is in a demo cinema (`cinemas.is_demo`), and demo people have
  `@demo.local` emails (customers `khach001…150@`, staff as above). Their passwords are random:
  nobody signs in as them.
- **Customers reach demo cinemas only with `DEMO_MODE=true`**: otherwise the cinema list, the
  showtimes of a film and the film filter by cinema leave them out, and the cinema page, the seat
  map, a hold (vouchers and snacks go with it) and a SePay payment answer `404` for them even by
  id. One rule, `customerSees` in `src/modules/cinemas/shown-cinema.ts`; staff and manager
  endpoints (the counter included) do not use it.
- **No email out**: the delivery worker skips any booking of a `@demo.local` account.
- **No real gateway**: online payments are SePay webhooks the runner signs itself with
  `DEMO_SEPAY_WEBHOOK_SECRET` and posts to the app in-process. Nothing leaves the machine. The app
  takes that signature only with `DEMO_MODE=true` and only for a payment of a `@demo.local`
  customer; anything else must be signed with `SEPAY_WEBHOOK_SECRET`, as before. Fill the `SEPAY_*`
  values of `.env` too (test values will do): without them SePay is off and online sales refused.
- **No demo ADMIN**: each demo cinema's approver (tills, refunds, exchanges, stock) is its demo
  branch manager. Their PIN is `DEMO_MANAGER_PIN`, read from the environment only.
- **Reproducible**: one PRNG (`DEMO_RANDOM_SEED`) keyed by date: the same day comes out the same.
- **Purge**: only business data of the demo cinemas goes (bookings and everything hanging off
  them, tills, roster lines, stock history, showtimes), plus reviews, notifications and audit rows
  of demo people; `--cinemas` deletes the demo cinemas themselves too.

**Before 18/12/2026** the demo wrote into the real cinemas and made its managers theirs. Migration
`20261218100000_demo_cinemas` undoes that: the demo managers' assignments end, each cinema gets back
its last manager before the demo (if still an unlocked `CINEMA_MANAGER` free of another cinema;
otherwise `db:seed` puts the seed's manager back), and every old demo staff account
(`quanly.<cinema>@`, `quay<n>.<cinema>@`, `soatve.<cinema>@`, `duyet*@demo.local`) leaves the real
cinemas (memberships, room scopes and roster lines) and is made a locked, PIN-less USER. Their old
orders and tills stay until the next purge, which deletes rows of `@demo.local` accounts wherever
they are (stock history of those orders undone, so a real cinema's stock stays the sum of its
history).

### Commands

The API's Nest modules run from compiled code (`demo:build` → `apps/api/dist-demo`, about 10 s,
done by each command).

| Command | What it does |
|---|---|
| `pnpm --filter @ticketify/api demo:backfill --days=90` | The 90 days before today, day by day (skips a cinema day that already has demo bookings). One process per demo cinema by default (`--parallel=N`, never more than the cinemas, one CPU left free) |
| `pnpm --filter @ticketify/api demo:daily` | What the 03:00 job does, by hand |
| `pnpm --filter @ticketify/api demo:purge` | Deletes all demo business data now; `--cinemas`: the demo cinemas too (made again by the next command) |
| `pnpm demo:reset` | Deletes every demo row and the demo cinemas, runs `db:seed`, makes the demo cinemas, plans 14 days ahead, backfills 90 days (`--days=N` to change) |
| `pnpm --filter @ticketify/api demo:worker` | Registers the BullMQ repeatable jobs (queue `demo`) and works them until stopped |

**The daily job** (03:00 cinema time, `demo-daily`), demo cinemas only: showtimes and the demo
roster up to 14 days ahead (each cashier on their one shift a day, enough for each shift's
`min_counter_staff`); door check-in of past demo bookings not scanned yet, for the parties that
came (no-shows stay); closes demo tills still open after their shift (by the branch manager, with
an explanation); deletes demo data older than `DEMO_RETENTION_DAYS`, in foreign-key order, in one
transaction; then sets each product's stock back to its target.

**Stock**: the target of a product at a demo cinema is enough for 3 days at its average net sales
of the last 7 days, at least 300 (`DEMO_STOCK` in `src/modules/demo/config.ts`). The daily job (and
the backfill, at 07:00 of each day) sets the stock to it with one `ADJUSTMENT` signed by the
cinema's demo manager, so it never drifts and a purge has nothing to undo: it deletes the demo
cinemas' stock history (sales, adjustments, receipts) older than the retention.

**The simulator** (`demo-sim`, every `DEMO_SIM_INTERVAL` minutes, 08:00–23:30 only, when
`DEMO_SIMULATOR=true`): rostered demo cashiers open their till (counter free), sell tickets and
snacks for the next three hours, hand over and get closed at the end of the shift; a few demo
customers book online 35 min–48 h ahead, most pay by webhook, some leave the hold to expire; door
check-in for shows starting within 25 minutes, of the parties that come. No showtime is sold past
85 % full. Turn it off with
`DEMO_SIMULATOR=false` and restart the worker (the job scheduler is removed). Holds left unpaid are
expired by the app's own worker (`pnpm dev`), as any hold.

**The backfill** refuses while a worker uses the same Redis database (its sweep would expire the
past holds while the backfill pays them): stop `pnpm dev`'s worker or point `REDIS_URL` at another
database. Per day: shows by the planner (from the first film's release; earlier days stay empty),
a fill of 20–90 % (weekends, 18–22 h and a film's first two weeks sell more), 30 % of tickets at the
counter, 8 % of holds expire, 2 % refunded, 1 % exchanged, 12 % review the film; tills balance
except about 5 % (small, explained difference) and 2 % that the cashier forgot (closed for them).
Each process takes whole demo cinemas (as many processes as `--parallel`, never more than the
cinemas), so two processes never share a cashier, a counter (`Q01`, `Q02`), a door, a manager or a
showtime; the run takes as long as its biggest cinema (3 rooms).

**No-shows**: about 8 % of paid parties never come to the door. Whether a party comes is drawn by
the seeded PRNG from its showtime's start and its first seat, so the backfill, the simulator and
the daily job give a party the same answer: about 92 % of the tickets end up checked in.

### Settings

| Variable | Default |
|---|---|
| `DEMO_MODE` | `false`: every command above refuses, and customers do not see the demo cinemas |
| `DEMO_CINEMA_COUNT` | `4` (1–9) |
| `DEMO_DATABASES` | empty: `ticketify`, `ticketify_demo` only |
| `DEMO_RANDOM_SEED` | `20261218` |
| `DEMO_RETENTION_DAYS` | `90` |
| `DEMO_SIMULATOR` | `false` |
| `DEMO_SIM_INTERVAL` | `5` (minutes, 1–60) |
| `DEMO_SEPAY_WEBHOOK_SECRET` | none: required, 16+ characters, not `SEPAY_WEBHOOK_SECRET` |
| `DEMO_MANAGER_PIN` | none: required, 6 digits |

### Limits

- Stock history of a real cinema written by demo orders before the order code was recorded
  (18/12/2026) cannot be traced to them and stays.
- `DEMO_CINEMA_COUNT` lowered: the cinemas past it stay (with their future showtimes) until
  `demo:purge --cinemas` or `demo:reset`.
- Past outbox events of backfilled bookings are marked published, their expiry jobs removed: no
  notification or PDF for history.
- The old `pnpm db:demo-users` (`khachNN@demo.ticketify.local`, inserted directly) is untouched and
  is not demo data in this sense.

