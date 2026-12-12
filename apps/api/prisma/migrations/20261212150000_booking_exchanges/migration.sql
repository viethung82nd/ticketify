-- UC-M05 (MC-13): an exchange never edits the paid booking. The old booking becomes EXCHANGED
-- (tickets VOID, seats released), a new CONFIRMED booking holds the new seats and new tickets, and
-- this row links them with the values, the difference and the counter payment that collected it.
--
-- Undo: DROP TABLE "booking_exchanges";

CREATE TABLE "booking_exchanges" (
    "id" UUID NOT NULL,
    "cinema_id" UUID NOT NULL,
    "old_booking_id" UUID NOT NULL,
    "new_booking_id" UUID NOT NULL,
    "old_value" INTEGER NOT NULL,
    "new_value" INTEGER NOT NULL,
    "delta" INTEGER NOT NULL,
    "collected" INTEGER NOT NULL,
    "payment_id" UUID,
    "approved_by_id" UUID NOT NULL,
    "orphan_override_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "booking_exchanges_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "booking_exchanges_values_check" CHECK (
      "old_value" >= 0 AND "new_value" >= 0 AND "delta" = "new_value" - "old_value"
      AND "collected" = GREATEST("delta", 0)),
    CONSTRAINT "booking_exchanges_payment_check" CHECK (("collected" = 0) = ("payment_id" IS NULL))
);

CREATE UNIQUE INDEX "booking_exchanges_old_booking_id_key" ON "booking_exchanges"("old_booking_id");
CREATE UNIQUE INDEX "booking_exchanges_new_booking_id_key" ON "booking_exchanges"("new_booking_id");
CREATE INDEX "booking_exchanges_cinema_id_created_at_idx" ON "booking_exchanges"("cinema_id", "created_at");

ALTER TABLE "booking_exchanges" ADD CONSTRAINT "booking_exchanges_cinema_id_fkey" FOREIGN KEY ("cinema_id") REFERENCES "cinemas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "booking_exchanges" ADD CONSTRAINT "booking_exchanges_old_booking_id_fkey" FOREIGN KEY ("old_booking_id") REFERENCES "bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "booking_exchanges" ADD CONSTRAINT "booking_exchanges_new_booking_id_fkey" FOREIGN KEY ("new_booking_id") REFERENCES "bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "booking_exchanges" ADD CONSTRAINT "booking_exchanges_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "booking_exchanges" ADD CONSTRAINT "booking_exchanges_approved_by_id_fkey" FOREIGN KEY ("approved_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
