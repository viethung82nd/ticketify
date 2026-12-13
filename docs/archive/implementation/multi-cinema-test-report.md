# Multi-Cinema Operations — test report

Only commands that were actually run, with their real output. Integration tests run against
Testcontainers Postgres + Redis (fresh template DB with every migration applied), never the dev DB.

## Baseline (12/12/2026, before any change)

```
pnpm --filter @ticketify/api test:integration -- test/integration/cinemas
Test Suites: 2 passed, 2 total
Tests:       23 passed, 23 total
```

## Phase A + UC-M10 (12/12/2026, commit 5103f45)

```
pnpm --filter @ticketify/api test:integration -- test/integration/cinema-ops
foundation.int-spec.ts   Tests: 12 passed, 12 total
uc-m10-staff.int-spec.ts Tests: 12 passed, 12 total
```

Full regression run (`pnpm --filter @ticketify/api test:integration`, default workers):

```
Test Suites: 7 failed, 2 skipped, 41 passed, 48 of 50 total
Tests:       103 failed, 6 skipped, 786 passed, 895 total
```

Every failure was `error: sorry, too many clients already` (one Postgres container shared by
parallel Jest workers on this machine) or a 500 caused by it. The 7 suites rerun with
`--maxWorkers=2`:

```
Test Suites: 1 failed, 6 passed, 7 total
Tests:       4 failed, 152 passed, 156 total
```

The remaining failure, `delivery/emails.int-spec.ts` (4 tests), is `MailDeliveryError … timeoutError`:
SMTP on this machine does not answer (a plain TCP probe of the local Mailpit on :1025 also times
out). It does not involve any changed code; environment limitation, to be confirmed by CI.

## UC-M01 + UC-M03 (12/12/2026)

```
pnpm --filter @ticketify/api test:unit -- src/modules/showtimes/showtime-rules.spec.ts   Tests: 30 passed
pnpm --filter @ticketify/api test:unit -- src/config/env.schema.spec.ts                Tests: 61 passed
pnpm --filter @ticketify/api test:integration -- test/integration/cinema-ops/uc-m01      Tests: 15 passed, 15 total
pnpm --filter @ticketify/api test:integration -- test/integration/cinema-ops/uc-m03      Tests: 9 passed, 9 total
```

Full regression (`jest --config jest.integration.config.js --maxWorkers=3`, UC-M01 code, before UC-M03):

```
Test Suites: 2 failed, 2 skipped, 48 passed, 50 of 52 total
Tests:       6 failed, 6 skipped, 910 passed, 922 total
```

- `delivery/emails.int-spec.ts` (4): SMTP timeout, environment (as before).
- `catalog/showtimes.int-spec.ts` (2): exact-equality expectations lacked the new response fields
  `suggestedStartsAt` (preview) and `audio` (schedule). Expectations extended (nothing removed);
  rerun: 42/42 passed.

After UC-M03: `--maxWorkers=3 test/integration/{staff,schema,cinema-ops,booking}` →
16 suites, 277/277 passed (includes the ERD check of the new columns).
Unit: `pnpm test:unit` → 77 suites, 1257/1257 passed. `tsc --noEmit` clean, eslint clean.

## UC-M02 (12/12/2026)

```
pnpm --filter @ticketify/api test:integration -- test/integration/cinema-ops/uc-m02         Tests: 7 passed, 7 total
pnpm --filter @ticketify/api test:unit                                                      Tests: 1260 passed, 1260 total
pnpm --filter @ticketify/api test:integration -- test/integration/delivery/notifications test/integration/delivery/outbox   Tests: 18 passed, 18 total
```

## UC-M04 + UC-M05 (12/12/2026)

```
pnpm --filter @ticketify/api test:integration -- test/integration/cinema-ops/uc-m04     Tests: 7 passed, 7 total
Full regression after UC-M04 (jest --maxWorkers=3):
Test Suites: 1 failed, 2 skipped, 52 passed, 53 of 55 total
Tests:       4 failed, 6 skipped, 935 passed, 945 total      (the 4: delivery/emails SMTP timeout, environment)
pnpm --filter @ticketify/api test:integration -- test/integration/cinema-ops/uc-m05     Tests: 6 passed, 6 total
test/integration/booking/admin-reports + sales-report (MC-14b report change)             Tests: 25 passed, 25 total
test/integration/schema + test/integration/cinema-ops                                    Tests: 126 passed, 126 total
pnpm --filter @ticketify/api test:unit                                                   Tests: 1263 passed, 1263 total
apps/web: tsc --noEmit clean (new booking statuses mapped)
```

## UC-M06 (12/12/2026)

```
pnpm --filter @ticketify/api test:integration -- test/integration/cinema-ops/uc-m06 test/integration/staff   Tests: 19 passed, 19 total
```
(First run: 19 failed at boot — `ReferenceError: Cannot access 'ManagerDiscountDto' before initialization`
(decorator metadata of a class declared later). Fixed by declaring the DTO first; rerun 19/19.)

## UC-M09 (12/12/2026)

```
pnpm --filter @ticketify/api test:integration -- test/integration/cinema-ops/uc-m09
  first run: 2 failed, 3 passed — (1) test rows used DB time for created_at (fixed in the test),
  (2) 500: two tests reused one fake MoMo transId → payments_provider_provider_transaction_id_key (test data, fixed);
  then other-cinema list expected 403, the guard answers 404 CINEMA_NOT_FOUND (existing convention; test fixed)
pnpm --filter @ticketify/api test:integration -- test/integration/cinema-ops test/integration/payment test/integration/staff
  Tests: 282 passed, 282 total
```

## UC-M07 (12/12/2026)

```
pnpm --filter @ticketify/api test:integration -- test/integration/cinema-ops/uc-m07
  first run: 3 passed, 1 failed — history rows of one instant came back in random order (uuid v4 ids);
  fixed with a `seq` BIGSERIAL column ordered after created_at; rerun 4/4
jest (integration, maxWorkers=3) schema catalog staff booking cinema-ops   Test Suites: 31 passed; Tests: 547 passed
pnpm --filter @ticketify/api test:unit                                       Tests: 1264 passed
```

## UC-M08 (12/12/2026)

```
pnpm --filter @ticketify/api test:integration -- test/integration/cinema-ops/uc-m08   Tests: 4 passed, 4 total (first run)
jest (integration, maxWorkers=3) schema staff payment booking cinema-ops            Test Suites: 32 passed; Tests: 504 passed
pnpm --filter @ticketify/api test:unit                                                Tests: 1265 passed
```

## UC-M11 (12/12/2026)

```
pnpm --filter @ticketify/api test:integration -- test/integration/cinema-ops/uc-m11 test/integration/booking/sales-report
  first run: 2 passed, 1 failed (test helper: supertest request awaited before .buffer(); fixed in the test)
  rerun: Tests: 7 passed, 7 total
```

## UC-M12 (12/12/2026)

```
pnpm --filter @ticketify/api test:integration -- test/integration/cinema-ops/uc-m12   Tests: 4 passed, 4 total (first run)
pnpm --filter @ticketify/api test:integration -- test/integration/schema              Tests: 58 passed
pnpm --filter @ticketify/api test:unit -- src/shared-enums.spec.ts                   Tests: 39 passed
```

## Web screens (12/12/2026, commits 9a00287, 66c1f74, 0a17700, 666ad5c)

```
apps/web: npx tsc --noEmit -p tsconfig.json         no errors
apps/web: npx eslint src                            no errors
apps/web: npx vitest run                            Test Files: 23 passed (23)  Tests: 130 passed (130)
apps/web: pnpm build                                exit 0
```

New web tests: `pages/manager/cinema-ops-pages.test.tsx` (UC-M08 note count → difference →
explanation → PIN sent, exact body; wrong PIN message; UC-M12 rating filter request and respond
request), `components/staff/pos-reprint.test.tsx` (UC-M06: 409 REPRINT_NEEDS_APPROVAL opens the
manager approval, email + PIN + reason sent, checked-in refusal shown). `admin-nav.test.ts`
updated for the new admin page (15 → 16) with assertions for the manager "Vận hành" group.

## Dev database migrations (12/12/2026)

DATABASE_URL checked first: host localhost, port 5432, database ticketify (no env override).

```
npx prisma migrate status   → 10 not yet applied (20261212100000 … 20261212190000), no drift reported
npx prisma migrate deploy   → All migrations have been successfully applied.
npx prisma migrate status   → Database schema is up to date!
npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script
  → only reconciliation_lines_payment_id_fkey (ON DELETE SET NULL): pre-existing, from
    20261204090000_reconciliation on main, not part of this branch; left unchanged.
```

## Final regression (12/12/2026, after commit 666ad5c)

```
apps/api: pnpm test:unit
Test Suites: 78 passed, 78 total
Tests:       1268 passed, 1268 total

apps/api: jest --config jest.integration.config.js --maxWorkers=3   (all suites)
Test Suites: 1 failed, 2 skipped, 59 passed, 60 of 62 total
Tests:       4 failed, 6 skipped, 965 passed, 975 total
```

The only failing suite is `delivery/emails.int-spec.ts` (4 tests): SMTP timeout on this machine,
same as the baseline before any change (see above). Every cinema-ops, payment, staff, booking,
schema and security suite passed.

## CI on draft PR #106, first run, and fix (12/12/2026)

All jobs passed except `lint · typecheck · test · build`: one test failed,
`booking/showtime-pool-pressure.int-spec.ts` › "pool exhausted longer than maxWait". It expected
`{201: 1, 409: 1, 503: 8}` and got `{201: 1, 409: 8, 503: 1}`. Cause: the Phase A `StaffSessionGuard` reads
the account with a plain query. A plain query waits up to 5 s (`connectionTimeoutMillis`) for a pool
connection, instead of the transactions' 2 s `maxWait`. Fix: run the lookup in a transaction with that
maxWait (MC-57).

```
pnpm test:integration -- test/integration/booking/showtime-pool-pressure test/integration/cinema-ops/foundation   Tests: 14 passed
pnpm test:unit                                                                                                  Tests: 1268 passed
jest integration, all suites   Test Suites: 1 failed, 2 skipped, 59 passed   Tests: 4 failed, 6 skipped, 965 passed (emails SMTP only)
```

CI rerun on 4464842: all 6 jobs passed (lint · typecheck · test · build, commitlint, E2E booking flow, scenarios A–C, scenario D delivery, worker shutdown).
