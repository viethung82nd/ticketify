# Ticketify

[![CI](https://github.com/viethung82nd/ticketify/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/viethung82nd/ticketify/actions/workflows/ci.yml)
[![Booking scenarios](https://github.com/viethung82nd/ticketify/actions/workflows/booking-scenarios.yml/badge.svg?branch=main)](https://github.com/viethung82nd/ticketify/actions/workflows/booking-scenarios.yml)

**Realtime ticketing for a multi-cinema chain.** Customers pick seats on a live seat map and pay by
bank transfer (VietQR through SePay). Counter staff sell tickets and snacks at the POS. Door staff
scan tickets. Cinema managers plan the showtime schedule. Admins run the whole chain.

The core problem is simple to state: **a seat is never sold twice.** That has to hold when hundreds
of people click the same seat at once, and when a payment arrives late, twice, or for the wrong
amount.

Solo full-stack project: NestJS, React, PostgreSQL, Redis. I did the requirements, data model, API,
UI, tests, CI and load tests.

> No hosted instance yet: watch the [demo video](#demo), or run it yourself. Everything runs locally with Docker Compose. [Run it in about 10 minutes](#run-it-locally).

## Demo

[![Ticketify demo](https://img.youtube.com/vi/lm-dDgaNa2Q/maxresdefault.jpg)](https://www.youtube.com/watch?v=lm-dDgaNa2Q)

Watch on YouTube. The video is recorded by `pnpm demo:record` (see [Demo automation](#demo-automation)).

## Screenshots

**Live seat map.** Dashed seats with a clock are held by other customers right now. Updates arrive
over Socket.IO, and the countdown follows server time.

![Customer seat map with seats held by other customers and two seats selected](docs/screenshots/seat-map.png)

**Counter POS.** The cashier opens a till shift, picks a showtime, holds seats and takes cash or
card. Snacks can be added to the same order.

![POS screen with three seats selected and the order total](docs/screenshots/pos.png)

**Schedule planner (cinema manager).** One column per room on a time grid. Each showtime is 15 minutes of
ads, then the film, then 15 minutes of cleaning. Showtimes can be created in bulk with a preview on
the grid. The database refuses two showtimes that overlap in the same room.

![Manager schedule grid with showtimes in three rooms](docs/screenshots/schedule.png)

Screenshots come from a fresh clone running the seed data, with real movies imported from TMDB.

## Features by role

| Role | What they can do | Details |
|---|---|---|
| **Customer** | Browse real now-playing movies (TMDB) and showtimes by cinema, search without Vietnamese accents. Pick seats (standard, VIP, couple) on a realtime map, add snacks, apply a voucher. Pay by VietQR transfer and get a PDF ticket with a QR code by email. Cancel a hold, review movies | [use-cases.md](docs/product/use-cases.md) |
| **Counter staff** (`POS_STAFF`) | Open and hand over a till shift. Sell tickets (up to 10 seats) and snacks for any room of their cinema. Look up and reprint tickets on an 80 mm printer | [staff.md](docs/product/staff.md) |
| **Door staff** (`TICKET_CHECKER`) | Scan ticket QR codes with the device camera. Doors open 25 minutes before the show. Undo a scan within 30 s, block a broken seat | [staff.md](docs/product/staff.md) |
| **Cinema manager** (`CINEMA_MANAGER`) | Plan the schedule on a room time grid, bulk-create showtimes. Rooms and seat layouts, team, refunds and exchanges, payment issues, snack stock, till shifts, cinema performance. Approve counter discounts with a PIN. Only sees their own cinemas | [multi-cinema.md](docs/product/multi-cinema.md), [scheduling.md](docs/product/scheduling.md) |
| **Admin** | Cinemas, rooms (seat layout editor), movies (open or lock for scheduling), prices, combos, vouchers, users and roles. Sales reports, payment reconciliation, the `NEEDS_REVIEW` queue | [use-cases.md](docs/product/use-cases.md) |

## Technical highlights

### 1. Seat holds decided by PostgreSQL

A hold is one transaction. It locks the requested seat rows in a fixed order with `FOR UPDATE
NOWAIT`, so two holds never deadlock and never wait on each other: the loser gets `409` at once.
A hold is all-or-nothing and lasts 10 minutes, plus a 5-minute grace period for late payments.
A worker releases expired holds. The database is the last line of defence. Overlapping showtimes
are refused by an exclusion constraint, and partial unique indexes stop a seat from having two live
tickets. Every important constraint has a test that proves it.
Lock order and states: [sequence-hold.md](docs/architecture/sequence-hold.md).

### 2. A SePay webhook that survives bad deliveries

The customer transfers money with a generated payment code. SePay calls the webhook. The API checks
an HMAC-SHA256 signature over the timestamp and raw body, in constant time, and refuses timestamps
more than 300 s old. Each SePay transaction id is stored once (unique key), so a repeated delivery
changes nothing. Every transfer gets a recorded outcome: settled, wrong amount, unknown code, duplicate
transfer, outgoing, wrong account. A payment that arrives after its seats went to someone else is
not lost: the order goes to a `NEEDS_REVIEW` queue for an admin, and is refunded by hand.
Full flow: [sequence-booking.md](docs/architecture/sequence-booking.md).

### 3. Realtime that never runs ahead of the database

Seat events (held, released, sold) are sent only after the transaction commits, so a client never
sees a change that was rolled back. Socket.IO uses the Redis adapter, so several API instances and
the worker can serve the same showtime room. Realtime is best-effort on purpose. The seat map
endpoint is the truth, and clients reload it when they reconnect or get a `409`. Work that must
never be lost goes through a transactional outbox and BullMQ: ticket PDFs, emails, and the
apology sent when an order goes to review. Tests kill the worker mid-job and break SMTP and
storage, and no ticket is lost or issued twice.

### 4. Access scoped to the cinema

Managers and counter staff are bound to cinemas, and door staff to rooms. A guard reads the
`:cinemaId` from the path. Each query then filters by cinema inside SQL (`JOIN rooms … AND
cinema_id = …`). Someone else's cinema, room, showtime or booking returns `404`, not `403`, so
IDs from another cinema reveal nothing.
Details: [multi-cinema.md](docs/product/multi-cinema.md).

### 5. Contention tests and a measured load test

| Scenario | What it proves |
|---|---|
| A | 500 users hold the **same** seat at once: exactly 1 succeeds, 499 get a clean `409`, 0 server errors. 10 runs in a row on CI |
| B | Overlapping seat groups sent together: all-or-nothing, no deadlock |
| C | SePay webhooks under load: duplicates, bad signatures, wrong amounts, late payments, racing the expiry job |
| D | Worker killed after commit, SMTP down, storage unreachable: no lost ticket, no duplicate ticket |
| Shutdown | A real `SIGTERM` sent to a worker in the middle of a job |

k6 load test on one 4-core laptop (load generator, API, worker, Postgres and Redis on the same
machine), with a pool of 10 connections:

- mixed traffic at **150 iterations/s (≈243 req/s) with 0 % errors**;
- one sold-out "hot" showtime at 150 iterations/s with 0 % errors;
- **0 double-sold seats after all 40 runs**, checked by SQL after each run. 0 deadlocks.

The bottleneck was Node CPU, not Postgres. Full report with raw results: [load-test.md](docs/operations/load-test.md).

## Architecture

![Architecture: React SPA, NestJS API and worker, PostgreSQL, Redis, RustFS, SePay, TMDB, SMTP](docs/architecture/architecture.svg)

**PostgreSQL is the source of truth for seat state.** Redis carries queues, pub/sub and rate
limits. If Redis drops or restarts, the worst case is a late screen update, never a double sale,
because every hold and every payment is decided by row locks and constraints in Postgres.

- Booking sequence (hold → VietQR → SePay webhook → ticket): [sequence-booking.md](docs/architecture/sequence-booking.md)
- Seat hold, expiry, cancel and lock order: [sequence-hold.md](docs/architecture/sequence-hold.md)
- Database (47 tables): [erd.md](docs/architecture/erd.md), core tables: [erd-core.svg](docs/architecture/erd-core.svg)

## Booking lifecycle and tickets

```text
booking  PENDING ──► CONFIRMED | EXPIRED | NEEDS_REVIEW      (later: REFUNDED, EXCHANGED)
seat     AVAILABLE ──► HELD ──► SOLD          (HELD ──► AVAILABLE when a hold expires or is cancelled)
ticket   ISSUED ──► CHECKED_IN | VOID
```

- **Hold:** one transaction marks the seats `HELD` and creates a `PENDING` booking, all or nothing.
- **Confirm:** the SePay webhook (online) or a cash/card sale at the counter (POS) marks the seats
  `SOLD`, the booking `CONFIRMED` and issues one ticket per seat, in one transaction.
- **Expire or cancel:** a delayed BullMQ job (plus a sweep) or the customer ends the hold; the seats
  go back to `AVAILABLE` and every open seat map hears it over Socket.IO.
- **Tickets:** each carries a code signed with HMAC-SHA256, shown as a QR code. The worker renders
  the PDF, stores it in S3-compatible storage and emails it. At the door the signature is checked
  and a ticket gets in once (`ALREADY_USED` the second time). Only the booking's own account can
  read its tickets; anyone else gets `404`.

## Tech stack

| Area | Tools |
|---|---|
| API | NestJS 12, Prisma 7, PostgreSQL 16, Redis 7, BullMQ, Socket.IO (Redis adapter), zod, pino, Swagger |
| Web | React 19, TypeScript 6, Vite 8, Tailwind CSS 4, shadcn/ui, TanStack Query, React Router |
| Shared | `packages/shared`: status enums and zod schemas used by both API and web |
| Dev infrastructure | Docker Compose: Postgres, Redis, RustFS (S3-compatible), Mailpit |
| Testing | Jest 30, Testcontainers, Vitest, Playwright, k6 |
| Monorepo | pnpm workspaces, ESLint, Prettier, husky, lint-staged, commitlint, GitHub Actions |

## Run it locally

**Needs:** Node.js 24 (≥ 24.9), pnpm 12 (`corepack enable` picks the version from `package.json`),
Docker.

```bash
git clone https://github.com/viethung82nd/ticketify.git && cd ticketify
cp .env.example .env            # defaults already match docker-compose.yml
# optional, for real movies: set TMDB_READ_ACCESS_TOKEN in .env (see below)
docker compose up -d            # Postgres, Redis, RustFS (S3), Mailpit
pnpm install                    # also builds packages/shared and generates the Prisma client
pnpm db:deploy                  # migrations, including hand-written SQL constraints
pnpm db:seed                    # 2 cinemas, 4 rooms, accounts, prices, snacks; safe to re-run
pnpm dev                        # API + web in watch mode
pnpm --filter @ticketify/api dev:worker   # second terminal: hold expiry, ticket PDF and email
```

On a fresh clone, `pnpm install` took about 1.5 minutes and the seed (with TMDB) under a minute.

| URL | What |
|---|---|
| http://localhost:5173 | Web app |
| http://localhost:3000/docs | Swagger (every endpoint and error code) |
| http://localhost:3000/health | Health check for Postgres and Redis |
| http://localhost:8025 | Mailpit: ticket emails land here |

**Seed accounts** (development passwords from `.env.example`):

| Role | Email | Password | Start at |
|---|---|---|---|
| Customer | `user@ticketify.local` | `dev-user-password` | `/` |
| Counter staff (Sáng 08:00–14:00, Chiều 14:00–20:00) | `quay@ticketify.local` | `dev-staff-password` | `/staff/pos` |
| Counter staff (Tối 18:00–01:00) | `quay.toi@ticketify.local` | `dev-staff-password` | `/staff/pos` |
| Counter staff, any hour ("Ca test", dev only) | `quay.test@ticketify.local` | `dev-staff-password` | `/staff/pos` |
| Door staff | `soatve@ticketify.local` | `dev-staff-password` | `/staff/check-in` |
| Cinema manager (central) | `quanly@ticketify.local` | `dev-staff-password` | `/manager` |
| Cinema manager (Thủ Đức) | `quanly.thuduc@ticketify.local` | `dev-staff-password` | `/manager` |
| Admin | `admin@ticketify.local` | `dev-admin-password` | `/admin` |

A cashier opens a till only inside a rostered shift. The seed rosters the counter accounts from
yesterday to 14 days ahead: re-run the seed before a demo. To test the counter outside the real
shifts (01:00–08:00 cinema time), sign in as `quay.test@`: the dev seed gives it "Ca test"
00:00–23:59 every day.

**Movies come from TMDB.** The seed creates no fictional movies. With a free
[TMDB read access token](https://www.themoviedb.org/settings/api) in `TMDB_READ_ACCESS_TOKEN`, the
seed imports the movies now playing in Vietnam (about 20) with posters, and schedules the next 7
days for them. Without a token you get cinemas and rooms but no movies. Add one in `/admin/movies`,
or set the token and run `pnpm db:seed` again.

**Online payment** needs a SePay test-mode account and a public webhook URL (a tunnel). That
setup is in [sepay-setup.md](docs/operations/sepay-setup.md). The same document shows how to sign
and send a webhook yourself. Everything else works without SePay, including selling at the POS for cash.

The API refuses to start when an environment variable is missing or invalid, and lists each one.
Every variable is documented in [.env.example](.env.example).

## Tests and common commands

| Command | What it does |
|---|---|
| `pnpm lint` | ESLint (type-aware) and Prettier check |
| `pnpm typecheck` | `tsc --noEmit` in every package |
| `pnpm test:unit` | Unit tests, no Docker needed |
| `pnpm test:integration` | Integration tests against real Postgres and Redis (Testcontainers starts them) |
| `pnpm --filter @ticketify/api test:coverage` | Unit + integration with merged coverage; fails under 80 % overall or 90 % lines on core modules (bookings, payment, tickets, outbox) |
| `RUN_SCENARIO_TESTS=1 pnpm --filter @ticketify/api test:scenarios` | Contention scenarios A, B and C |
| `pnpm build && pnpm --filter @ticketify/web test:e2e` | Playwright: the full booking flow in a browser, payment by signed SePay webhook |
| `LOAD_DB=ticketify_load01 POOL_MAX=10 RATE=100 DURATION=2m load-tests/run.sh hot-showtime` | k6 load test on a throwaway database. Setup: [load-tests/README.md](load-tests/README.md) |

Every pull request runs lint, typecheck, unit tests, integration tests with the coverage gate, and a
build. Playwright runs when app code changes. The contention and failure scenarios (A–D, shutdown)
have their own workflows on Linux. Measured results: [load-test.md](docs/operations/load-test.md).

## Demo automation

A separate Playwright runner drives the real app (API, worker, web build) through six journeys on
its own database, checks every state it shows against the API, and records the demo video. No
payment gateway is involved: a booking is confirmed by a cash sale at the counter.

| Command | What it does |
|---|---|
| `pnpm demo:setup` | Create, migrate and seed the `ticketify_demo` database (TMDB token needed), snapshot it |
| `pnpm demo:check` | Readiness of Postgres, Redis, storage, the snapshot, ffmpeg |
| `pnpm demo:restore` | Restore the demo database from the snapshot, flush the demo Redis database |
| `pnpm demo:run` | Run every scenario fast, without video |
| `pnpm demo:record` | Run them recorded at 1080p with captions, then build the MP4s (needs `ffmpeg`) and `manifest.json` |
| `pnpm demo:validate` | Check the artifacts: present, non-empty, scenarios passed, no secret in logs |

Scenarios: discovery, customer booking (hold and cancel), two sessions racing for one seat (one
wins, the other gets `409`, the hold expires and the seat is released live), the counter sale to a
checked-in QR ticket, admin and cinema-manager scopes, and a technical segment. Details:
[demo.md](docs/development/demo.md).

## Project structure

```text
apps/
  api/            NestJS API and worker (main.ts, main.worker.ts)
    prisma/       schema, migrations (with hand-written SQL constraints), seed
    src/modules/  20 modules: bookings, payment, tickets, showtimes, staff, cinema-ops, realtime, ...
    test/         integration tests and contention scenarios
  web/            React SPA: customer site, /staff, /manager, /admin
    e2e/          Playwright tests
    demo/         Playwright demo runner: scenarios, recording, video composition
packages/
  shared/         enums and zod schemas shared by api and web
docs/             architecture, product rules, operations, development guide
load-tests/       k6 scripts, raw results and the SQL that checks for double sales
```

## Status and known limits

Stated plainly, so the rest can be taken at face value:

- **Personal project, runs locally.** No public deployment yet. A single-machine setup, not
  production and not high availability.
- **SePay in test mode only.** Verified with real webhooks from SePay test mode
  ([sandbox check](docs/operations/sepay-sandbox-check.md)), never with real money.
- **VNPay and MoMo were removed.** SePay is the only online payment. Old enum values and columns
  stay for historical rows.
- **No automatic refunds.** Refunds happen outside the system. An admin or manager then records
  them, through the `NEEDS_REVIEW` queue or the refund screen.
- **Email is at-least-once.** A customer may rarely get the same ticket email twice. In exchange,
  a ticket is never lost.
- **Load numbers come from one 4-core laptop** that also ran the load generator, so they are a lower
  bound. They include no real network latency, and login, payment and email were not part of the run.
- **The UI and most design docs are in Vietnamese.** Code, comments, commit messages and this
  README are in English.

## Documentation

| If you want to… | Read |
|---|---|
| See all docs and the suggested reading order | [docs/README.md](docs/README.md) |
| Understand the design | [architecture.svg](docs/architecture/architecture.svg) → [sequence-booking.md](docs/architecture/sequence-booking.md) → [erd.md](docs/architecture/erd.md) |
| Read the business rules | [use-cases.md](docs/product/use-cases.md), [staff.md](docs/product/staff.md), [multi-cinema.md](docs/product/multi-cinema.md), [scheduling.md](docs/product/scheduling.md) |
| Work on the code | [developer-guide.md](docs/development/developer-guide.md), [CONTRIBUTING.md](CONTRIBUTING.md), Swagger at `/docs` |
| Operate it | [sepay-setup.md](docs/operations/sepay-setup.md), [needs-review-queries.sql](docs/operations/needs-review-queries.sql), [security-review.md](docs/operations/security-review.md) |
| See how it was planned | [PLAN.md](docs/development/PLAN.md), [ROADMAP.md](docs/development/ROADMAP.md) |

## License

No open-source license has been chosen yet. The code is public for review. All rights reserved by
the author, [@viethung82nd](https://github.com/viethung82nd).

*This product uses the TMDB API but is not endorsed or certified by TMDB.*
