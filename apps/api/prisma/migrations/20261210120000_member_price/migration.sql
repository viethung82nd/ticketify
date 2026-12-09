-- Member prices (ROADMAP C.3b). A price rule can be for members only; every online buyer is signed
-- in, so the member price is what the website charges, and the counter (POS) and kiosk keep the
-- general price. When a showtime is created each seat now locks two prices: price (rules that are
-- not members-only, or the seat_prices table) and member_price (every rule), NULL when the two are
-- the same. Holds read the one of their channel.
--
-- Expand only for the tables: a column with a default and a nullable column; existing rules stay
-- for everyone and existing showtimes keep one price. The no-overlap key gains the new condition,
-- so the constraint and its key function are replaced (as in 20261210110000).
--
-- Rollback: ALTER TABLE "price_rules" DROP CONSTRAINT "price_rules_no_overlap"; DROP FUNCTION
--   "price_rule_conditions"(uuid, smallint, "room_format", "seat_type", "day_type", "time_slot",
--   boolean); recreate the six-argument function and the constraint from 20261210110000;
--   ALTER TABLE "price_rules" DROP COLUMN "members_only";
--   ALTER TABLE "showtime_seats" DROP COLUMN "member_price";

ALTER TABLE "price_rules" ADD COLUMN "members_only" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "showtime_seats" ADD COLUMN "member_price" INTEGER;

-- Hand-written constraint (prisma/README.md)
ALTER TABLE "showtime_seats" ADD CONSTRAINT "showtime_seats_member_price_check"
  CHECK ("member_price" IS NULL OR "member_price" > 0);

ALTER TABLE "price_rules" DROP CONSTRAINT "price_rules_no_overlap";
DROP FUNCTION "price_rule_conditions"(uuid, smallint, "room_format", "seat_type", "day_type",
  "time_slot");

CREATE FUNCTION "price_rule_conditions"(
  "cinema_id" uuid, "day_of_week" smallint, "room_format" "room_format", "seat_type" "seat_type",
  "day_type" "day_type", "time_slot" "time_slot", "members_only" boolean
) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT COALESCE($1::text, '*') || '|' || COALESCE($2::text, '*') || '|' ||
         COALESCE($3::text, '*') || '|' || COALESCE($4::text, '*') || '|' ||
         COALESCE($5::text, '*') || '|' || COALESCE($6::text, '*') || '|' || $7::text
$$;

ALTER TABLE "price_rules" ADD CONSTRAINT "price_rules_no_overlap" EXCLUDE USING gist (
  "price_rule_conditions"("cinema_id", "day_of_week", "room_format", "seat_type", "day_type",
                          "time_slot", "members_only") WITH =,
  "priority" WITH =,
  daterange("valid_from", "valid_to", '[]') WITH &&
) WHERE ("is_active");
