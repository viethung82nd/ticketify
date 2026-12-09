-- Ticket surcharge per movie (ROADMAP C.3c): a blockbuster can cost a fixed amount more on every
-- seat, on top of whatever the price rules or the seat_prices table say, so the admin does not
-- copy every rule for it. Added to price and member_price when a showtime is created and locked in
-- with them; changing it later never reprices a showtime.
--
-- Expand only: one column with a default; every existing movie has no surcharge.
--
-- Rollback: ALTER TABLE "movies" DROP COLUMN "ticket_surcharge";

ALTER TABLE "movies" ADD COLUMN "ticket_surcharge" INTEGER NOT NULL DEFAULT 0;

-- Hand-written constraint (prisma/README.md)
ALTER TABLE "movies" ADD CONSTRAINT "movies_ticket_surcharge_check"
  CHECK ("ticket_surcharge" BETWEEN 0 AND 500000);
