-- Price rules per cinema and per day of the week (ROADMAP C.3). Two more conditions, NULL = any:
-- cinema_id (the showtime's room is at that cinema) and day_of_week (0 = Sunday … 6 = Saturday,
-- of the start's cinema day), so a chain can price each cinema on its own and run a cheap Monday.
--
-- Expand only for the table (two nullable columns: every existing rule keeps matching as before).
-- The no-overlap constraint must compare the new conditions too, so its key function is replaced:
-- the constraint is dropped, the function recreated with six arguments, the constraint added again.
--
-- Rollback: ALTER TABLE "price_rules" DROP CONSTRAINT "price_rules_no_overlap";
--   DROP FUNCTION "price_rule_conditions"(uuid, smallint, "room_format", "seat_type", "day_type",
--   "time_slot"); recreate the four-argument function and the constraint from the
--   20261204040000_price_rules migration; ALTER TABLE "price_rules" DROP COLUMN "cinema_id",
--   DROP COLUMN "day_of_week";

ALTER TABLE "price_rules" ADD COLUMN "cinema_id" UUID, ADD COLUMN "day_of_week" SMALLINT;

CREATE INDEX "price_rules_cinema_id_idx" ON "price_rules"("cinema_id");
ALTER TABLE "price_rules" ADD CONSTRAINT "price_rules_cinema_id_fkey" FOREIGN KEY ("cinema_id") REFERENCES "cinemas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Hand-written constraint (prisma/README.md)
ALTER TABLE "price_rules" ADD CONSTRAINT "price_rules_day_of_week_check"
  CHECK ("day_of_week" IS NULL OR "day_of_week" BETWEEN 0 AND 6);

-- Same key as before with the two new conditions in front; NULL is still '*'.
ALTER TABLE "price_rules" DROP CONSTRAINT "price_rules_no_overlap";
DROP FUNCTION "price_rule_conditions"("room_format", "seat_type", "day_type", "time_slot");

CREATE FUNCTION "price_rule_conditions"(
  "cinema_id" uuid, "day_of_week" smallint, "room_format" "room_format", "seat_type" "seat_type",
  "day_type" "day_type", "time_slot" "time_slot"
) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT COALESCE($1::text, '*') || '|' || COALESCE($2::text, '*') || '|' ||
         COALESCE($3::text, '*') || '|' || COALESCE($4::text, '*') || '|' ||
         COALESCE($5::text, '*') || '|' || COALESCE($6::text, '*')
$$;

ALTER TABLE "price_rules" ADD CONSTRAINT "price_rules_no_overlap" EXCLUDE USING gist (
  "price_rule_conditions"("cinema_id", "day_of_week", "room_format", "seat_type", "day_type",
                          "time_slot") WITH =,
  "priority" WITH =,
  daterange("valid_from", "valid_to", '[]') WITH &&
) WHERE ("is_active");
