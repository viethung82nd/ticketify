-- Seat layout snapshot per showtime (UC-A02, docs/USE_CASES_PLAN.md, 12/2026).
--
-- Until now a room's layout was frozen while it had upcoming showtimes (409 ROOM_IN_USE),
-- because the seat map and the couple-pair rule of a showtime read the type and pair from
-- `seats`. Each showtime now keeps its own copy, taken when its ShowtimeSeat rows are inserted,
-- so the room can be edited at any time and only showtimes created afterwards use the new layout.
--
-- Expand only: two nullable columns, backfilled from `seats` (the layout was frozen, so the copy
-- equals what every existing showtime was sold with), a trigger that fills them on every insert
-- (the API, the seed, tests and load-test scripts insert ShowtimeSeat rows without them), and a
-- CHECK that seat_type is never left empty. The previous application version inserts rows
-- without the columns and the trigger fills them, so it keeps working.
--
-- Rollback:
--   DROP TRIGGER "showtime_seats_layout_snapshot" ON "showtime_seats";
--   DROP FUNCTION "showtime_seats_layout_snapshot"();
--   ALTER TABLE "showtime_seats" DROP CONSTRAINT "showtime_seats_seat_type_check",
--     DROP COLUMN "seat_type", DROP COLUMN "couple_group";

-- AlterTable
ALTER TABLE "showtime_seats"
  ADD COLUMN "seat_type" "seat_type",
  ADD COLUMN "couple_group" INTEGER;

-- Backfill
UPDATE "showtime_seats" AS ss
SET "seat_type" = s."type", "couple_group" = s."couple_group"
FROM "seats" AS s
WHERE s."id" = ss."seat_id";

-- Snapshot on insert: a row that does not name its type gets the seat's current type and pair.
CREATE FUNCTION "showtime_seats_layout_snapshot"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."seat_type" IS NULL THEN
    SELECT s."type", s."couple_group" INTO NEW."seat_type", NEW."couple_group"
    FROM "seats" AS s WHERE s."id" = NEW."seat_id";
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "showtime_seats_layout_snapshot"
BEFORE INSERT ON "showtime_seats"
FOR EACH ROW EXECUTE FUNCTION "showtime_seats_layout_snapshot"();

-- Hand-written constraint (prisma/README.md)
ALTER TABLE "showtime_seats"
  ADD CONSTRAINT "showtime_seats_seat_type_check" CHECK ("seat_type" IS NOT NULL);
