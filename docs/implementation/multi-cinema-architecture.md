# Multi-Cinema Operations — architecture and decisions

Started 12/12/2026 on branch `feature/multi-cinema` (from `main` da6571e). Requirements:
`docs/requirements/Ticketify_Multi_Cinema_Use_Cases.docx` (UC-M01–UC-M11) and
`docs/implementation/MASTER_PROMPT.md` (UC-M12 and the acceptance criteria).

All decisions below were taken by Claude while the owner was away (MASTER_PROMPT §0.1). Each one
is **chờ duyệt** (pending the owner's review).

## 1. What already existed (inspected 12/12/2026)

| Area | Already in the repo | Source |
|---|---|---|
| Cinemas, one active manager per cinema, rooms belong to one cinema | `cinemas`, `cinema_managers`, `rooms.cinema_id`, trigger `rooms_cinema_fixed` | `docs/MULTI_CINEMA.md`, migration `20261207120000_multi_cinema` |
| Cinema-scoped manager API | `/manager/cinemas/:cinemaId/*` behind `CinemaAccessGuard` (404 for other cinemas, re-checked from DB per request) | `modules/cinemas` |
| Showtimes | create with locked prices and seat snapshot, exclusion constraint `showtimes_no_overlap` (cleaning time included in `ends_at`), cancel only without HELD/SOLD seats, preview with conflicts | `modules/showtimes` |
| Seat layout per room, seat types, couple seats, room format (2D/3D/IMAX/4DX) | `seats`, `rooms.format`, `showtime_seats.seat_type` snapshot | UC-A02 |
| Broken seats | `seat_incidents` + `ShowtimeSeatStatus.BLOCKED` (per showtime or room-wide); refuses if any chosen seat is HELD/SOLD | UC-S06 |
| POS sales, counter snacks, desk lookup/print, orphan-seat override with audit | `/staff/*` | UC-S01–S06 |
| Check-in, VOID tickets refused | `tickets/check-in.service.ts` | UC-S05 |
| Per-cinema stock of products, combos made of products | `product_stocks`, `combo_items`, `booking_stock_reservations` | ROADMAP C.2 |
| Payment providers VNPay / MoMo / SePay / CASH / CARD_POS, recheck with provider, mark refunded by hand (D2) | `modules/payment` | UC-A09 |
| Sales report with xlsx/pdf export (admin, whole system) and a small per-cinema report | `modules/reports` | UC-A10, MULTI_CINEMA |
| Movie reviews with banned words and admin moderation | `modules/reviews` | UC-C06 |
| Audit log (append-only) | `audit_logs`, `infra/audit/audit-log.ts` | ROADMAP 3.8 |
| Roles `CINEMA_MANAGER`, `POS_STAFF`, `TICKET_CHECKER`, lock with reason, staff room scopes | `users.locked_at`, `staff_room_scopes` | UC-A08 |

## 2. Gap analysis per use case

| UC | Missing before this work |
|---|---|
| Foundation | staff (POS/checker) are not attached to a cinema; a locked or demoted user keeps acting until the access token expires; no manager PIN; audit rows have no cinema |
| M01 | release-date / end-date check, room must be ACTIVE, language (subtitle/dub) per showtime, day timeline, copy a day's schedule with batch conflict check, nearest free slot suggestion, rescheduling a showtime that has no bookings (blocked when Paid/Holding) |
| M02 | occupancy monitor with >80 % flag, move a showtime to another room (empty → rebuild seats; sold → compatible mapping by seat label + same format), customer notification |
| M03 | room status ACTIVE / INACTIVE / MAINTENANCE with expected end, long-term seat maintenance that locks free seats and lists booked ones (with booking codes) instead of refusing, restore without touching booked seats |
| M04 | refund/cancel requests (POS or manager), manager PIN approval, cash refund, provider refund request, QR invalidation, seat release, combo stock return, duplicate prevention |
| M05 | exchange a paid booking to another showtime/seats of the same cinema with price delta, new QR, orphan-seat override |
| M06 | reprint authorisation with manager PIN, reprint counter, checked-in warning, exceptional discount |
| M07 | min stock threshold, stock receipt/adjust/write-off, pause sale per cinema, inventory transaction history |
| M08 | POS shifts, end-of-day reconciliation with discrepancy explanation, closed shifts immutable |
| M09 | cinema-scoped pending/failed order search (txn ref, phone, time), provider query, manual issuance through the provider-verified path, redirect to M04/M05 |
| M10 | manager creates staff of their cinema, weekly shifts, suspend with immediate effect, no cross-cinema or privilege escalation |
| M11 | cinema-scoped report with filters (date presets, movie, channel), combo revenue, SPP, top movies, peak hours, export |
| M12 | not in the docx; reviews are per movie, not per cinema: cinema feedback with manager response, resolve, facility incidents, abuse report, temporary hide and escalation |

## 3. Decisions

| # | Question | Decision | Alternatives | Why |
|---|---|---|---|---|
| MC-1 | UC-M12 is absent from the docx (it ends at UC-M11) | Use the MASTER_PROMPT summary as the requirement | Skip M12 | MASTER_PROMPT §2: summaries are the fallback |
| MC-2 | Branch `feature/multi-cinema` already existed at `main` da6571e | Work on it as is | New branch | Rule 2 of the owner's run instructions |
| MC-3 | How are POS_STAFF / TICKET_CHECKER tied to a cinema? | New table `cinema_staff (user_id PK, cinema_id)`: one cinema per employee. Scope = all rooms of that cinema, plus any legacy `staff_room_scopes` an admin set | `users.cinema_id` column; keep room scopes only | A table keeps who assigned and when; PK on user makes "another cinema" impossible in the DB; legacy room scopes keep existing accounts working |
| MC-4 | Suspension must apply at once, access tokens are stateless | New global guard `StaffSessionGuard`: on any `@Roles` route whose token role is not USER, read `users.role, locked_at` (PK lookup). Locked → `401 ACCOUNT_LOCKED`; role changed since the token → `403 FORBIDDEN` | Redis deny-list; shorter tokens | One indexed read only on staff/admin routes; customer routes unaffected; also closes the demotion window |
| MC-5 | Manager re-authentication ("mã PIN") | `users.manager_pin_hash` (argon2id, same hasher as passwords), 6 digits, set with `PUT /me/manager-pin` (current password required). Every approval takes the PIN in the body; 5 wrong PINs per 15 min per manager → 429. PIN is never logged or audited | Re-enter password; TOTP | Matches the document; reuses hashing and rate limiting |
| MC-6 | "POS staff requests, manager approves" | Refunds: request row created by POS or manager, approved by a manager with PIN in their own session. Reprint/discount at the counter: the manager types their email + PIN on the POS popup (the doc's "popup") | Approval queue for everything | Refunds need traceability over time; a reprint is decided at the counter |
| MC-7 | Audit needs the cinema | `audit_logs.cinema_id` (nullable, indexed) filled by every new action | Put it in JSON | Lets a manager's audit view be cinema-scoped |
| MC-8 | Order statuses for refund and exchange | Add `BookingStatus.REFUNDED` (cancelled at the cinema; the money state lives in `refunds`) and `EXCHANGED` (replaced by a new booking) | One `CANCELLED` value | Keeps historical bookings intact and readable |
| MC-9 | Provider refunds (VNPay/MoMo/SePay) | No provider refund API exists in the repo and no credentials to test one. A PROVIDER refund marks the payment `REFUND_REQUIRED` and the refund `PROVIDER_PENDING`; it completes only when an admin records the provider's confirmation (existing D2 "mark refunded", now also closing the refund). Never shown as refunded before that | Call VNPay refund API untested | MASTER_PROMPT §0.2: never fabricate provider success. Automatic provider refund is **BLOCKED** (needs sandbox credentials and a decision) |
| MC-10 | "Hoàn điểm thành viên" | Points have no VND value in Ticketify (earn only). Refund method POINTS is not offered; a refunded online booking takes back the points it earned (capped at the balance), tier unchanged | Credit points as money | A conversion rate is a business decision |
| MC-11 | Refund policy window | Before the showtime starts: allowed. After the start, or with a checked-in ticket: only with reason `TECHNICAL_FAULT` or an exception reason (≥ 10 chars), flagged `policy_exception` | Fixed hours before start | Conservative; every exception is explicit and audited |
| MC-12 | Cash refunds | Only for counter bookings (`channel = POS`, paid CASH or CARD_POS); recorded in the manager's/staff's open POS shift as a cash refund | Cash for online orders too | Online money goes back the way it came |
| MC-13 | Exchange model (UC-M05) | New booking (same user, channel, cinema) holding the new seats with new tickets; old booking → `EXCHANGED`, its tickets VOID, its seats released; `booking_exchanges` links them with old value, new value, delta, collected payment. Delta > 0 → CASH/CARD_POS payment on the new booking in the open shift. Delta ≤ 0 → value kept, nothing refunded | Edit the booking in place | Historical rows never rewritten; QR codes are new; revenue = old payment + delta |
| MC-14 | Revenue with exchanges | Reports count payments of bookings in `CONFIRMED` or `EXCHANGED` | Move payments | Old payment stays where it was made; no double counting |
| MC-15 | POS shifts | `pos_shifts` per staff and cinema; a counter sale/refund goes to the staff's OPEN shift, opened automatically at the first transaction (float 0) or explicitly with a float. DB trigger refuses rows pointing at a CLOSED shift. Closing is done by a manager; Diff ≠ 0 needs an explanation and the PIN | Mandatory explicit opening | Keeps existing POS flows working; closed shifts are immutable (no correction process — documented limitation) |
| MC-16 | Maintenance seats vs existing bookings | A DB trigger turns any `showtime_seats` change to AVAILABLE into BLOCKED while an open incident covers the seat, so a released seat under maintenance is never sellable, whatever path released it | Change every release path | One rule, enforced where all paths meet |
| MC-17 | Room status change with future showtimes | INACTIVE/MAINTENANCE is refused (409 with the showtimes) while the room has scheduled showtimes not yet ended in the maintenance window | Auto-cancel | Never silently invalidates bookings |
| MC-18 | Reassignment with bookings | Allowed only to a room of the same cinema and same format, ACTIVE, free over the showtime's time range, holding every sold/held seat label with the same seat type; mapping by label; one transaction; customers notified (in-app + email via outbox) | Allow different types | No purchased seat on an incompatible seat |
| MC-19 | Showtime language | `showtimes.audio` enum `SUBTITLED` / `DUBBED` / `ORIGINAL` (default SUBTITLED); format stays the room's format | Free text | Validated, filterable |
| MC-20 | Release-date rule | Cinema day of the start must be ≥ `release_date` − 0 days (no previews) and ≤ `end_date` when set | Allow early screenings | Conservative reading of "ngày chiếu nằm trong khoảng ngày phát hành" |
| MC-21 | Editing showtimes | `PATCH …/showtimes/:id` changes start time / language only when the showtime has no HELD/SOLD seat and no PENDING/CONFIRMED booking; otherwise `409 SHOWTIME_HAS_BOOKINGS` | No edit | UC-M01 5b |
| MC-22 | Pause sale (UC-M07) | `product_stocks.sale_paused` per cinema; a combo is unavailable at a cinema while any of its products is paused there (online and POS) | Per-combo flag | Stock is per product; one switch hides every combo using it |
| MC-23 | Stock history | `inventory_transactions` row for every manual change (receipt, adjustment, write-off) with actor and reason, and for sales/returns from bookings and counter orders (actor = seller or system, reference = booking/order code) | Only manual moves | "Every stock change has a recorded reason and actor" |
| MC-24 | Cinema feedback (UC-M12) | New `cinema_feedback` (rating 1–5, category SERVICE/FACILITY/CLEANLINESS/OTHER, content) from customers with a confirmed booking at that cinema; manager responds, resolves, marks a facility incident, reports abuse (→ admin queue) or hides temporarily (→ admin confirms or restores). Movie reviews are left as they are | Attach cinema to movie reviews | Movie reviews are not about a cinema |
| MC-25 | Report period presets | Today / this week (Mon–Sun) / this month / custom, cinema calendar (Asia/Ho_Chi_Minh), by showtime start, max 92 days | Booking date | Same basis as the existing cinema report |
| MC-26 | Employee accounts | Manager creates POS_STAFF / TICKET_CHECKER accounts with an initial password (≥ 8 chars) they hand over; role limited to those two; email unique across users; cannot touch users of other cinemas, admins or managers | Invite emails | Uses the existing auth (argon2, login) unchanged |
| MC-27 | Weekly shifts | `staff_shifts (user, date, slot MORNING/AFTERNOON/EVENING)`, unique per user/date/slot; informative (does not gate login) | Gate POS by shift | "kiểm soát đúng quyền thao tác theo ca trực" read conservatively: suspension gates access; shift gating would lock staff out on schedule mistakes. Logged as a limitation |
| MC-28 | Cleaning time | `SHOWTIME_CLEANUP_MINUTES` validated 15–20 at startup (default 15); `endsAt = start + duration + cleaning` and the exclusion constraint compares those ranges | Per-room cleaning time | UC-M01 formula "15–20 phút"; one cinema-wide value is the existing design |
| MC-29 | Copying a day (UC-M01 3a) | `POST …/showtimes/copy {fromDate, toDates ≤ 14, skipConflicts?, dryRun?}` copies the SCHEDULED showtimes of the day (room, movie, audio, special flag, wall-clock time) after checking every copy against the schedule and the other copies, under the locks of every room involved; any problem → 409 with the list and nothing created, unless `skipConflicts` | Copy a whole week template | "Hệ thống cảnh báo trước khi lưu hàng loạt": the batch is checked before anything is written |
| MC-30 | Nearest free slot (UC-M01 5a) | On an overlap the 409 (and the preview) carries `suggestedStartsAt`: the start closest to the requested one, on the same cinema day and in the future, at which the room is free for the full length (film + cleaning), on a 5-minute grid; `null` when the day is full | Several suggestions | One clear proposal; the manager can preview others |
| MC-31 | Room closing period | With `until`, only showtimes starting before it block the closing (MC-17); without `until`, every showtime still to come does. The status is not reverted automatically at `until`: the manager reopens the room | Auto reopen job | No hidden state change; `until` is informative |
| MC-32 | Order of work | Backend + integration tests of each UC are committed first; the manager web screens are then built for all UCs in one pass over the manager area, before the final report | Page per UC immediately | Keeps the unattended run committing stable API milestones; the web is still required for "complete" (MASTER_PROMPT) and is tracked per UC as "web pending" |
| MC-33 | Reassignment format rule (UC-M02) | Same room format always required (with or without bookings); without any booking the seats are re-created from the new layout (any capacity) at today's prices; with bookings, every seat a booking ever referenced is mapped by label (`showtime_seats.seat_id` updated, `booking_seats`/`tickets` follow by ON UPDATE CASCADE, tickets codes and paid prices unchanged), HELD/SOLD seats need the same seat type; showtime-specific incidents of the old room are resolved | Allow a format change without bookings | The showtime was advertised and priced for its format |
| MC-34 | Customer notification of a changed booking | Outbox event `booking.changed` (ROOM_CHANGED / REFUNDED / EXCHANGED) in the same transaction, delivered in-app by the worker; not for counter (POS) bookings whose owner is the seller. No email template (MC-18 said email: reduced to in-app, listed as a limitation) | Email too | Reuses the existing reliable outbox; an email template is a follow-up |
| MC-35 | Occupancy | `soldCount / seatCount` (BLOCKED seats count as seats); high demand when > 0.8 and not started; the additional-showtime proposal is the nearest free start (same day, 5-min grid) over all ACTIVE rooms of the cinema, advisory only | Count HELD seats | Held seats may expire |
| MC-36 | Combo stock on refund | Combos are handed out with the tickets; a refund before the start and before any check-in returns the booking's CONSUMED units to the cinema stock (CONSUMED → RELEASED, once); after the start or a check-in nothing is returned | Track hand-out per combo | No hand-out record exists; "nếu chưa xuất" read as "not yet used" |
| MC-37 | Voucher on refund | A voucher used by a refunded booking stays CONSUMED (not given back) | Release it | No value given back without a business rule; logged as a limitation |
| MC-38 | Refund amount | Always the full amount of the booking's SUCCESS payment (no partial refunds); a counter payment is marked REFUNDED at once (money handed back by the approving manager/staff), a gateway payment goes to REFUND_REQUIRED and appears in the admin payments queue (existing D2 flow: refund at the gateway, then mark REFUNDED) | Partial refunds | Matches the use case (hoàn vé) and never simulates a gateway refund |
| MC-39 | Manager one-step refund | `POST …/refunds` = request + approval in one transaction (manager looked the booking up); a pending request of the same booking is closed as REJECTED "superseded" | Force the two steps | UC-M04 "hoặc Quản lý tự tra cứu đơn hàng" |
| MC-40 | Exchange scope and price (UC-M05) | The whole booking is exchanged (one new seat per ticket), PIN required (dry run without); new seats keep the audience of the old seat they replace (paired in order), online bookings take the member price; old value = total − combos; Δ > 0 collected CASH/CARD_POS on the new booking, Δ ≤ 0 kept; combos lines copied to the new booking (stock stays with the old) | Partial exchange | One clear rule; no value lost or created |
| MC-14b | Reports with exchanges (amends MC-14) | Revenue sums CONFIRMED and EXCHANGED bookings (dashboard, sales report, cinema report); the new booking's total is only what it collected, so revenue = old payment + Δ. Booking and ticket counts include CONFIRMED only. In the sales report the carried value appears in the discount column of the new booking | Rewrite the old booking | Never edits history; totals stay exact |
| MC-41 | First print vs reprint (UC-M06) | The first print of a booking's tickets stays free (UC-S03) and sets `print_count` to 1; any further print answers 409 REPRINT_NEEDS_APPROVAL and goes through `POST /staff/bookings/:id/reprint` with the cinema manager's email + PIN and a reason; a reprint is refused (409 TICKET_CHECKED_IN with the time) when any ticket of the booking was scanned. The QR stays the ticket's own signed code | Reprint only unscanned tickets of a partly scanned booking | Conservative: a partly used booking is handled by the manager in person |
| MC-42 | Special discount (UC-M06) | Optional `managerDiscount {amount, reason, managerEmail, managerPin}` on the POS checkout; approved before the transaction, ≤ the amount to pay (422 DISCOUNT_TOO_LARGE), added to `bookings.discount`, audited `pos.discount_approved` with the approver | Percentage discounts | Compatible with the existing totals; no new pricing concept |

## 4. Data model added (see migrations for the exact SQL)

Filled in as each phase lands; see `multi-cinema-progress.md` for the file list.

- `20261212100000_cinema_ops_foundation`: `cinema_staff`, `users.manager_pin_hash`, `audit_logs.cinema_id`.
- `20261212110000_staff_shifts`: enum `shift_slot`, `staff_shifts` (composite FK to `cinema_staff`).
- `20261212120000_showtime_ops`: enum `showtime_audio` + `showtimes.audio`; enum `room_status` + `rooms.status / status_reason / status_until` with CHECK.
- `20261212130000_seat_maintenance_guard`: trigger `showtime_seats_keep_maintenance` (MC-16).
- `20261212140000_refund_requests`: `booking_status` + REFUNDED, EXCHANGED; enums `refund_status`, `refund_reason`, `refund_method`; `refund_requests` with decision/exception CHECKs and partial unique indexes.
- `20261212150000_booking_exchanges`: `booking_exchanges` (old/new unique, value CHECKs, payment iff collected).
- `20261212160000_ticket_reprints`: `tickets.print_count` (CHECK ≥ 0), `ticket_reprints`.
