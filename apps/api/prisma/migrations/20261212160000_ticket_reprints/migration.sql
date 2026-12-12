-- UC-M06: paper tickets printed once at the counter; every further print needs a manager's
-- approval (PIN) and is recorded with who asked, who approved and why. The QR is the ticket's own
-- signed code, so a reprint never creates a second valid ticket: the first scan wins.
--
-- Undo: DROP TABLE "ticket_reprints"; ALTER TABLE "tickets" DROP COLUMN "print_count";

ALTER TABLE "tickets" ADD COLUMN "print_count" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_print_count_check" CHECK ("print_count" >= 0);

CREATE TABLE "ticket_reprints" (
    "id" UUID NOT NULL,
    "ticket_id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "cinema_id" UUID NOT NULL,
    "requested_by_id" UUID NOT NULL,
    "approved_by_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ticket_reprints_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ticket_reprints_ticket_id_idx" ON "ticket_reprints"("ticket_id");
CREATE INDEX "ticket_reprints_cinema_id_created_at_idx" ON "ticket_reprints"("cinema_id", "created_at");

ALTER TABLE "ticket_reprints" ADD CONSTRAINT "ticket_reprints_ticket_id_fkey" FOREIGN KEY ("ticket_id") REFERENCES "tickets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ticket_reprints" ADD CONSTRAINT "ticket_reprints_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ticket_reprints" ADD CONSTRAINT "ticket_reprints_cinema_id_fkey" FOREIGN KEY ("cinema_id") REFERENCES "cinemas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ticket_reprints" ADD CONSTRAINT "ticket_reprints_requested_by_id_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ticket_reprints" ADD CONSTRAINT "ticket_reprints_approved_by_id_fkey" FOREIGN KEY ("approved_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
