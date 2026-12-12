-- UC-M01 / UC-M03 (docs/implementation/multi-cinema-architecture.md MC-17, MC-19). Expand-only:
-- every existing showtime is SUBTITLED and every existing room ACTIVE, which is what they were.
--
-- Undo: ALTER TABLE "showtimes" DROP COLUMN "audio"; DROP TYPE "showtime_audio";
--       ALTER TABLE "rooms" DROP COLUMN "status", DROP COLUMN "status_reason",
--         DROP COLUMN "status_until"; DROP TYPE "room_status";

-- MC-19: subtitles or dubbing of a showtime (the format is the room's).
CREATE TYPE "showtime_audio" AS ENUM ('SUBTITLED', 'DUBBED', 'ORIGINAL');
ALTER TABLE "showtimes" ADD COLUMN "audio" "showtime_audio" NOT NULL DEFAULT 'SUBTITLED';

-- UC-M03: a room out of use takes no new showtime. INACTIVE and MAINTENANCE carry a reason;
-- status_until is the expected end of a maintenance (informative, nothing reopens it by itself).
CREATE TYPE "room_status" AS ENUM ('ACTIVE', 'INACTIVE', 'MAINTENANCE');
ALTER TABLE "rooms" ADD COLUMN "status" "room_status" NOT NULL DEFAULT 'ACTIVE';
ALTER TABLE "rooms" ADD COLUMN "status_reason" TEXT;
ALTER TABLE "rooms" ADD COLUMN "status_until" TIMESTAMPTZ(3);
ALTER TABLE "rooms" ADD CONSTRAINT "rooms_status_check" CHECK (
  ("status" = 'ACTIVE' AND "status_reason" IS NULL AND "status_until" IS NULL)
  OR ("status" <> 'ACTIVE' AND "status_reason" IS NOT NULL)
);
