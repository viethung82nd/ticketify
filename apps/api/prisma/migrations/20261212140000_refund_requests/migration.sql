-- UC-M04 refunds approved by a cinema manager; UC-M05 exchanges (decisions MC-8 to MC-12,
-- docs/implementation/multi-cinema-architecture.md).
--
-- A booking is never deleted or rewritten: it moves to REFUNDED (money going back) or EXCHANGED
-- (replaced by a new booking, UC-M05), and the request row records who asked, who approved with
-- their PIN, why, how the money goes back and whether the cancellation policy was overridden.
--
-- Undo: DROP TABLE "refund_requests"; DROP TYPE "refund_status", "refund_reason", "refund_method";
-- (enum values cannot be removed from booking_status without recreating the type).

ALTER TYPE "booking_status" ADD VALUE 'REFUNDED';
ALTER TYPE "booking_status" ADD VALUE 'EXCHANGED';

CREATE TYPE "refund_status" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');
CREATE TYPE "refund_reason" AS ENUM ('CUSTOMER_CANCEL', 'TECHNICAL_FAULT', 'POS_MISTAKE', 'OTHER');
-- COUNTER: cash or card reversal at the counter (counter bookings only, MC-12).
-- PROVIDER: the gateway payment goes to REFUND_REQUIRED for an admin to refund and mark (MC-9).
-- NONE: nothing was paid (fully discounted booking).
CREATE TYPE "refund_method" AS ENUM ('COUNTER', 'PROVIDER', 'NONE');

CREATE TABLE "refund_requests" (
    "id" UUID NOT NULL,
    "cinema_id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "status" "refund_status" NOT NULL DEFAULT 'PENDING',
    "reason" "refund_reason" NOT NULL,
    "note" TEXT,
    "requested_by_id" UUID NOT NULL,
    "requested_at" TIMESTAMPTZ(3) NOT NULL,
    "decided_by_id" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "decision_note" TEXT,
    "method" "refund_method",
    "amount" INTEGER,
    "payment_id" UUID,
    "policy_exception" BOOLEAN NOT NULL DEFAULT false,
    "exception_reason" TEXT,
    "points_reversed" INTEGER NOT NULL DEFAULT 0,
    "stock_returned" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "refund_requests_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "refund_requests_amount_check" CHECK ("amount" IS NULL OR "amount" >= 0),
    CONSTRAINT "refund_requests_decision_check" CHECK (
      ("status" = 'PENDING' AND "decided_by_id" IS NULL AND "decided_at" IS NULL)
      OR ("status" = 'REJECTED' AND "decided_at" IS NOT NULL)
      OR ("status" = 'APPROVED' AND "decided_by_id" IS NOT NULL AND "decided_at" IS NOT NULL
          AND "method" IS NOT NULL AND "amount" IS NOT NULL)),
    CONSTRAINT "refund_requests_exception_check" CHECK (
      NOT "policy_exception" OR "exception_reason" IS NOT NULL OR "reason" = 'TECHNICAL_FAULT')
);

-- One open request per booking; one approved refund per booking.
CREATE UNIQUE INDEX "refund_requests_one_pending" ON "refund_requests"("booking_id") WHERE "status" = 'PENDING';
CREATE UNIQUE INDEX "refund_requests_one_approved" ON "refund_requests"("booking_id") WHERE "status" = 'APPROVED';
CREATE INDEX "refund_requests_cinema_id_status_requested_at_idx" ON "refund_requests"("cinema_id", "status", "requested_at");

ALTER TABLE "refund_requests" ADD CONSTRAINT "refund_requests_cinema_id_fkey" FOREIGN KEY ("cinema_id") REFERENCES "cinemas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "refund_requests" ADD CONSTRAINT "refund_requests_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "refund_requests" ADD CONSTRAINT "refund_requests_requested_by_id_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "refund_requests" ADD CONSTRAINT "refund_requests_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "refund_requests" ADD CONSTRAINT "refund_requests_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
