# Multi-Cinema Operations — progress

## NEXT ACTION

- Unfinished task: Phase C backend, UC-M04 (refund approval) — then M05, M06, M09.
- Last completed test: `pnpm test:integration -- test/integration/cinema-ops/uc-m02` → 7/7 (12/12/2026); unit 1260/1260.
- Next command / file: new `modules/cinema-ops/refunds.service.ts`, migration for `refund_requests`, BookingStatus REFUNDED/EXCHANGED (MC-8).
- Web screens (all UCs) are done in one pass after the backend (decision MC-32).

## Session log

- 12/12/2026 session 2: UC-M01 and UC-M03 backend + tests (commits below).
- 12/12/2026 session 1: read MASTER_PROMPT, the docx (UC-M01–M11; **UC-M12 missing from the docx**, MASTER_PROMPT summary used, decision MC-1), inspected repo; wrote architecture + gap analysis. Phase A + UC-M10 backend committed (5103f45) and pushed.

## Status

| UC | Status | Notes |
|---|---|---|
| Phase A foundation | IMPLEMENTED (API) | web: manager PIN form pending |
| UC-M01 | IMPLEMENTED (API) | 15/15 integration; web pending |
| UC-M02 | IMPLEMENTED (API) | 7/7 integration; web pending |
| UC-M03 | IMPLEMENTED (API) | 9/9 integration; web pending |
| UC-M04 | NOT_STARTED | |
| UC-M05 | NOT_STARTED | |
| UC-M06 | NOT_STARTED | |
| UC-M07 | NOT_STARTED | |
| UC-M08 | NOT_STARTED | |
| UC-M09 | NOT_STARTED | |
| UC-M10 | IMPLEMENTED (API) | web screens pending |
| UC-M11 | NOT_STARTED | |
| UC-M12 | NOT_STARTED | |

## Details per use case

### Phase A foundation — IMPLEMENTED (API)

- Features: `cinema_staff` (MC-3) with room scope = all rooms of the cinema; `StaffSessionGuard` (MC-4); manager PIN + `ManagerApprovalService` (MC-5, MC-6); `audit_logs.cinema_id` (MC-7).
- Files: migration `20261212100000_cinema_ops_foundation`; `common/guards/staff-session.guard.ts`; `common/room-scope.ts`; `infra/audit/audit-log.ts`; `modules/cinema-ops/manager-approval.service.ts`; `modules/users/{me.controller,profile.service,dto/profile.dto}.ts`; `packages/shared/src/schemas/cinema-ops.ts`; `docs/erd.md`.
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
