# ERD — Ticketify database

Physical schema after all migrations (table and column names as they exist in PostgreSQL).
Source of truth: [`apps/api/prisma/schema.prisma`](../../apps/api/prisma/schema.prisma) + the raw-SQL migration
described in [`apps/api/prisma/README.md`](../../apps/api/prisma/README.md).

> This file is checked by `apps/api/test/integration/schema/erd.int-spec.ts`: every table and column of the
> migrated database must appear here, and nothing else. Update it together with the schema.

Conventions: `PK` primary key, `FK` foreign key, `UK` unique. All instants are `timestamptz` (UTC), money is `int` (VND), ids are UUIDv7.

```mermaid
erDiagram
    users ||--o{ refresh_tokens : "owns"
    refresh_tokens |o--o| refresh_tokens : "replaced_by"
    users ||--o{ bookings : "places"
    users ||--o{ notifications : "receives"
    users |o--o{ tickets : "checks in"
    users |o--o{ audit_logs : "acts"
    users |o--o{ bookings : "resolved review of"

    movies ||--o{ movie_genres : ""
    genres ||--o{ movie_genres : ""
    movies ||--o{ showtimes : "screened in"
    movies ||--o{ reviews : "reviewed in"
    users ||--o{ reviews : "writes"
    cinemas ||--o{ rooms : "has"
    cinemas ||--o{ cinema_managers : "managed by"
    users ||--o{ cinema_managers : "manages"
    cinemas ||--o{ cinema_staff : "employs"
    users ||--o| cinema_staff : "works at"
    cinema_staff ||--o{ staff_shifts : "plans"
    cinemas ||--o{ shift_templates : "has"
    shift_templates ||--o{ staff_shifts : "worked as"
    staff_shifts |o--o{ pos_shifts : "opened in"
    cinemas ||--o{ counters : "has"
    counters |o--o{ pos_shifts : "opened at"
    bookings ||--o{ refund_requests : "UC-M04"
    cinemas ||--o{ refund_requests : ""
    payments |o--o{ refund_requests : "the payment refunded"
    bookings ||--o| booking_exchanges : "old (EXCHANGED)"
    bookings ||--o| booking_exchanges : "new (CONFIRMED)"
    tickets ||--o{ ticket_reprints : "UC-M06"
    product_stocks ||--o{ inventory_transactions : "UC-M07 history"
    pos_shifts ||--o{ payments : "UC-M08 counter money"
    pos_shifts ||--o{ concession_orders : "UC-M08"
    pos_shifts ||--o{ refund_requests : "UC-M08 cash out"
    bookings ||--o| cinema_feedback : "UC-M12"
    rooms ||--o{ seats : "contains"
    users ||--o{ staff_room_scopes : "TICKET_CHECKER may act in"
    rooms ||--o{ staff_room_scopes : ""
    rooms ||--o{ showtimes : "hosts"
    rooms ||--o{ seat_incidents : "broken seats"
    seats ||--o{ seat_incidents : ""
    showtimes |o--o{ seat_incidents : "one showtime or the whole room"
    users ||--o{ concession_orders : "sold at the counter"
    concession_orders ||--o{ concession_order_items : "snapshot"
    combos ||--o{ concession_order_items : ""

    showtimes ||--o{ showtime_seats : "has"
    seats ||--o{ showtime_seats : "per showtime"
    bookings |o--o{ showtime_seats : "holds / owns"
    showtimes ||--o{ bookings : "for"

    bookings ||--o{ booking_seats : "seat history"
    showtime_seats ||--o{ booking_seats : ""
    bookings ||--o{ booking_combos : "snapshot"
    combos ||--o{ booking_combos : ""
    combos ||--o{ combo_items : "made of"
    products ||--o{ combo_items : ""
    products ||--o{ product_stocks : "stock per cinema"
    cinemas ||--o{ product_stocks : ""
    cinemas ||--o{ concession_orders : "snacks sold there"
    cinemas |o--o{ price_rules : "only at this cinema"
    bookings ||--o{ booking_stock_reservations : "holds stock"
    products ||--o{ booking_stock_reservations : ""
    bookings ||--o{ tickets : "issues"
    showtime_seats ||--o{ tickets : ""
    bookings ||--o{ payments : "attempts"
    payments |o--o{ sepay_transactions : "transfers naming it"
    users |o--o{ reconciliation_batches : "imports"
    reconciliation_batches ||--o{ reconciliation_lines : "verdicts"
    payments |o--o{ reconciliation_lines : "checked by"

    vouchers ||--o{ voucher_usages : "used by"
    bookings ||--o| voucher_usages : "applies"
    users ||--o{ voucher_usages : "uses"
    users ||--o{ loyalty_point_ledger : "points"
    bookings |o--o{ loyalty_point_ledger : "earned by"
    users ||--o{ email_otps : "email change"

    users {
        uuid id PK
        text email UK
        text password_hash "argon2id"
        text full_name
        text phone "nullable"
        role role "USER | ADMIN | STAFF | CINEMA_MANAGER | POS_STAFF | TICKET_CHECKER"
        timestamptz locked_at "nullable; set = no sign-in, no refresh"
        text locked_reason "nullable, CHECK set with locked_at"
        timestamptz terms_accepted_at "nullable"
        uuid favorite_cinema_id FK "nullable, cinemas ON DELETE SET NULL"
        text manager_pin_hash "nullable, argon2id of the 6-digit approval PIN (MC-5)"
        date date_of_birth "nullable"
        member_tier tier "MEMBER | VIP | VVIP, never down"
        int lifetime_spend "CHECK >= 0"
        int points_balance "CHECK >= 0"
        timestamptz created_at
        timestamptz updated_at
    }

    cinemas {
        uuid id PK
        text code UK "CHECK ^[A-Z0-9-]{2,20}$"
        text name
        text address
        text city "default TP. Hồ Chí Minh"
        text phone "nullable"
        text email "nullable"
        cinema_status status "ACTIVE | INACTIVE (no new bookings)"
        int closing_minutes "minutes after 00:00 of the cinema day, default 1440, CHECK 600..1800"
        int overtime_grace_minutes "default 30, CHECK 0..240; a till sells until its shift's end + this (back-to-back assignments chain)"
        int max_daily_shift_hours "default 12, CHECK 1..24; most rostered hours per employee per date"
        boolean is_demo "made by the demo tools (docs/development/demo.md); public only with DEMO_MODE"
        timestamptz created_at
        timestamptz updated_at
    }

    counters {
        uuid id PK
        uuid cinema_id FK "UK (cinema_id, code); ON DELETE CASCADE"
        text code "Q01, Q02 (trigger on cinemas inserts both); CHECK ^[A-Z0-9-]{1,10}$"
        text name
        boolean is_active "never deleted, only switched off"
        timestamptz created_at
    }

    cinema_managers {
        uuid id PK
        uuid cinema_id FK "partial UK while unassigned_at IS NULL: one active manager"
        uuid user_id FK "a CINEMA_MANAGER"
        timestamptz assigned_at
        timestamptz unassigned_at "nullable; set = replaced or removed, row kept"
    }

    cinema_staff {
        uuid user_id PK,FK "a POS_STAFF or TICKET_CHECKER: one cinema each (MC-3)"
        uuid cinema_id FK "index"
        uuid assigned_by_id FK "nullable, users ON DELETE SET NULL"
        timestamptz assigned_at
    }

    shift_templates {
        uuid id PK
        uuid cinema_id FK "UK (cinema_id, name); ON DELETE CASCADE"
        text name "Sáng, Chiều, Tối (trigger on cinemas inserts these three)"
        time start_time "cinema wall clock"
        time end_time "CHECK <> start_time; not after start_time = next day"
        boolean is_active
        int min_counter_staff "default 1, CHECK 0..20; POS_STAFF the shift needs (grid warning only), 0 = none"
        timestamptz created_at
    }

    staff_shifts {
        uuid id PK
        uuid cinema_id FK "(user_id, cinema_id) → cinema_staff: always the employee's cinema"
        uuid user_id FK "partial UK (user_id, date, shift_id) WHERE ACTIVE"
        date date "cinema day the shift starts on; index (cinema_id, date)"
        uuid shift_id FK "shift_templates, RESTRICT"
        timestamptz start_at "date + start_time; index (user_id, start_at)"
        timestamptz end_at "CHECK > start_at"
        shift_assignment_status status "ACTIVE | CANCELLED; never deleted by the roster"
        uuid created_by_id FK "nullable, users ON DELETE SET NULL"
        timestamptz created_at
        uuid cancelled_by_id FK "nullable, users ON DELETE SET NULL"
        timestamptz cancelled_at "CHECK set exactly when CANCELLED"
    }

    refund_requests {
        uuid id PK
        uuid pos_shift_id FK "nullable; UC-M08 till a counter refund came out of (cash: a till at a counter)"
        uuid cinema_id FK "the booking's cinema, never the client's"
        uuid booking_id FK "one PENDING and one APPROVED per booking (partial UK)"
        refund_status status "PENDING | APPROVED | REJECTED"
        refund_reason reason "CUSTOMER_CANCEL | TECHNICAL_FAULT | POS_MISTAKE | OTHER"
        text note
        uuid requested_by_id FK
        timestamptz requested_at
        uuid decided_by_id FK "approver (PIN) or rejecter"
        timestamptz decided_at
        text decision_note
        refund_method method "COUNTER | PROVIDER | NONE"
        int amount "CHECK >= 0"
        uuid payment_id FK
        boolean policy_exception "after the start / check-in without TECHNICAL_FAULT"
        text exception_reason
        int points_reversed
        boolean stock_returned
    }

    booking_exchanges {
        uuid id PK
        uuid cinema_id FK
        uuid old_booking_id FK "UK; becomes EXCHANGED, tickets VOID"
        uuid new_booking_id FK "UK; CONFIRMED, total = collected"
        int old_value "paid for the old seats"
        int new_value "new seats, same audiences"
        int delta "CHECK = new_value - old_value"
        int collected "CHECK = GREATEST(delta, 0)"
        uuid payment_id FK "CASH / CARD_POS on the new booking; NULL iff collected = 0"
        uuid approved_by_id FK "manager (PIN)"
        text orphan_override_reason
        timestamptz created_at
    }

    ticket_reprints {
        uuid id PK
        uuid ticket_id FK "never CHECKED_IN when reprinted"
        uuid booking_id FK
        uuid cinema_id FK
        uuid requested_by_id FK "POS staff"
        uuid approved_by_id FK "manager (email + PIN)"
        text reason
        timestamptz created_at
    }

    staff_room_scopes {
        uuid user_id PK,FK
        uuid room_id PK,FK
        timestamptz created_at
    }

    seat_incidents {
        uuid id PK
        uuid room_id FK
        uuid seat_id FK
        uuid showtime_id FK "nullable = whole room"
        text reason "CHECK 1..500 chars"
        uuid opened_by_id FK
        uuid resolved_by_id FK "nullable"
        timestamptz resolved_at "nullable; partial UK(seat, showtime) while open"
        timestamptz created_at
    }

    concession_orders {
        uuid id PK
        uuid pos_shift_id FK "nullable; UC-M08 counter till (must be OPEN)"
        text code UK
        uuid staff_id FK "UK(staff_id, idempotency_key)"
        uuid cinema_id FK "whose stock the order took"
        text idempotency_key
        text request_hash
        payment_provider method "CASH | CARD_POS (CHECK)"
        int total
        int cash_received "CASH only, >= total (CHECK)"
        timestamptz created_at
    }

    concession_order_items {
        uuid id PK
        uuid order_id FK
        uuid combo_id FK
        text combo_name
        int unit_price
        int quantity "CHECK > 0"
    }

    loyalty_point_ledger {
        uuid id PK
        uuid user_id FK
        int delta "CHECK <> 0"
        loyalty_reason reason "EARN | REDEEM | REFUND | EXPIRE | ADJUST"
        uuid booking_id FK "nullable; one EARN per booking (partial UK)"
        timestamptz expires_at "nullable"
        timestamptz created_at
    }

    email_otps {
        uuid id PK
        uuid user_id FK
        text new_email
        text code_hash "sha256(id:code)"
        int attempts "CHECK >= 0"
        timestamptz expires_at
        timestamptz consumed_at "nullable"
        timestamptz created_at
    }

    refresh_tokens {
        uuid id PK
        uuid user_id FK
        text token_hash UK
        timestamptz expires_at
        timestamptz revoked_at "nullable"
        uuid replaced_by_id FK,UK "nullable, rotation chain"
        timestamptz created_at
    }

    movies {
        uuid id PK
        text title
        text original_title "nullable, original-language title"
        text slug UK
        text synopsis "nullable, plot summary"
        int duration "minutes, CHECK > 0"
        text poster_key "nullable, object storage key"
        text backdrop_key "nullable, object storage key"
        age_rating age_rating "P | K | T13 | T16 | T18 | C"
        date release_date
        date end_date "nullable, CHECK >= release_date"
        text director "nullable"
        text_array cast "default empty"
        text language "nullable"
        text subtitle "nullable"
        text trailer_url "nullable, https YouTube or Vimeo"
        int ticket_surcharge "VND per seat, added at showtime creation, CHECK 0..500000"
        movie_status status "COMING_SOON | NOW_SHOWING | ENDED"
        boolean schedule_open "only ADMIN switches; locked = no new showtime"
        int tmdb_id UK "nullable, TMDB movie id of an imported movie"
        timestamptz created_at
        int review_count "VISIBLE reviews; CHECK movies_rating_check"
        int rating_total "sum of their ratings; average = total / count"
        timestamptz updated_at
    }

    reviews {
        uuid id PK
        uuid user_id FK "UK (user_id, movie_id)"
        uuid movie_id FK
        int rating "CHECK 1–5"
        text content "nullable, <= 2000 chars"
        review_status status "VISIBLE | PENDING | HIDDEN"
        timestamptz created_at
        timestamptz updated_at
    }

    genres {
        uuid id PK
        text name UK
        text slug UK
    }

    movie_genres {
        uuid movie_id PK,FK
        uuid genre_id PK,FK
    }

    rooms {
        uuid id PK
        uuid cinema_id FK "never changes once the room has a showtime (trigger)"
        text name "UK(cinema_id, name)"
        int rows
        int cols
        room_format format "F2D | F3D | IMAX | F4DX, default F2D"
        room_status status "ACTIVE | INACTIVE | MAINTENANCE (UC-M03)"
        text status_reason "required unless ACTIVE (CHECK)"
        timestamptz status_until "expected end of maintenance"
        timestamptz created_at
        timestamptz updated_at
    }

    seats {
        uuid id PK
        uuid room_id FK "UK(room_id, row, number)"
        text row "A, B, ..."
        int number
        seat_type type "STANDARD | VIP | COUPLE"
        int couple_group "nullable, pairs couple seats"
        boolean is_active
        timestamptz created_at
        timestamptz updated_at
    }

    showtimes {
        uuid id PK
        uuid movie_id FK
        uuid room_id FK "EXCLUDE overlap per room unless CANCELLED"
        timestamptz starts_at
        timestamptz ends_at "CHECK ends_at > starts_at"
        showtime_status status "SCHEDULED | CANCELLED"
        boolean is_special "no member price, no voucher"
        showtime_audio audio "SUBTITLED | DUBBED | ORIGINAL (UC-M01)"
        int ads_minutes "nullable (old rows read 15), CHECK 0..60"
        timestamptz created_at
        timestamptz updated_at
    }

    seat_prices {
        uuid id PK
        seat_type seat_type "UK(seat_type, day_type)"
        day_type day_type "WEEKDAY | WEEKEND | HOLIDAY"
        int price
        timestamptz created_at
        timestamptz updated_at
    }

    holidays {
        uuid id PK
        date date UK "cinema-local date"
    }

    price_rules {
        uuid id PK
        text name
        uuid cinema_id FK "nullable = every cinema"
        smallint day_of_week "0 = Sunday … 6 = Saturday, CHECK 0..6, nullable = any"
        boolean members_only "prices member_price only"
        room_format room_format "nullable = any"
        seat_type seat_type "nullable = any"
        day_type day_type "nullable = any"
        time_slot time_slot "MORNING | AFTERNOON | PRIME | LATE_NIGHT, nullable = any"
        int price "CHECK > 0"
        int priority "higher wins"
        date valid_from
        date valid_to "nullable = open-ended"
        boolean is_active
        timestamptz created_at
        timestamptz updated_at
    }

    combos {
        uuid id PK
        text name
        text description "nullable"
        int price
        text image_key "nullable"
        combo_category category "COMBO | DRINK | SNACK"
        boolean is_active
        timestamptz created_at
        timestamptz updated_at
    }

    products {
        uuid id PK
        text name UK
        boolean is_active
        timestamptz created_at
        timestamptz updated_at
    }

    product_stocks {
        uuid product_id PK,FK "ON DELETE CASCADE"
        uuid cinema_id PK,FK "ON DELETE RESTRICT"
        int quantity "CHECK >= 0; units left to sell there; no row = 0"
        boolean sale_paused "UC-M07: hidden from sale at this cinema"
        int min_quantity "UC-M07: low-stock level; CHECK >= 0"
        timestamptz updated_at
    }

    cinema_feedback {
        uuid id PK
        uuid cinema_id FK "the booking's cinema"
        uuid user_id FK "author = booking owner"
        uuid booking_id FK,UK "one per booking"
        int rating "CHECK 1..5"
        feedback_category category "SERVICE | FACILITY | CLEANLINESS | OTHER"
        text content
        feedback_status status "OPEN | RESPONDED | RESOLVED"
        feedback_visibility visibility "VISIBLE | HIDE_REQUESTED | HIDDEN"
        text response "nullable; with responded_by_id and responded_at (CHECK)"
        uuid responded_by_id FK "nullable"
        timestamptz responded_at "nullable"
        uuid resolved_by_id FK "nullable; required when RESOLVED"
        timestamptz resolved_at "nullable"
        boolean facility_incident
        text incident_note "nullable"
        uuid reported_by_id FK "nullable"
        timestamptz reported_at "nullable"
        text report_reason "nullable"
        text hide_reason "required unless VISIBLE (CHECK)"
        uuid moderated_by_id FK "nullable, platform admin"
        timestamptz moderated_at "nullable"
        text moderation_note "nullable"
        timestamptz created_at
        timestamptz updated_at
    }

    pos_shifts {
        uuid id PK
        uuid cinema_id FK
        uuid staff_id FK "UK(staff_id) WHERE status = OPEN"
        pos_shift_status status "OPEN | CLOSE_REQUESTED | CLOSED"
        int opening_float "CHECK >= 0"
        timestamptz opened_at
        timestamptz close_requested_at "nullable"
        timestamptz closed_at "nullable"
        uuid closed_by_id FK "nullable, the approving manager"
        int cash_sales "nullable, stored at closing"
        int card_sales "nullable"
        int cash_refunds "nullable"
        int cash_system "nullable; float + cash sales - cash refunds"
        int cash_actual "nullable; counted, CHECK >= 0"
        int diff "nullable; = cash_actual - cash_system"
        text explanation "required when diff <> 0 (CHECK)"
        jsonb denominations "nullable, counted notes"
        int handover_cash "nullable; the seller's count when ending the shift"
        int handover_expected "nullable; cash_system at that moment"
        int handover_variance "nullable; = handover_cash - handover_expected (CHECK)"
        text handover_note "nullable"
        uuid shift_assignment_id FK "nullable; staff_shifts a POS_STAFF opened it in, SET NULL"
        uuid counter_id FK "nullable (older tills, card refund/exchange ones); UK(counter_id) WHERE OPEN or CLOSE_REQUESTED"
    }

    inventory_transactions {
        uuid id PK
        bigint seq "order within one instant"
        uuid cinema_id FK
        uuid product_id FK "ON DELETE CASCADE"
        inventory_txn_type type "RECEIPT | ADJUSTMENT | WRITE_OFF | SALE | RETURN"
        int quantity "signed; CHECK <> 0"
        int balance_after
        text reason "nullable"
        uuid actor_id FK "nullable = system"
        text reference "nullable"
        timestamptz created_at "written by trigger product_stocks_history"
    }

    combo_items {
        uuid combo_id PK,FK "ON DELETE CASCADE"
        uuid product_id PK,FK "ON DELETE RESTRICT"
        int quantity "CHECK > 0"
    }

    booking_stock_reservations {
        uuid id PK
        uuid booking_id FK
        uuid product_id FK
        int quantity "CHECK > 0"
        stock_reservation_status status "RESERVED | CONSUMED | RELEASED"
        timestamptz created_at
        timestamptz updated_at
    }

    showtime_seats {
        uuid showtime_id PK,FK
        uuid seat_id PK,FK
        showtime_seat_status status "AVAILABLE | HELD | SOLD | BLOCKED (CHECKs)"
        uuid booking_id FK "nullable; NULL iff AVAILABLE"
        timestamptz held_until "required when HELD"
        int price "locked at showtime creation; the counter's"
        int member_price "nullable = same as price; online (members), CHECK > 0"
        seat_type seat_type "copied from seats on insert (trigger), CHECK NOT NULL"
        int couple_group "nullable, copied from seats on insert"
    }

    bookings {
        uuid id PK
        text code UK
        uuid user_id FK "UK(user_id, idempotency_key)"
        uuid showtime_id FK
        booking_status status "PENDING | CONFIRMED | NEEDS_REVIEW | EXPIRED | REFUNDED | EXCHANGED"
        sales_channel channel "WEB | POS | KIOSK, default WEB"
        text customer_phone "nullable; walk-in customer at the counter"
        int subtotal
        int discount
        int manager_discount "UC-M06 part of discount, CHECK 0..discount"
        int total
        timestamptz expires_at "created + HOLD_TTL"
        timestamptz hold_until "expires_at + PAYMENT_GRACE"
        text idempotency_key
        text request_hash
        timestamptz confirmed_at "nullable"
        timestamptz email_sent_at "nullable"
        timestamptz review_resolved_at "nullable, admin handled it (3.8)"
        uuid review_resolved_by FK "nullable"
        timestamptz created_at
        timestamptz updated_at
    }

    booking_seats {
        uuid id PK
        uuid booking_id FK "UK(booking_id, seat_id)"
        uuid showtime_id FK
        uuid seat_id FK
        int price
        audience audience "ADULT | STUDENT | CHILD_SENIOR, default ADULT"
        int audience_discount "CHECK 0..price"
    }

    booking_combos {
        uuid id PK
        uuid booking_id FK
        uuid combo_id FK
        text combo_name "snapshot"
        int unit_price "snapshot"
        int quantity
    }

    tickets {
        uuid id PK
        uuid booking_id FK
        uuid showtime_id FK "UK(showtime_id, seat_id) WHERE status <> VOID"
        uuid seat_id FK
        text code UK
        ticket_status status "ISSUED | CHECKED_IN | VOID"
        timestamptz checked_in_at "nullable"
        uuid checked_in_by_id FK "nullable, staff user"
        int print_count "UC-M06: paper copies; CHECK >= 0"
        timestamptz created_at
        timestamptz updated_at
    }

    payments {
        uuid id PK
        uuid booking_id FK "UK(booking_id) WHERE status = SUCCESS"
        uuid pos_shift_id FK "nullable; UC-M08 counter till (must be OPEN)"
        payment_provider provider "SEPAY | CASH | CARD_POS (VNPAY, MOMO: legacy rows only)"
        text txn_ref UK "payment code (SePay) | counter code"
        int amount
        payment_status status "PENDING | SUCCESS | FAILED | EXPIRED | REFUND_REQUIRED | REFUNDED"
        text vnp_transaction_no UK "nullable, legacy VNPay rows"
        text provider_transaction_id "nullable, UK(provider, provider_transaction_id)"
        text provider_request_id UK "nullable, legacy MoMo rows"
        text pay_url "nullable, legacy MoMo rows"
        text bank_code "nullable"
        text response_code "nullable"
        jsonb raw_payload "nullable"
        timestamptz processed_at "nullable"
        timestamptz reconciled_at "nullable, first exact statement match, never cleared"
        timestamptz created_at
        timestamptz updated_at
    }

    reconciliation_batches {
        uuid id PK
        payment_provider provider
        text file_hash UK "SHA-256 of provider + normalized CSV: one import per file"
        text file_name "nullable"
        uuid imported_by FK "nullable, SET NULL"
        timestamptz period_from "first paid_at of the statement"
        timestamptz period_to "last paid_at; CHECK period_from <= period_to"
        int line_count "CHECK = sum of the four counts"
        int reconciled_count
        int missing_in_system_count
        int missing_in_statement_count
        int amount_mismatch_count
        timestamptz created_at "index"
    }

    reconciliation_lines {
        uuid id PK
        uuid batch_id FK "index (batch_id, status), CASCADE"
        reconciliation_line_status status "RECONCILED | MISSING_IN_SYSTEM | MISSING_IN_STATEMENT | AMOUNT_MISMATCH"
        int line_no "nullable: null only for MISSING_IN_STATEMENT (CHECK)"
        text provider_transaction_id "nullable"
        int statement_amount "nullable: null only for MISSING_IN_STATEMENT (CHECK)"
        timestamptz paid_at "nullable"
        uuid payment_id FK "nullable only for MISSING_IN_SYSTEM (CHECK), index"
        int system_amount "nullable"
    }

    sepay_transactions {
        uuid id PK
        bigint sepay_id UK "SePay webhook id, same on every retry"
        uuid payment_id FK "nullable, the payment its code named"
        sepay_transaction_outcome outcome "SETTLED | OUTGOING | WRONG_ACCOUNT | NO_REFERENCE | UNKNOWN_REFERENCE | AMOUNT_MISMATCH | DUPLICATE_TRANSFER"
        text transfer_type "in | out"
        bigint transfer_amount ">= 0"
        text account_number
        text sub_account "nullable, VA"
        text code "nullable, SePay-extracted code"
        text reference "nullable, our payment code"
        text content "nullable"
        text reference_code "nullable, bank reference"
        text gateway "nullable, bank name"
        text transaction_date "nullable, as sent"
        jsonb raw_payload
        timestamptz received_at
    }

    outbox_events {
        uuid id PK
        text type
        text aggregate_id
        jsonb payload
        outbox_status status "index (status, next_retry_at)"
        int attempts
        timestamptz next_retry_at
        timestamptz locked_at "nullable"
        text locked_by "nullable"
        text last_error "nullable"
        timestamptz created_at
    }

    notifications {
        uuid id PK
        uuid user_id FK
        text type
        text title
        text body
        jsonb data "nullable"
        uuid event_id "nullable, unique per user"
        timestamptz read_at "nullable"
        timestamptz created_at
    }

    audit_logs {
        uuid id PK
        uuid actor_id FK "nullable, the admin who acted"
        text action "booking.review_resolved | payment.refunded | user.role_changed | user.rooms_set | user.locked | user.unlocked"
        text entity_type "index (entity_type, entity_id, created_at)"
        text entity_id
        text note "nullable, required by the endpoint"
        jsonb before "nullable"
        jsonb after "nullable"
        uuid cinema_id FK "nullable, the cinema it was about (MC-7); index (cinema_id, created_at)"
        timestamptz created_at "index"
    }

    vouchers {
        uuid id PK
        text code UK "A-Z 0-9, 4-20 chars (CHECK)"
        text description "nullable"
        voucher_discount_type discount_type "PERCENT | FIXED"
        int discount_value "PERCENT 1-100, FIXED VND (CHECK)"
        int max_discount "nullable, PERCENT cap only"
        int min_subtotal "0 = any"
        int usage_limit "nullable = unlimited"
        int per_user_limit "nullable = unlimited"
        timestamptz starts_at
        timestamptz ends_at "CHECK ends_at > starts_at"
        boolean is_active
        timestamptz created_at
        timestamptz updated_at
    }

    voucher_usages {
        uuid id PK
        uuid voucher_id FK "index (voucher_id, status), (voucher_id, user_id, status)"
        uuid user_id FK
        uuid booking_id FK,UK "one voucher per booking"
        voucher_usage_status status "RESERVED | CONSUMED | RELEASED"
        timestamptz created_at
        timestamptz updated_at
    }
```

## Notes

- `showtime_seats` is the **only** place that decides who holds a seat (PLAN section 4); `bookings.hold_until` mirrors `held_until` for the expiry cron.
- `booking_seats` and `tickets` reference `showtime_seats` through the composite key `(showtime_id, seat_id)`.
- `sepay_transactions` has one row per bank transaction SePay reported (deduplicated by `sepay_id`), whether or not it settled a payment: it is the reconciliation record for bank transfers (docs/operations/sepay-setup.md).
- `payments` has one row per payment attempt; `tickets` has one row per seat and is created in the same transaction that confirms the booking.
- `outbox_events` and `notifications` are written by the API and consumed by the worker (phase 4).
- `audit_logs` is append-only: one row per admin action taken by hand (ROADMAP 3.8). `bookings.review_resolved_at` is the current state, the log is the history; marking a NEEDS_REVIEW booking handled changes neither the booking status nor the payment, because refunds are manual.
- `vouchers` has no usage counter: uses are counted from `voucher_usages` (`RESERVED` + `CONSUMED`) under `SELECT … FOR UPDATE` on the voucher (PLAN section 6). A voucher that any booking used cannot be deleted (`ON DELETE RESTRICT`); switch it off instead.
- Counter sales (UC-S01–S06, docs/product/staff.md): a counter booking is an ordinary booking with `channel = POS`, owned by the member of staff who sold it and paid by a `CASH` or `CARD_POS` payment. Snacks sold without a ticket are `concession_orders`; they take the stock of the cinema they are sold at directly. Product stock is counted per cinema in `product_stocks` (ROADMAP C.2): a hold takes it from the cinema of the showtime's room. A `BLOCKED` seat belongs to no booking and has an open `seat_incidents` row; while a room-wide incident (`showtime_id` NULL, UC-M03 long-term maintenance) is open, the trigger `showtime_seats_keep_maintenance` turns any release of that seat back to `BLOCKED`.
