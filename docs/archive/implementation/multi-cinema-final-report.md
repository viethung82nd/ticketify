# Multi-Cinema Operations — final report

Branch `feature/multi-cinema`, 12/12/2026. Requirements: `docs/archive/requirements/Ticketify_Multi_Cinema_Use_Cases.docx`
(UC-M01–M11) and `MASTER_PROMPT.md` (UC-M12 is not in the docx; its MASTER_PROMPT summary was used, MC-1).
Details per use case: `multi-cinema-progress.md`. Every test command and its output: `multi-cinema-test-report.md`.
Decisions: `multi-cinema-architecture.md` §3.

## 1. Overall status

**Not fully complete under MASTER_PROMPT §8.** All twelve use cases have a tested API and a web screen.
Two pieces are blocked by design or by missing credentials (gateway refunds, ZaloPay). Real gateway
sandbox queries are not verified. Most web screens are checked only by typecheck, lint and build: no
web test covers them and nobody has opened them in a browser. CI passed on draft PR #106 (§9).

| | |
|---|---|
| Implemented | Phase A, UC-M01 … UC-M12: database, API, web |
| Tested and verified | the API of every UC (integration tests on real Postgres + Redis); web flows of UC-M06 (reprint approval), UC-M08 (cash count close), UC-M12 (filter + respond) |
| Implemented but not verified | web screens of UC-M01–M05, M07, M09–M11 (typecheck/lint/build only); UC-M09 query against the real MoMo/VNPay sandbox; UC-M02 change email (in-app notice only) |
| Blocked | UC-M04 automatic refund through VNPay/MoMo/SePay (MC-9); UC-M09 ZaloPay (no ZaloPay integration exists) |

## 2. Use cases

| UC | API | Web | Status |
|---|---|---|---|
| Phase A | 12/12 | PIN form in profile | VERIFIED (API) |
| M01 scheduling | 15/15 | schedule board: copy with preview, edit start/audio | API verified, web not tested |
| M02 occupancy / reassign | 7/7 | occupancy board, reassign select | API verified, web not tested |
| M03 room / seat maintenance | 9/9 | room status, seat map maintenance, affected bookings | API verified, web not tested |
| M04 refunds | 7/7 | POS request, manager queue (PIN, exception), refund now | API verified, web not tested; gateway refund BLOCKED |
| M05 exchange | 6/6 | seat picker, quote, collect, PIN | API verified, web not tested |
| M06 reprint / discount | 4/4 | POS approval popup, special discount | VERIFIED (API + web test for reprint) |
| M07 inventory | 4/4 | stock, movements, pause, warning level, history | API verified, web not tested |
| M08 shifts / cash count | 4/4 | staff till tab, manager close with notes | VERIFIED (API + web test) |
| M09 payment issues | 5/5 (fake MoMo over HTTP) | queue, search, gateway query | API verified with a fake gateway; real sandbox not verified; ZaloPay BLOCKED |
| M10 employees / shifts | 12/12 | employees, weekly roster | API verified, web not tested |
| M11 performance | 3/3 | presets, figures, peak hours, xlsx/pdf | API verified, web not tested |
| M12 feedback | 4/4 | customer form, public list, manager actions, admin moderation | VERIFIED (API + web test) |

## 3. Database changes

Ten migrations, all additive (no column dropped, no data rewritten), applied to the local dev DB
(localhost:5432/ticketify) with `prisma migrate deploy` after checking DATABASE_URL:

- `20261212100000_cinema_ops_foundation`: `cinema_staff`, `users.manager_pin_hash`, staff lock columns, `audit_logs.cinema_id`.
- `20261212110000_staff_shifts`: `staff_shifts`.
- `20261212120000_showtime_ops`: `showtimes.audio`, showtime rules.
- `20261212130000_seat_maintenance_guard`: room status columns, room-wide seat maintenance, seat trigger (MC-16).
- `20261212140000_refund_requests`: `refund_requests`, BookingStatus REFUNDED.
- `20261212150000_booking_exchanges`: `booking_exchanges`, BookingStatus EXCHANGED.
- `20261212160000_ticket_reprints`: `tickets.print_count`, `ticket_reprints`.
- `20261212170000_inventory_ops`: `product_stocks.sale_paused/min_quantity`, `inventory_transactions` + history trigger.
- `20261212180000_pos_shifts`: `pos_shifts`, `pos_shift_id` on payments / concession orders / refund requests, open-shift trigger.
- `20261212190000_cinema_feedback`: `cinema_feedback` and its enums.

`docs/architecture/erd.md` lists every new table and column (checked by `erd.int-spec`). One difference remains between
the schema and the DB: `reconciliation_lines_payment_id_fkey` (ON DELETE SET NULL). It comes from
`20261204090000_reconciliation` on main, not from this branch, and was left unchanged.

## 4. Backend modules and endpoints

`modules/cinema-ops` (new), plus changes in `staff`, `payment`, `reports`, `cinemas`, `showtimes`, `users`.

- M10: `GET|POST /manager/cinemas/:cinemaId/staff`, `PATCH …/staff/:userId`, `POST …/staff/:userId/lock|unlock`, `GET|PUT …/shifts`, `GET /staff/my-shifts`.
- PIN: `PUT /me/manager-pin`.
- M01/M02: `PATCH …/showtimes/:id`, `POST …/showtimes/copy`, `GET …/showtimes/occupancy`, `POST …/showtimes/:id/reassign`.
- M03: `GET …/rooms/:roomId/maintenance`, `PATCH …/rooms/:roomId/status`, `POST …/rooms/:roomId/maintenance[/restore]`.
- M04/M05: `GET …/bookings/:code`, `GET …/refund-requests`, `POST …/refund-requests/:id/approve|reject`, `POST …/refunds`, `POST …/exchanges`, `POST /staff/refund-requests`.
- M06: `POST /staff/bookings/:id/reprint`, `managerDiscount` on `POST /staff/pos/bookings/:id/checkout`.
- M07: `GET …/inventory`, `GET …/inventory/transactions`, `POST …/inventory/movements`, `PATCH …/inventory/:productId`.
- M08: `GET|POST /staff/pos-shifts`, `POST /staff/pos-shifts/:id/request-close`, `GET …/pos-shifts[/:id]`, `POST …/pos-shifts/:id/close`.
- M09: `GET …/payment-issues`, `POST …/payment-issues/:paymentId/query`.
- M11: `GET …/performance`, `…/performance/export.xlsx|pdf`.
- M12: `GET /cinemas/:cinemaId/feedback`, `POST /cinema-feedback`, `GET|PATCH /me/cinema-feedback[/:id]`, `GET …/feedback`, `POST …/feedback/:id/respond|resolve|incident|report|hide`, `GET /admin/cinema-feedback/moderation`, `POST /admin/cinema-feedback/:id/moderate`.

(`…` = `/manager/cinemas/:cinemaId`.)

## 5. Frontend

- Manager sidebar: "Nhân sự" in the "Rạp" group, and a new "Vận hành" group (Điều phối lịch, Vận hành phòng,
  Hoàn & đổi vé, Thanh toán lỗi, Kho bắp nước, Ca quầy, Hiệu suất, Góp ý). Pages: `apps/web/src/pages/manager/*`.
- Admin: `/admin/cinema-feedback` (moderation).
- POS (`/staff/pos`):
  - the lookup row has a refund request;
  - the print button opens the manager approval when a reprint is needed;
  - the sale has a special discount;
  - a new "Ca quầy" tab.
- Customer:
  - booking detail has a "Góp ý về rạp" section after the showtime starts;
  - the cinema page shows visible feedback;
  - the profile has a manager PIN card (managers and admins).
- Shared code: `features/cinema-ops/ops-api.ts` (clients/hooks), `ops-ui.tsx` (Vietnamese errors, PIN input, note form).

No existing page was moved or restyled. The new blocks sit after the existing content (MC-53, MC-54).

## 6. Authorization and security

- **Cinema scope:** every manager route sits behind `CinemaAccessGuard`. The cinema comes from the path and is checked against the manager's assignment; another manager's cinema answers 404.
  - Rows are looked up by id **and** cinema, so an id taken from another cinema answers 404.
  - Staff routes derive the cinema from the server-side `cinema_staff` row, never from the client.
- **Suspension:** `StaffSessionGuard` applies a lock or a demotion at once.
- **PIN:** argon2 hash, 5 wrong attempts per 15 minutes, then 429.
  - The PIN never appears in logs or audit rows.
  - On the web it lives only in form state and is cleared after every attempt (MC-55).
- **Audit:** every privileged action writes `audit_logs` with the cinema and the actor.
- **Database guards:** CHECKs and triggers protect money and stock invariants: closed shifts are immutable, maintenance seats stay blocked, a closing difference needs an explanation.
- **Tests:** each UC suite has cross-cinema isolation tests (another manager → 404, nothing changed).

## 7. Payment, booking, inventory, finance

- **Refunds:**
  - Cash or card at the counter: recorded on the refunding person's open shift.
  - Online payments: the booking becomes REFUNDED and the payment is marked to be returned by an admin. No gateway call is made and none is faked (MC-9).
- **Exchanges:** create a new booking. The old one becomes EXCHANGED and its payments stay where they are; reports count CONFIRMED + EXCHANGED (MC-14b).
- **Payment query:** M09 asks MoMo/VNPay, then issues tickets only through the existing provider-verified settlement path.
- **Stock:** every stock change is written to `inventory_transactions` by a DB trigger. Paused products hide their combos at that cinema.
- **Shift totals:** computed from the payments, orders and refunds linked to the shift.

## 8. Tests

- API unit: 1268/1268.
- API integration, all suites: 965 passed, 6 skipped, 4 failed.
  - The 4 failures are all `delivery/emails.int-spec.ts`. Local SMTP times out, the same as before any change.
  - Every cinema-ops, payment, staff, booking, schema and security suite passed.
- Web: 130/130 (vitest); typecheck, lint and build clean.
- E2E (Playwright): not run locally; passed in CI (§9).
- CI: all 6 jobs green on 4464842.

## 9. CI

Draft PR #106, commit 4464842. All 6 jobs passed:
- lint · typecheck · test · build: API unit + integration with the coverage gate, including the email suite, which needs a working SMTP server that CI provides;
- commitlint;
- E2E (Playwright) "booking flow in a browser";
- booking scenarios A, B and C;
- scenario D "delivery under a crash, SMTP and storage outages";
- worker shutdown on SIGTERM.

The first CI run had failed `showtime-pool-pressure.int-spec.ts` (503 vs 409 under pool saturation),
caused by the Phase A session guard. It was fixed in 4464842 (MC-57), see the test report.

## 10. Known limitations

- Web screens other than M06/M08/M12 have no automated web test and have not been opened in a browser.
- UC-M02 notifies customers in-app (outbox `booking.changed`) and sends no email (MC-34).
- Inventory history rows written by the system carry no booking/order reference (MC-46).
- The employee lock reason is asked with `window.prompt` (MC-56).
- `ops-ui.tsx` turns off the `react-refresh/only-export-components` lint rule for the whole file (helpers sit beside components).
- Only the first 10 visible feedback items appear on the cinema page.

## 11. External configuration still needed

- MoMo / VNPay sandbox merchant credentials, to exercise the real UC-M09 query (otherwise 503 GATEWAY_NOT_CONFIGURED).
- A decision and credentials for gateway refunds, if automatic provider refunds are wanted (UC-M04).
- ZaloPay merchant integration, if it is required (UC-M09).
- A reachable SMTP server for the email suite.

## 12. Git

- Branch `feature/multi-cinema` (not merged into main; no force push).
- Commits: 5103f45, 1af6d62, 0c800e4, 73d82b3, fdb8812, 2d0e502, d6cdd4c, eb92533, 904aebe, ec5a804, ae2c5a9, 9a00287, 66c1f74, 0a17700, 666ad5c, 1a68024, b6ab6f9 (docs), 4464842 (session guard fix, MC-57).
- PR (draft, not merged): https://github.com/viethung82nd/ticketify/pull/106

## 13. Decisions to review

All decisions are in `multi-cinema-architecture.md` §3. These ones change business behaviour:

- **MC-1:** UC-M12 is taken from the MASTER_PROMPT summary, because the docx does not contain it.
- **MC-8 / MC-13:** two new booking statuses, REFUNDED and EXCHANGED.
- **MC-9:** there is no automatic gateway refund. An admin marks the refund done.
- **MC-10:** a refund never pays out in loyalty points.
- **MC-11:** refunds are allowed until the showtime starts. After that they need TECHNICAL_FAULT or an exception reason.
- **MC-12, MC-38, MC-50:** cash refunds apply to counter sales only, always for the full amount, and come out of the refunder's till.
- **MC-37:** a voucher is not given back when its booking is refunded.
- **MC-40:** an exchange moves the whole booking. Any difference owed is collected; nothing is refunded when the new value is lower.
- **MC-41:** the first print is free; every later print needs a manager.
- **MC-42:** the counter has a special discount approved by the manager's PIN.
- **MC-26:** managers create employee accounts with an initial password.
- **MC-17 / MC-31:** a room cannot be closed while showtimes are still to come in that period.
- **MC-52:** hiding feedback is immediate and reversible. Feedback is never deleted.
- **MC-57:** the session check now fails fast with 503 when the pool is saturated.
- **MC-53 to MC-56:** where the new screens and the new blocks on existing pages were placed.
