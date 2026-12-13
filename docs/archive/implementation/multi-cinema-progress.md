# Multi-Cinema Operations — progress

## NEXT ACTION

- All twelve use cases are implemented with API, web screens and tests; migrations applied to the local dev DB; final report written (`multi-cinema-final-report.md`).
- Remaining for a human: review the decisions listed in the final report, real gateway sandbox credentials (UC-M09 query, UC-M04 provider refunds stay BLOCKED by design), check CI on the draft PR, merge decision.
- Last completed test: full regression after 666ad5c (unit 1268/1268; integration 965 passed, 4 failed = emails SMTP environment only); web 130/130, build OK.

## Session log

- 12/12/2026 session 3: UC-M06–M09, M11, M12 backend; all web screens; dev DB migrations; final regression; final report.
- 12/12/2026 session 2: UC-M01 and UC-M03 backend + tests (commits below).
- 12/12/2026 session 1: read MASTER_PROMPT, the docx (UC-M01–M11; **UC-M12 missing from the docx**, MASTER_PROMPT summary used, decision MC-1), inspected repo; wrote architecture + gap analysis. Phase A + UC-M10 backend committed (5103f45) and pushed.

## Status

| UC | Status | Notes |
|---|---|---|
| Phase A foundation | VERIFIED | 12/12 integration; PIN form on profile |
| UC-M01 | API VERIFIED · web IMPLEMENTED (typecheck/build only) | 15/15 integration; web: schedule board (copy with preview, edit start/audio) |
| UC-M02 | API VERIFIED · web IMPLEMENTED (typecheck/build only) | 7/7 integration; web: occupancy board + reassign; room-change email not sent (in-app, MC-34) |
| UC-M03 | API VERIFIED · web IMPLEMENTED (typecheck/build only) | 9/9 integration; web: room status + seat map maintenance |
| UC-M04 | API VERIFIED (counter/manual) · web IMPLEMENTED (typecheck/build only) · gateway refund BLOCKED (MC-9) | 7/7 integration; web: POS request, manager queue, refund now |
| UC-M05 | API VERIFIED · web IMPLEMENTED (typecheck/build only) | 6/6 integration; web: exchange with seat picker, quote, PIN |
| UC-M06 | VERIFIED (API + web test) | 4/4 integration + web test; POS reprint approval + special discount |
| UC-M07 | API VERIFIED · web IMPLEMENTED (typecheck/build only) | 4/4 integration; web: stock, movements, pause, history |
| UC-M08 | VERIFIED (API + web test) | 4/4 integration + web test; staff till tab, manager close |
| UC-M09 | API VERIFIED with fake gateway · real sandbox NOT VERIFIED · web IMPLEMENTED (typecheck/build only) · ZaloPay BLOCKED | 5/5 integration (fake MoMo over HTTP); web queue + query |
| UC-M10 | API VERIFIED · web IMPLEMENTED (typecheck/build only) | 12/12 integration; web: employees + weekly roster |
| UC-M11 | API VERIFIED · web IMPLEMENTED (typecheck/build only) | 3/3 integration; web: presets, figures, peak hours, xlsx/pdf export |
| UC-M12 | VERIFIED (API + web test) | 4/4 integration + web test; customer form, public list, manager actions, admin moderation |

## Details per use case

### Phase A foundation — IMPLEMENTED (API)

- Features: `cinema_staff` (MC-3) with room scope = all rooms of the cinema; `StaffSessionGuard` (MC-4); manager PIN + `ManagerApprovalService` (MC-5, MC-6); `audit_logs.cinema_id` (MC-7).
- Files: migration `20261212100000_cinema_ops_foundation`; `common/guards/staff-session.guard.ts`; `common/room-scope.ts`; `infra/audit/audit-log.ts`; `modules/cinema-ops/manager-approval.service.ts`; `modules/users/{me.controller,profile.service,dto/profile.dto}.ts`; `packages/shared/src/schemas/cinema-ops.ts`; `docs/architecture/erd.md`.
- Tests: `test/integration/cinema-ops/foundation.int-spec.ts` (12) — scope by cinema, new room in scope, one cinema per employee (DB), locked token → 401, demoted manager → 403, customers unaffected, PIN set rules, approve/deny (wrong PIN, other cinema, staff own PIN, other cinema's manager email), PIN not set → 409, locked approver, 5 wrong → 429, right PINs don't consume the limit.
- Result: 12/12 passed.
- Remaining: web form to set the PIN.

### UC-M10 — IMPLEMENTED (API)

- Features: list / create / update / lock / unlock employees of the cinema; weekly shifts (replace a week atomically), `/staff/my-shifts`.
- Files: migration `20261212110000_staff_shifts`; `modules/cinema-ops/{employees.service,manager-staff.controller,dto/staff.dto}.ts`.
- Tests: `test/integration/cinema-ops/uc-m10-staff.int-spec.ts` (12) — create + real login + scope + audit; ADMIN/CINEMA_MANAGER refused (403 ROLE_NOT_ALLOWED); cinemaId in body 400 / other cinema path 404; duplicate email 409; role change audited, escalation refused; other cinema's employee 404 on update/lock/unlock; suspension revokes POS + check-in for old tokens and refresh tokens, unlock restores; staff/customers 403 on manager routes; shifts plan/replace/read, my-shifts; outside week 422, non-Monday 400, other cinema / locked employee 422; DB composite FK refuses a cross-cinema shift.
- Result: 12/12 passed.
- Remaining: manager web screens (employees, shifts); acceptance "existing accounts compatible": verified by full integration run (only environmental failures, see test report).

### UC-M01 — IMPLEMENTED (API)

- Features: room must be ACTIVE (422 ROOM_NOT_ACTIVE); cinema day within the movie's release window (422 OUTSIDE_RELEASE_WINDOW, MC-20, also on the admin routes); audio SUBTITLED/DUBBED/ORIGINAL (MC-19); cleaning time 15–20 min validated (MC-28); overlap 409 and preview carry `suggestedStartsAt` (MC-30); `PATCH …/showtimes/:id` moves / changes audio only without any booking, prices locked again, audited (MC-21); `POST …/showtimes/copy` batch-checked copy of a day (MC-29); cancel audited with the cinema.
- Files: migration `20261212120000_showtime_ops`; `modules/showtimes/{showtimes.service,showtime-rules,schedule.service,dto/showtime.dto,admin-showtimes.controller}.ts`; `modules/cinemas/manager-cinemas.controller.ts`; `modules/pricing/pricing.service.ts` (`sameTimeOn`); `config/env.schema.ts`; shared `schemas/showtime.ts`, `enums.ts`.
- Tests: `test/integration/cinema-ops/uc-m01-scheduling.int-spec.ts` (15): end time with cleaning, seats AVAILABLE at the locked price; overlap in the cleaning time → 409 + suggestion, back-to-back allowed; preview conflict + suggestion without writing; two rooms at once; 10 concurrent creates → 1×201 + 9×409; release window both ends; room not ACTIVE; move without bookings + audit; move/cancel with a paid booking refused and unchanged; move into another showtime → suggestion ignoring itself; copy to 2 days; copy conflict → 409 nothing created; dryRun / skipConflicts; cross-cinema room and path 404; other cinema's showtime 404, POS staff 403. Unit: `showtime-rules.spec.ts` nearestFreeSlot, `env.schema.spec.ts` 14/21 refused.
- Result: 15/15; existing `catalog/showtimes.int-spec.ts` 42/42 after adding the two new response fields to its exact expectations.
- Remaining: web timeline (rooms × time), copy dialog, edit dialog.

### UC-M03 — IMPLEMENTED (API)

- Features: `PATCH …/rooms/:roomId/status` ACTIVE / INACTIVE / MAINTENANCE with reason and expected end; refused while showtimes to come (MC-17, MC-31); long-term seat maintenance (room-wide `seat_incidents`), blocks the seat in every free showtime to come and in later ones; 3a: booked seats → 409 SEATS_HAVE_BOOKINGS listing showtime + booking code, or with `acknowledgeBookings` the free ones lock and the booked ones stay with their customer; DB trigger keeps a released maintenance seat BLOCKED (MC-16); 2a restore. Realtime seat events emitted. Audited with the cinema.
- Files: migration `20261212130000_seat_maintenance_guard`; `modules/cinema-ops/{room-ops.service,room-ops.controller,dto/room-ops.dto}.ts`; `modules/rooms/{room-view,rooms.service}.ts` (status in lists); shared `schemas/cinema-ops.ts`, `schemas/room.ts`.
- Tests: `test/integration/cinema-ops/uc-m03-rooms.int-spec.ts` (9): closing with a showtime → 409 list, then closes, refuses new showtimes, reopens, 2 audit rows; showtime after `until` doesn't block; reason required; seat locked in existing + later showtimes and shown UNAVAILABLE; 3a warning with booking code, nothing changed; acknowledged: SOLD kept, others BLOCKED, release re-blocked by the trigger; restore reopens except where a showtime incident remains; other room's seat 400, other cinema 404, POS 403; room list carries status.
- Result: 9/9.
- Remaining: web room status + seat map maintenance screen.

### UC-M02 — IMPLEMENTED (API)

- Features: `GET …/showtimes/occupancy?date=` (rate, high demand > 80 %, additional-showtime proposal, MC-35); `POST …/showtimes/:id/reassign {roomId}` (MC-33): same cinema / format, ACTIVE, free (exclusion constraint → 409 with suggestion), no booking → seats re-created, bookings → mapped by label keeping tickets and prices, incompatible → 409 ROOM_INCOMPATIBLE with labels, all in one transaction; customers notified through outbox `booking.changed` (MC-34); audited with the mapping.
- Files: `modules/showtimes/{showtimes.service,dto/showtime.dto}.ts`, `modules/cinemas/manager-cinemas.controller.ts`, `infra/outbox/{outbox-events,outbox-payloads}.ts`, `infra/queue/delivery-queue.ts`, `modules/delivery/{delivery.processor,delivery-text}.ts`, shared `schemas/showtime.ts`, `schemas/notification.ts`.
- Tests: `uc-m02-reassign.int-spec.ts` (7): occupancy + proposal; no booking → re-created 18 seats; with bookings → same ticket codes, same labels in new room, SOLD, outbox payload valid, audit; missing label → 409 unchanged; other format → 409; busy target → 409 overlap, other cinema 404 both ways; maintenance room 422, started 409. Unit `booking-changed-text.spec.ts` (3).
- Result: 7/7; unit 1260/1260; delivery notifications/outbox 18/18.
- Remaining: web occupancy board + reassign dialog; email for room change (MC-34).

### UC-M04 — IMPLEMENTED (API); automatic gateway refund BLOCKED

- Features: `GET …/bookings/:code` booking case (status, tickets with check-in, payments, refund policy and method); POS `POST /staff/refund-requests` (scope = staff's cinema); manager list / approve (PIN) / reject; manager one-step `POST …/refunds` (MC-39). Approval: booking → REFUNDED, tickets VOID, seats AVAILABLE (maintenance trigger respected), combos returned before start (MC-36), points reversed capped at balance (MC-10), payment → REFUNDED (counter) or REFUND_REQUIRED (gateway, MC-9/MC-38), policy 2a (MC-11), customer notified for online bookings (MC-34), audited without PIN.
- BLOCKED part: calling VNPay/MoMo/SePay refund APIs. No sandbox refund credentials/flows are configured in this repo, and MASTER_PROMPT forbids simulating a provider refund. The gateway refund is done by an admin outside the system and marked with the existing `POST /admin/payments/:id/mark-refunded`.
- Files: migration `20261212140000_refund_requests`; `modules/cinema-ops/{refunds.service,refunds.controller,dto/refund.dto}.ts`; `modules/combos/combo-stock.ts` (`returnConsumedStock`); `modules/users/loyalty.ts` (`reversePoints`); shared `enums.ts`, `schemas/cinema-ops.ts`; web status labels for REFUNDED/EXCHANGED (4 files).
- Tests: `uc-m04-refunds.int-spec.ts` (7): POS request → PIN approval → REFUNDED/VOID/AVAILABLE/payment REFUNDED/audit without PIN, second refund 409; online booking → REFUND_REQUIRED, points 50→0 (capped), lifetime spend back, stock +2, outbox payload; wrong PIN 403 nothing changed; after start 422 then exception reason / TECHNICAL_FAULT pass and are flagged; one pending per booking, reject; two concurrent approvals → 200 + 404; other cinema's staff / manager / customer kept out.
- Result: 7/7.
- Remaining: web screens (POS request button, manager approval queue with PIN dialog, booking case).

### UC-M05 — IMPLEMENTED (API)

- Features: `POST …/exchanges` (dry run for the price, then PIN): whole booking to new seats of a showtime of the same cinema (or the same showtime), not checked in; Δ computed (MC-40), Δ > 0 collected CASH/CARD_POS (change given), Δ ≤ 0 kept; orphan-seat warning with override reason (2a, recorded); old booking EXCHANGED + VOID tickets + seats freed, new booking CONFIRMED with new ticket codes, `booking_exchanges` link, customer notified (online), audit. Reports count exchanged money once (MC-14b).
- Files: migration `20261212150000_booking_exchanges`; `modules/cinema-ops/{exchanges.service,refunds.controller,dto/refund.dto}.ts`; `modules/reports/{dashboard,sales-report}.service.ts`; shared `schemas/cinema-ops.ts`.
- Tests: `uc-m05-exchanges.int-spec.ts` (6): same price → EXCHANGED/VOID/freed, new CONFIRMED, old payment untouched, link row; Δ>0 payment required then cash with change, cinema report revenue = paid + Δ; Δ<0 kept; orphan override recorded; refusals (taken seat, count, wrong PIN, other cinema, checked in); online booking notified.
- Result: 6/6; report suites (admin-reports, sales-report) 25/25.
- Remaining: web exchange dialog (seat map picker reuse).

### UC-M06 — IMPLEMENTED (API)

- Features: print counting (MC-41), `POST /staff/bookings/:id/reprint` with manager email + PIN + reason, 3a checked-in refusal with time and codes, `ticket_reprints` rows (requester, approver, reason, time), audit `tickets.reprinted` without PIN; print count in the manager's booking case; POS special discount approved by the manager (MC-42).
- Files: migration `20261212160000_ticket_reprints`; `modules/staff/{desk.service,desk.controller,pos.service,staff.module,dto/pos.dto}.ts`; `modules/cinema-ops/refunds.service.ts` (printCount); shared `schemas/cinema-ops.ts`, `schemas/staff.ts`.
- Tests: `uc-m06-reprints.int-spec.ts` (4): first print OK then 409 with count, wrong PIN 403, approved reprint keeps codes, counts 2, two reprint rows, audit, booking case shows counts; checked-in → 409 with time, nothing recorded; other cinema's manager can't approve, other cinema's cashier can't ask; special discount too large 422, wrong PIN 403, applied with change and audit. Existing staff suite 15/15 (first print unchanged).
- Remaining: web popup at the counter (manager email + PIN) on 409 REPRINT_NEEDS_APPROVAL, discount field.

### UC-M09 — IMPLEMENTED (API)

- Features: cinema-scoped issue list with search (MC-45); gateway query that issues tickets only on a verified "paid" through `settlePayment` (MC-43); receipt on not paid (4a); paid-but-seats-lost → NEEDS_REVIEW → M04 refund now accepts it (MC-44); audit `payment.queried`.
- Endpoints: `GET /manager/cinemas/:cinemaId/payment-issues?q&from&to`, `POST /manager/cinemas/:cinemaId/payment-issues/:paymentId/query`.
- Files: `modules/payment/{payment-issues.service,manager-payment-issues.controller,dto/payment-issues.dto,payments.module}.ts`, `modules/cinema-ops/refunds.service.ts`, shared `schemas/cinema-ops.ts`, `infra/audit/audit-log.ts`; test harness accepts extra env.
- Tests: `uc-m09-payment-issues.int-spec.ts` (5): list scoped and searchable (ref, phone, code, time), other cinema 404; paid + free seats → CONFIRMED, 2 tickets, seats SOLD, outbox `booking.confirmed`, audit, payment invariants hold, second query `already_settled`; paid + seat sold to someone else → NEEDS_REVIEW, no tickets, then M04 refund → REFUNDED / REFUND_REQUIRED, other seat untouched; not paid → receipt, unchanged; SePay → 422 and no gateway call.
- Not verified: against the real MoMo/VNPay sandbox (no sandbox credentials in this environment; the code path is the same as the existing expiry query, which is covered by its own tests). ZaloPay is not integrated in Ticketify (listed in the use case): BLOCKED as out of scope (no provider integration exists).
- Remaining: web screen (issue queue + query button + receipt).

### UC-M07 — IMPLEMENTED (API)

- Features: stock list with reserved units, warning level and low-stock flag; manual RECEIPT / WRITE_OFF / ADJUSTMENT with reason (MC-48), 3a refusal with the system's count; pause switch per cinema hiding combos online and at the POS (MC-47); history of every quantity change by trigger (MC-46); audit of switch/level changes.
- Endpoints (`/manager/cinemas/:cinemaId/inventory`): `GET`, `GET transactions?productId&from&to`, `POST movements`, `PATCH :productId {salePaused?, minQuantity?}`.
- Files: migration `20261212170000_inventory_ops`; `cinema-ops/{inventory.service,inventory.controller,dto/inventory.dto}.ts`; `combos/{combo-stock,combos.service,products.service,combos.controller}.ts`; shared `enums.ts` (InventoryTxnType), `schemas/cinema-ops.ts`.
- Tests: `uc-m07-inventory.int-spec.ts` (4): receipt/write-off/adjustment amounts and history order with reasons and actor; write-off above stock 422 with count, 0 and negative quantities 400, nothing recorded; low-stock flag, pause hides the combo at this cinema only, counter sale refused while paused and accepted after, SALE row by the system, 3 audit rows; other cinema 404. Regression: combo/booking/staff/catalog/schema suites green.
- Remaining: web screen; booking/order reference on automatic history rows (MC-46 limitation).

### UC-M08 — IMPLEMENTED (API)

- Features: counter shifts opened explicitly with a float or automatically at the first counter transaction; every counter money movement recorded in the handler's open shift; hand-over (CLOSE_REQUESTED); manager close with PIN, counted cash (optional notes), automatic Diff, 6a explanation required, figures stored; closed shift's transactions locked by trigger; counter refunds paid from the asker's till (MC-50).
- Endpoints: `GET/POST /staff/pos-shifts`, `POST /staff/pos-shifts/:id/request-close`; `GET /manager/cinemas/:cinemaId/pos-shifts?status`, `GET …/:shiftId`, `POST …/:shiftId/close`.
- Files: migration `20261212180000_pos_shifts`; `cinema-ops/{pos-shifts.service,pos-shifts.controller,pos-shift-link,dto/pos-shift.dto}.ts`; `staff/{pos.service,concessions.service}.ts`; `cinema-ops/{exchanges.service,refunds.service}.ts`; shared `enums.ts` (PosShiftStatus), `schemas/cinema-ops.ts`.
- Tests: `uc-m08-pos-shifts.int-spec.ts` (4): first sale opens a shift, ticket + snack cash/card totals; explicit float, second open 409, hand-over then next sale in a new shift, other cinema's seller 403; 6a 422 with diff/cashSystem, wrong PIN 403, notes mismatch 400, close stores figures + audit without PIN, second close 409, trigger refuses moving a locked row, next sale new shift, other manager 404; counter cash refund from the asker's till (cashSystem back to 0), no manager till created.
- Remaining: web screens (staff till panel, manager close dialog).

### UC-M11 — IMPLEMENTED (API)

- Features: presets and custom range, movie and channel filters, ticket and combo revenue (+ counter snacks), occupancy, SPP, top movies (byMovie, revenue order), peak hours, 3a `empty`, Excel and PDF exports with the cinema's name (MC-51).
- Endpoints: `GET /manager/cinemas/:cinemaId/performance`, `GET …/performance/export.xlsx`, `GET …/performance/export.pdf`.
- Files: `cinema-ops/{performance.service,performance.controller,dto/performance.dto}.ts`; `reports/{sales-report.service,sales-report-export,reports.module}.ts` (cinema scope, optional extra lines); shared `schemas/cinema-ops.ts`.
- Tests: `uc-m11-performance.int-spec.ts` (3): this-week KPIs of one cinema with another cinema's sales excluded (tickets, ticket revenue, occupancy 3/10, snacks, SPP, top movie, peak 19h), today/month presets; channel WEB/POS split, movie filter → empty, past range empty, custom without dates 400, > 92 days 400; xlsx (PK) and PDF (%PDF) exports, other cinema 404. Admin sales report suite unchanged and green.
- Remaining: web screen (charts, empty state).

### UC-M12 — IMPLEMENTED (API)

- Features: customer feedback per booking after the visit, author-only edits, public list; manager list (low rating first, filters), respond, resolve, facility incident, report, temporary hide; admin moderation queue, hide/restore; audit of every staff/admin action (MC-52).
- Endpoints: `GET /cinemas/:cinemaId/feedback` (public), `POST /cinema-feedback`, `GET /me/cinema-feedback`, `PATCH /me/cinema-feedback/:id`; `GET /manager/cinemas/:cinemaId/feedback?rating&status&incident`, `POST …/:id/{respond,resolve,incident,report,hide}`; `GET /admin/cinema-feedback/moderation`, `POST /admin/cinema-feedback/:id/moderate`.
- Files: migration `20261212190000_cinema_feedback`; `cinema-ops/{feedback.service,feedback.controller,dto/feedback.dto}.ts`; shared `enums.ts`, `schemas/cinema-ops.ts`.
- Tests: `uc-m12-feedback.int-spec.ts` (4): before the showtime 422, create, duplicate 409, someone else's booking 422, someone else's edit 404, own edit; low-first order, rating filter, respond shown publicly, incident filter, resolve then respond 409, audit rows by the manager; report + hide → hidden publicly, author edit 409, manager on admin route 403, admin queue, restore then hide, 2 moderation audits; other cinema's manager 404 and nothing changed.
- Remaining: web screens.
