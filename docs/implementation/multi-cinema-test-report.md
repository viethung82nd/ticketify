# Multi-Cinema Operations — test report

Only commands that were actually run, with their real output. Integration tests run against
Testcontainers Postgres + Redis (fresh template DB with every migration applied), never the dev DB.

## Baseline (12/12/2026, before any change)

```
pnpm --filter @ticketify/api test:integration -- test/integration/cinemas
Test Suites: 2 passed, 2 total
Tests:       23 passed, 23 total
```
