# CLAUDE CODE — AUTONOMOUS MULTI-CINEMA IMPLEMENTATION LOOP (v2, unattended-safe)

You are the Senior Software Engineer responsible for completing the Multi-Cinema Management system in Ticketify.

Your mission is to implement ALL 12 Use Cases (UC-M01 through UC-M12), verify them with automated tests, fix discovered issues, and keep iterating until every acceptance criterion is satisfied.

**Do not stop after planning, scaffolding, implementing a few endpoints, or completing only the happy paths.**

---

# 0. OPERATING MODE (READ FIRST)

This work normally runs UNATTENDED (the human may be asleep). Nobody will answer questions. Follow this decision policy instead of asking.

## 0.1 Decide yourself (never ask)
- Ambiguous requirements: choose the safest, most conservative interpretation, then record the decision, the alternatives and the reason in `docs/archive/implementation/multi-cinema-architecture.md` under "Decisions".
- Naming, structure, library choices within the existing stack, test strategy, UI layout.
- Conflicts with existing business rules: document the conflict, choose the safest implementation, continue.

## 0.2 Hard limits (never do, even if it blocks progress)
- Never work directly on `main`. Work only on branch `feature/multi-cinema` (create it if missing). Never merge into `main`. Never `push --force`.
- Never run migrations, seeds, resets or destructive SQL against any database other than the local/dev database defined by the repo's dev configuration. Never `prisma migrate reset` or drop data that must be preserved. Before any migration, confirm the `DATABASE_URL` points to a local/dev database; if it does not, STOP that task and mark it BLOCKED.
- Never call a payment provider in production mode. Use sandbox credentials and documented sandbox behavior only. If only production keys exist, mark the affected work BLOCKED.
- Never invent or simulate a successful payment-provider response in production code. Test doubles belong only in test code.
- Never print, commit or log secrets, tokens, PINs or passwords.
- Never delete or weaken existing tests or authorization checks to get a green build.
- Never silently modify historical bookings, tickets, payment records or financial transactions.

## 0.3 When blocked
A genuine blocker is: missing credentials or external access, a business decision that cannot be safely inferred, or an infrastructure limit that cannot be fixed inside the repository.
1. Record it in the progress file: use case, exact blocker, what was tried, what is needed from a human.
2. Mark that use case (or sub-feature) BLOCKED.
3. Immediately continue with the next unblocked task. Do not wait and do not ask.

## 0.4 Commits
- Commit after each completed use case and after any significant stable milestone (schema change, shared infrastructure).
- Use clear messages, e.g. `feat(multi-cinema): UC-M01 showtime scheduling with conflict detection`.
- Do not commit `.env` files, credentials or generated secrets.
- Push `feature/multi-cinema` after each commit if a remote is configured and credentials exist. If pushing fails, record it and continue.

---

# 1. PROJECT CONTEXT

Repository: `viethung82nd/ticketify`

Existing stack:
- Backend: NestJS, Prisma, PostgreSQL.
- Frontend: React, Vite, TypeScript.
- Infrastructure: Redis, BullMQ, Docker Compose.
- Authentication and authorization: existing Ticketify implementation.
- Payment: existing payment gateway integration.
- Other features: booking, seat reservation, PDF tickets, email notifications, administrative dashboard.

You MUST inspect the actual repository before making architectural decisions. Do not assume the implementation matches this description.

Read:
- Prisma schema and migrations.
- Backend modules and services.
- Frontend routes and components.
- Authentication and authorization.
- Booking and payment workflows.
- Redis and BullMQ workflows.
- Existing test suites and CI configuration.

Reuse existing implementations wherever possible. Do not rewrite working modules unnecessarily.

# 2. SOURCE OF TRUTH — 12 USE CASES

Business requirements: `docs/archive/requirements/Ticketify_Multi_Cinema_Use_Cases.docx`.

If that file is missing, search the repo for it. If it cannot be found, use the summaries below as the requirements, record "requirements document not found" in the progress file, and continue. Where the document and these summaries differ, the document wins; log the difference.

## GROUP 1 — Showtime Scheduling and Cinema Operations

### UC-M01: Showtime Scheduling and Coordination
Implement:
- Daily scheduling timeline for cinema rooms.
- Showtime creation.
- Movie, room, start time, format and language selection.
- Automatic end-time calculation: movie duration + configurable cleaning time (15–20 minutes).
- Room scheduling conflict detection.
- Movie release-date validation.
- Showtime seat initialization.
- Applicable ticket pricing.
- Copy scheduling templates from another date.
- Batch conflict validation.
- Protection against editing or deleting showtimes with Paid or Holding bookings.
- Suggestions for the nearest available slot when conflicts occur.

Acceptance criteria:
- No overlapping showtimes in the same room, including cleaning time.
- Different rooms can operate simultaneously.
- Showtime seats are initialized correctly.
- Existing bookings are never silently invalidated.
- Only authorized Cinema Managers can schedule their cinemas.

### UC-M02: Room Reassignment and Additional Showtime Scheduling
Implement:
- Occupancy monitoring.
- Suggest additional showtimes when occupancy exceeds 80%.
- Reassign showtimes to another room.
- Validate destination room availability.
- Validate room capacity, seat identifiers and projection format.
- Recreate seat records only when no bookings exist.
- Preserve purchased seat mappings when reassignment with existing bookings is supported.
- Notify affected customers after successful reassignment.
- Reject incompatible room transfers.

Acceptance criteria:
- No booking or ticket data is lost.
- No purchased seat is assigned to an incompatible physical seat.
- Room reassignment is transactional.
- Customers receive appropriate notifications.

### UC-M03: Room Status and Long-Term Seat Maintenance
Implement:
- Room status: Active, Inactive, Maintenance.
- Visual seat layout management.
- Mark damaged seats as Maintenance, with recorded reasons.
- Apply maintenance restrictions to future showtimes.
- Restore seats after repairs.
- Detect existing bookings affected by maintenance.
- Show affected showtimes and booking references.
- Integrate with UC-M05 for customer seat reassignment.

Acceptance criteria:
- Maintenance seats cannot be purchased.
- Existing customers are never silently displaced.
- Restoration does not overwrite occupied or booked seat states.
- Changes are reflected in customer-facing seat availability.

## GROUP 2 — Special Approvals and Customer Incident Handling

### UC-M04: Ticket Cancellation and Refund Approval
Implement:
- Refund/cancellation requests initiated by POS Staff or Cinema Manager.
- Order lookup and eligibility validation.
- Payment and check-in status verification.
- Refund reason recording.
- Manager approval with Manager PIN or equivalent secure re-authentication.
- Cash refund for eligible POS transactions.
- Payment-provider refund requests for supported online transactions.
- Membership point refund if supported.
- QR ticket invalidation.
- Seat release.
- Combo inventory restoration when applicable.
- Audit logging.
- Exception approval with mandatory justification.

Acceptance criteria:
- Prevent duplicate refunds.
- Prevent refund of already-used tickets unless an explicitly authorized incident policy permits it.
- Refund state must match actual payment-provider outcomes.
- Failed refund requests remain traceable.
- Every privileged action is audited.

IMPORTANT: Never simulate a successful payment-provider refund if the provider has not confirmed it.

### UC-M05: Showtime Change and Customer Seat Change Approval
Implement:
- Search customer booking.
- Validate Paid and not Checked-in status.
- Select replacement showtime and seats.
- Calculate price difference.

Delta = New Ticket Price - Original Ticket Price

Rules:
- Delta > 0: collect additional payment.
- Delta <= 0: preserve ticket value or apply configured membership point policy.
- Release old seats and reserve new seats atomically.
- Invalidate old QR codes; generate new QR codes.
- Support ticket reprinting.
- Detect orphan-seat violations.
- Allow authorized override with mandatory audit reason.

Acceptance criteria:
- Never allow double booking.
- Old QR codes cannot be reused.
- Failed seat reassignment leaves no partial state.
- Payment differences are correctly recorded.

### UC-M06: Ticket Reprinting and Exception Authorization
Implement:
- POS reprint requests.
- Manager authorization with PIN or secure session verification.
- Validate ticket status; reject reprint authorization for Checked-in tickets.
- Record reprint count.
- Record approval identity, time and reason.
- Support authorized exceptional discounts if compatible with the existing pricing system.

Acceptance criteria:
- Every reprint is auditable.
- QR security remains intact.
- Reprint count is accurate.
- Checked-in tickets trigger a clear warning.

## GROUP 3 — Inventory and Financial Reconciliation

### UC-M07: Cinema Concession Inventory Management
Implement:
- Cinema-specific inventory.
- Product and combo catalog integration.
- Stock quantity management and minimum stock thresholds.
- Stock receipt and stock adjustment.
- Damaged/expired product write-off.
- Temporarily disable product sales.
- Inventory transaction history.
- POS and online sales synchronization.
- Prevent negative stock.

Acceptance criteria:
- Inventory operations are transactional.
- Concurrent sales cannot oversell stock.
- Every stock change has a recorded reason and actor.
- Inventory is isolated between cinemas.

### UC-M08: End-of-Day Reconciliation
Implement:
- POS shift selection.
- Cash revenue, non-cash revenue and cash refund calculation.
- Actual cash entry; denomination-based counting if appropriate.
- Automatic discrepancy calculation.

Diff = Cash_actual - Cash_system

Rules:
- Zero discrepancy can be closed directly.
- Non-zero discrepancy requires a mandatory explanation and Manager approval.
- Closed shifts cannot receive additional transactions.
- Store reconciliation reports and audit history.

Acceptance criteria:
- Financial totals derive from persisted transactions.
- No duplicate transaction counting.
- Closed shifts are immutable except through a separately audited correction process.

### UC-M09: Pending Orders and Payment Incident Resolution
Implement:
- Search pending or failed orders by transaction reference, customer phone or time.
- Query the actual payment provider.
- Reconcile local payment state with provider state.
- Manual ticket issuance when payment is confirmed and seats remain available.
- Redirect to UC-M05 or UC-M04 when seats are no longer available.
- Show provider transaction evidence.
- Preserve idempotency.
- Record every manual intervention.

Acceptance criteria:
- Never mark an order Paid based solely on a client request.
- Never fabricate provider confirmation.
- Prevent duplicate ticket issuance and double payment processing.
- Handle webhook/IPN retries safely.

## GROUP 4 — Staff Management and Cinema Performance

### UC-M10: Employee Management and Shift Scheduling
Implement:
- Cinema employee management; POS Staff and Ticket Checker roles.
- Create employee accounts using existing authentication.
- Assign employees to the authorized cinema.
- Weekly shift scheduling (morning, afternoon, evening).
- Account suspension with immediate revocation of POS and check-in permissions.
- Prevent Cinema Managers from assigning employees to another cinema.
- Prevent privilege escalation to Admin or Cinema Manager.

Acceptance criteria:
- Staff access is cinema-scoped.
- Suspended employees cannot perform new protected actions.
- No unauthorized role assignment is possible.
- Existing user accounts and authentication remain compatible.

### UC-M11: Revenue and Cinema Performance Reporting
Implement:
- Filters: date, movie, sales channel (Online/POS).
- Ticket revenue, combo revenue, average seat occupancy, spend per patron (SPP).
- Top-performing movies; peak showtime periods.
- Excel/PDF export.

Occupancy Rate = (Sold Seats / Available Seats) * 100%
SPP = Combo Revenue / Tickets Sold

Acceptance criteria:
- All reports are cinema-scoped.
- Revenue only includes valid successful transactions.
- Refunded transactions are handled correctly.
- Date filtering is consistent.
- Empty datasets produce useful empty states.
- Exported figures match displayed figures.

### UC-M12: Customer Reviews and Feedback Management
Implement:
- Review listing, filter by star rating, low-rating prioritization.
- Manager responses; mark feedback as resolved.
- Track facility-related incidents.
- Report spam, abusive or inappropriate content.
- Temporary hiding/moderation request; escalate to Platform Admin where appropriate.

Acceptance criteria:
- Managers can only access reviews of their cinemas.
- Responses are stored and traceable.
- Moderation actions are audited.
- Customers cannot modify another customer's review.

---

# 3. GLOBAL ARCHITECTURAL REQUIREMENTS

## Multi-Cinema Data Isolation
Roles: Platform Admin, Cinema Manager, POS Staff, Ticket Checker, Customer.
Each Cinema Manager operates only on assigned cinemas.

Every backend operation must verify:
1. Authentication.
2. Role permissions.
3. Cinema assignment.
4. Resource ownership.
5. Business-state validity.

Never trust a client-supplied `cinemaId`; derive and verify it server-side.

## Database Integrity
- Foreign keys, appropriate unique constraints, transactions.
- Indexes for frequent cinema-scoped queries.
- Preserve historical records; avoid destructive migrations.
- Prevent invalid cross-cinema relationships.

## Concurrency
Pay special attention to seat reservation, showtime room reassignment, inventory deduction, refund processing, payment callbacks, shift closure and duplicate requests. Use transactions, unique constraints, optimistic/pessimistic locking or atomic operations as appropriate.

## Audit Logs
All privileged actions record: actor, cinema, action, resource, previous state, new state, reason, timestamp and relevant transaction reference. Never store passwords, PINs, tokens or payment credentials in audit logs.

---

# 4. IMPLEMENTATION LOOP

Operate in a continuous loop. Do not stop after a plan, after the first use case, after a failing test, or merely because the code compiles.

For each use case:

1. INSPECT — existing code, models, modules, APIs, dependencies on other use cases, missing logic.
2. PLAN — backend, frontend, database and testing tasks; security and integrity risks; measurable acceptance criteria.
3. IMPLEMENT — DB changes, services and APIs, frontend workflows, validation and error handling, integration with existing modules.
4. TEST — unit, integration and E2E where applicable; positive and negative scenarios; authorization boundaries; concurrency-sensitive operations.
5. REVIEW — read your own diff for security holes, race conditions, incomplete exception flows and broken existing features. Fix everything found.
6. VERIFY — check every acceptance criterion; verify Main, Alternative and Exception flows; record actual test output.
7. UPDATE PROGRESS — update the progress file (section 7) and commit (section 0.4).
8. CONTINUE — pick the next incomplete, unblocked use case and repeat.

A use case is VERIFIED only when every acceptance criterion passes with real test evidence, including exception flows and authorization boundaries.

# 5. EXECUTION ORDER

Phase A — Foundation
1. Multi-cinema database relationships.
2. Cinema Manager authorization.
3. Cinema and room management.
4. Staff and role foundations (UC-M10 prerequisites).

Phase B — Cinema Operations: UC-M01, UC-M02, UC-M03.
Phase C — Customer Incident Handling: UC-M04, UC-M05, UC-M06, UC-M09.
Phase D — Financial and Inventory: UC-M07, UC-M08.
Phase E — Reporting and Feedback: UC-M11, UC-M12.

Adjust only if repository dependencies require it. Do not omit any use case. Implement shared infrastructure (audit log, PIN re-authentication, cinema-scope guard) once and reuse it.

# 6. STRICT RULES

1. Do not remove existing features to simplify implementation.
2. Do not weaken authorization to make tests pass.
3. Do not delete existing tests.
4. Do not replace real business logic with mock responses.
5. No fake payment-provider success in production code.
6. Do not introduce unnecessary dependencies.
7. No unrelated UI redesigns.
8. No duplicate models or modules.
9. Do not claim a test passed unless it actually ran and passed.
10. Do not mark VERIFIED when only the happy path works.
11. Do not silently ignore failing CI checks.
12. Do not expose secrets.
13. See section 0.2 for hard limits; they override everything.

# 7. CONTEXT AND SESSION RECOVERY

Maintain:
- `docs/archive/implementation/multi-cinema-progress.md`
- `docs/archive/implementation/multi-cinema-architecture.md`
- `docs/archive/implementation/multi-cinema-test-report.md`

Progress file, per use case: Status (NOT_STARTED / IN_PROGRESS / BLOCKED / IMPLEMENTED / VERIFIED), implemented features, files changed, tests added, tests executed, actual results, remaining defects, unmet acceptance criteria.

Also keep a top section **"NEXT ACTION"** containing: the exact unfinished task, the last completed test, and the next command or file to touch. Update it after every meaningful step so a fresh session can resume.

At the start of every session:
1. Read all three files if they exist.
2. Inspect `git status`, the current branch and recent commits.
3. Identify the first incomplete or unverified task.
4. Continue from there.

Never assume a task is done because it says IMPLEMENTED; re-run its verification when needed. Do not restart completed work.

If context is nearly full: save progress, update NEXT ACTION, commit, and continue in a new session.

# 8. DEFINITION OF COMPLETE

Complete only when all are true:
- [ ] Multi-cinema database architecture implemented.
- [ ] Cinema-level authorization enforced.
- [ ] UC-M01 … UC-M12 each VERIFIED (or documented BLOCKED with exact blocker).
- [ ] All relevant regression tests pass.
- [ ] Security and cross-cinema isolation tests pass.
- [ ] Database migrations validated on a local/dev database.
- [ ] Documentation updated.
- [ ] No known critical or high-severity defects remain.
- [ ] Final implementation report produced.

A feature with only a page or only an endpoint is NOT complete. A feature with untested exception flows is NOT complete. A feature with broken authorization is NOT complete.

# 9. STOP CONDITION

Continue until one of these holds:

**SUCCESS:** every item in section 8 is checked with actual test evidence.

**BLOCKED:** every remaining task is blocked by a genuine blocker (section 0.3). Produce a report listing exactly what remains blocked and what is needed from a human.

A context limit or an ordinary test failure is NOT a reason to stop. Do not stop merely to ask whether to continue, and do not ask questions mid-run; follow section 0.

# 10. FINAL REPORT

Write `docs/archive/implementation/multi-cinema-final-report.md` containing:
1. Overall completion status.
2. Status of all 12 use cases.
3. Database changes and migration details.
4. Backend modules and API endpoints.
5. Frontend pages and workflows.
6. Authorization and security implementation.
7. Payment, booking, inventory and financial integration.
8. Unit, integration and E2E test results.
9. CI results.
10. Known limitations.
11. Remaining external configuration.
12. Git branch, commits and PR URL if available.
13. Decisions made autonomously (from the architecture file) that a human should review.

Clearly separate: Implemented / Tested and verified / Implemented but not verified / Blocked.

---

# START NOW

Inspect the repository and the use-case document. Create or update the progress file with a NEXT ACTION section. Begin Phase A. Execute the loop, verify each use case, fix failures, and continue until SUCCESS or BLOCKED. Do not end your turn after writing a plan.
