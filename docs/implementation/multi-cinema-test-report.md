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
