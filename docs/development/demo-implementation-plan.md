# Demo automation: implementation plan

Plan and findings behind the portfolio demo (`pnpm demo:*`). How to run it: [demo.md](demo.md).
Written after reading the code on 14/12/2026 (branch `feature/demo-automation`, base `9a2a201`).

## 1. Findings from the code

| Area | What the code does | Consequence for the demo |
|---|---|---|
| Monorepo | pnpm workspaces: `apps/api` (NestJS 12, Prisma 7), `apps/web` (React 19, Vite 8), `packages/shared` (zod schemas, enums) | Runner lives in `apps/web/demo` (Playwright is installed there); database tooling in `apps/api` (Prisma, `pg`, `ioredis`, argon2) |
| E2E | `apps/web/e2e`: one Playwright spec, real API + `vite preview`; plays SePay with a signed webhook | Reused: selectors (`data-seat`, `data-date`, labels), the "API + preview" server setup. The signed-webhook helper is **not** reused (see §2) |
| Seat holds | `booking.service.ts`: one transaction, `showtime_seats … FOR UPDATE NOWAIT ORDER BY seat_id`, seats `HELD` + booking `PENDING`, all or nothing; loser gets `409` | Concurrency is shown with two real sessions and checked on the API (`GET /showtimes/:id/seats`, a direct `POST /bookings` → `409 SEAT_UNAVAILABLE`) |
| Redis | Socket.IO Redis adapter, BullMQ queues, rate limits. **Holds are not stored in Redis** | The demo and its captions say so; nothing claims a "Redis reservation" |
| Realtime | `seat:held` / `seat:released` / `seat:sold` emitted after commit; signed-in clients do not poll | The demo captures Socket.IO frames to prove a change was pushed, not re-fetched |
| Expiry | Delayed BullMQ job per booking + sweep in the worker (`main.worker.ts`); `HOLD_TTL_SECONDS`, `PAYMENT_GRACE_SECONDS` | Demo runs the worker with a 30 s hold and no grace, then waits for the booking to be `EXPIRED` |
| States | `BookingStatus` PENDING → CONFIRMED / EXPIRED / NEEDS_REVIEW (+ REFUNDED, EXCHANGED); `ShowtimeSeatStatus` AVAILABLE / HELD / SOLD / BLOCKED; `TicketStatus` ISSUED / CHECKED_IN / VOID | Only these states are shown or asserted |
| Payment | SePay only (VietQR transfer + HMAC-signed webhook). VNPay and MoMo were removed (enum values kept for old rows) | **No gateway in the demo.** The API runs without SePay settings; the pay button is never pressed |
| Confirmation without a gateway | `POST /staff/pos/bookings/:id/checkout`: cash at the counter confirms the booking, marks seats SOLD and issues tickets in one transaction | Scenario 04 confirms a booking this way: a real business path, not a simulated callback |
| Tickets | Ticket code + HMAC-SHA256 signature (`ticket-token.ts`) → QR PNG; `GET /staff/bookings/:id/print` returns tickets with QR; `POST /tickets/check-in` returns a verdict | Scenario 04 checks the QR images, a forged signature (`NOT_FOUND`), check-in (`OK`) and re-entry (`ALREADY_USED`) |
| Ownership | `GET /bookings/:id/tickets` is filtered by the caller; another account gets `404` | Checked in scenario 04 |
| RBAC | Roles USER, POS_STAFF, TICKET_CHECKER, CINEMA_MANAGER, ADMIN (+ legacy STAFF); managers/staff bound to cinemas, filtered in SQL, another cinema → `404`. Managers may read `/admin/users` (scoped) by design | Scenario 05 uses `/admin/showtimes` (ADMIN only) for the 403 check |
| Doors | Check-in opens 25 min before the start | Scenario 04 creates its own show 20 min ahead in an empty room |
| Seed | `prisma/seed.ts`: idempotent upserts, real movies from TMDB (token needed), a week of showtimes from "now" | Demo seed = the same seed on the demo database, plus a second customer and an empty "Phòng Demo" |
| Load tests | k6 scripts and raw results in `load-tests/`, report in `docs/operations/load-test.md` | Only those measured numbers appear on the slides |
| Video | Playwright `recordVideo` (WebM/VP8). No system FFmpeg on the dev machine; Playwright's bundled ffmpeg has no H.264 | MP4 needs a system `ffmpeg`; without it the manifest marks the MP4s blocked |

## 2. What is deliberately not done

- No payment page, no signed webhook, no `UPDATE` to force a state. Online payment stays out of the
  demo; the counter sale is the confirmation path shown.
- No DOM manipulation of the app: the overlay (cursor, captions, cards) is drawn in its own
  elements and never changes the app's state. State is asserted on the API.
- No new dependency. No change to application code.

## 3. Reused utilities

- Selectors and flows from `apps/web/e2e/booking-flow.spec.ts` (login form, `data-date`, seat map,
  "Tiếp tục", booking timer).
- The e2e server pattern (built API + `vite preview`) and the seed (`prisma/seed.ts`,
  `prisma/seed/data.ts` `buildRoomLayout`).
- Shared response types from `@ticketify/shared` (`Booking`, `TicketPrint`, `CheckInResponse`…).
- The local-only guard idea of `scripts/load-test-seed.ts` (`ticketify_load…` databases only).

## 4. Files

```text
apps/api/prisma/demo/config.ts       demo database, Redis db, bucket, ports, password, hold TTL (one place)
apps/api/prisma/demo/guard.ts        refuses anything that is not the local demo (+ guard.spec.ts)
apps/api/scripts/demo.ts             check | setup | reset
apps/web/demo/playwright.demo.config.ts   API + worker + web build on the demo env; projects run / record
apps/web/demo/support/stage.ts       recorded session: cursor, captions, title cards, log capture
apps/web/demo/support/api.ts         backend checks (login, seat map, booking, showtime pick)
apps/web/demo/support/flows.ts       UI sign-in, "no browser problems" assertion
apps/web/demo/support/demo-reporter.ts   results per scenario → compose
apps/web/demo/compose.ts             clips → MP4s (ffmpeg) + manifest.json
apps/web/demo/validate.ts            artifacts, secrets, README placeholder
apps/web/demo/scenarios/01…06-*.spec.ts
```

## 5. Scenarios and dependencies

| # | Scenario | Accounts | Needs |
|---|---|---|---|
| 01 | Discovery: home → catalogue → movie → day → showtime → seat map | guest | seeded movies with showtimes tomorrow |
| 02 | Customer booking: sign in → 2 seats → hold (PENDING, seats HELD) → cancel (EXPIRED, seats AVAILABLE) | customer A | — |
| 03 | Concurrency: two sessions race for one seat; one PENDING, one 409; direct API call 409; worker expires the hold; `seat:released` pushed; the other customer takes the seat | customers A and B | worker running, 30 s hold |
| 04 | Lifecycle without a gateway: admin schedules a show 20 min ahead → cashier holds and sells for cash (CONFIRMED, SOLD, 2 ISSUED tickets with QR) → ownership 404 → forged QR refused → door check-in OK, re-scan ALREADY_USED | admin, cashier, door staff, customer A | "Phòng Demo"; not between 23:35 and 00:00 (the door lists today only) |
| 05 | Management: admin dashboard, bookings, movies; manager schedule grid; API: own cinema 200, other cinema 404, admin-only 403/403/401 | admin, manager, customer A | — |
| 06 | Technical slides from the code and measured results | — | — |

Scenarios use different movies (01/02/03) so none sees another's seats; each run starts from
`pnpm demo:restore` (named `demo:reset` until the live demo data took that name).

## 6. Environment

Docker Compose services (Postgres, Redis, S3, Mailpit), a TMDB token for `demo:setup`, Chromium for
Playwright. Isolation: database `ticketify_demo` (+ snapshot `ticketify_demo_template`), Redis
logical database 13, bucket `ticketify-demo`, API on 3200, web on 4273. The API and worker start
from a folder with no `.env` above it, so dev secrets (SePay) never reach them.

## 7. Recording strategy

Playwright `recordVideo` per browser context at 1920 × 1080 (two 960 × 1080 contexts side by side
for scenario 03). Contexts are closed before the video is saved, so files are final. Presentation
pauses exist only in the `record` project; `run` executes the same steps at full speed. `compose.ts`
normalises every clip to H.264 1080p30, stacks scenario 03, joins the main video and the short
clips, and writes `manifest.json` with each artifact's size and each scenario's verified facts.

## 8. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Reset drops the wrong database | Guard: local host, name `ticketify_demo…` (never `_template`), Redis db 1–15, not production, `--confirm-demo`; unit tested |
| Seeded showtimes run out (planned from the seed date) | `demo:check`/`reset` refuse when fewer than 3 movies have showtimes > 24 h ahead: rerun `demo:setup` |
| TMDB unavailable | `demo:setup` fails with the reason; the snapshot keeps working without TMDB |
| Race outcome is random | The scenario asserts "exactly one" and follows whichever session won |
| Real-time timing | Waits on state (API polling, DOM attribute, Socket.IO frame), never fixed sleeps for correctness |
| Check-in window | The show is created 20 min ahead (doors open at 25 min); scenario skips itself near midnight with the reason |
| No FFmpeg | Clips stay WebM; manifest marks MP4s `blocked` with the fix; `pnpm demo:compose` retries |
| Secrets in artifacts | Logs redact JWTs, Bearer tokens and password/token/secret fields; `demo:validate` scans every text artifact for tokens, the dev `.env` secret values and the demo password |

## 9. Acceptance criteria

- `demo:setup`, `demo:restore` repeatable; unsafe targets refused.
- `demo:run` and `demo:record`: every scenario passes with its facts verified on the API.
- `manifest.json` lists every artifact with a non-zero size; videos generated, or blocked with the
  reason.
- `demo:validate` passes: no failed scenario, no secret in a text artifact, README placeholder marked.
- Existing lint, typecheck, unit and e2e checks still pass.
