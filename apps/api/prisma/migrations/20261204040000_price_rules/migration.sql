-- Price rules (UC-A06, docs/USE_CASES_PLAN.md, 12/2026).
--
-- A rule prices one seat when a showtime is created. It matches on room format, seat type, day
-- type and time slot (NULL = any value) and applies on the cinema days [valid_from, valid_to]
-- (valid_to NULL = open-ended). Among matching rules the highest priority wins, then the most
-- specific one; with no match the seat_prices table (seat type × day type) still decides. The
-- result is copied into showtime_seats.price as before, so editing rules never reprices a showtime
-- that exists or a booking that was paid.
--
-- Expand only: one enum, one table. The previous application version never reads it.
--
-- Rollback: DROP TABLE "price_rules"; DROP FUNCTION "price_rule_conditions";
--   DROP TYPE "time_slot";

-- CreateEnum
CREATE TYPE "time_slot" AS ENUM ('MORNING', 'AFTERNOON', 'PRIME', 'LATE_NIGHT');

-- CreateTable
CREATE TABLE "price_rules" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "room_format" "room_format",
    "seat_type" "seat_type",
    "day_type" "day_type",
    "time_slot" "time_slot",
    "price" INTEGER NOT NULL,
    "priority" INTEGER NOT NULL DEFAULT 0,
    "valid_from" DATE NOT NULL,
    "valid_to" DATE,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "price_rules_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "price_rules_is_active_valid_from_idx" ON "price_rules"("is_active", "valid_from");

-- Hand-written constraints (prisma/README.md)
ALTER TABLE "price_rules"
  ADD CONSTRAINT "price_rules_price_check" CHECK ("price" > 0),
  ADD CONSTRAINT "price_rules_valid_range_check"
    CHECK ("valid_to" IS NULL OR "valid_to" >= "valid_from");

-- Two active rules with the same conditions and the same priority must not apply on the same
-- day: the winner would be arbitrary. NULL conditions are compared as the value '*'.
--
-- An enum-to-text cast is only STABLE (a label can be renamed with ALTER TYPE ... RENAME VALUE),
-- and an index expression must be IMMUTABLE, so the key is built by a function declared
-- IMMUTABLE. Renaming a value of these enums therefore needs this constraint dropped and
-- recreated in the same migration.
CREATE FUNCTION "price_rule_conditions"(
  "room_format" "room_format", "seat_type" "seat_type", "day_type" "day_type",
  "time_slot" "time_slot"
) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT COALESCE($1::text, '*') || '|' || COALESCE($2::text, '*') || '|' ||
         COALESCE($3::text, '*') || '|' || COALESCE($4::text, '*')
$$;

ALTER TABLE "price_rules" ADD CONSTRAINT "price_rules_no_overlap" EXCLUDE USING gist (
  "price_rule_conditions"("room_format", "seat_type", "day_type", "time_slot") WITH =,
  "priority" WITH =,
  daterange("valid_from", "valid_to", '[]') WITH &&
) WHERE ("is_active");
