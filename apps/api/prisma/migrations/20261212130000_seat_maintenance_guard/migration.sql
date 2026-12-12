-- UC-M03 (docs/implementation/multi-cinema-architecture.md MC-16): a seat under maintenance is
-- never put back on sale by whatever path releases it. A seat a customer already bought when the
-- maintenance started stays SOLD (never displaced); once that booking is refunded, exchanged or
-- its hold expires, every path sets the seat AVAILABLE, and this trigger turns that into BLOCKED
-- while an open incident (room-wide or for that showtime) still covers the seat. Resolving the
-- incident first (SeatIncidentsService.resolve, RoomOpsService.restore) is what reopens it.
--
-- Undo: DROP TRIGGER "showtime_seats_keep_maintenance" ON "showtime_seats";
--       DROP FUNCTION "showtime_seats_keep_maintenance"();

CREATE FUNCTION "showtime_seats_keep_maintenance"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "seat_incidents" i
    WHERE i."seat_id" = NEW."seat_id"
      AND i."resolved_at" IS NULL
      AND (i."showtime_id" IS NULL OR i."showtime_id" = NEW."showtime_id")
  ) THEN
    NEW."status" := 'BLOCKED';
    NEW."booking_id" := NULL;
    NEW."held_until" := NULL;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "showtime_seats_keep_maintenance"
  BEFORE UPDATE OF "status" ON "showtime_seats"
  FOR EACH ROW
  WHEN (NEW."status" = 'AVAILABLE' AND OLD."status" <> 'AVAILABLE')
  EXECUTE FUNCTION "showtime_seats_keep_maintenance"();
