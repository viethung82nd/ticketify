-- Simple scheduling (docs/implementation/simple-scheduling.md). Expand-only; old rows keep their meaning.
-- - movies.schedule_open: only the admin opens a movie for new showtimes. A movie that already has a
--   showtime (any status) starts open; one that never had any starts locked. Locking never touches
--   existing showtimes or tickets.
-- - showtimes.ads_minutes: ads/trailers before the film; starts_at (on the ticket) is the ads start.
--   NULL = created before this migration: read as 15 for the film start, but its stored ends_at is
--   kept as it is, so no range grows and no overlap appears silently.
-- - cinemas.closing_minutes: closing time as minutes after 00:00 of the cinema day (1440 = midnight,
--   1500 = 01:00 the next morning); the bulk preview warns about a film ending later.
--
-- Undo: ALTER TABLE "movies" DROP COLUMN "schedule_open";
--   ALTER TABLE "showtimes" DROP COLUMN "ads_minutes";
--   ALTER TABLE "cinemas" DROP COLUMN "closing_minutes";

ALTER TABLE "movies" ADD COLUMN "schedule_open" BOOLEAN NOT NULL DEFAULT false;
UPDATE "movies" m SET "schedule_open" = true
WHERE EXISTS (SELECT 1 FROM "showtimes" s WHERE s."movie_id" = m."id");

ALTER TABLE "showtimes" ADD COLUMN "ads_minutes" INTEGER;
ALTER TABLE "showtimes" ADD CONSTRAINT "showtimes_ads_minutes_check"
  CHECK ("ads_minutes" IS NULL OR "ads_minutes" BETWEEN 0 AND 60);

ALTER TABLE "cinemas" ADD COLUMN "closing_minutes" INTEGER NOT NULL DEFAULT 1440;
ALTER TABLE "cinemas" ADD CONSTRAINT "cinemas_closing_minutes_check"
  CHECK ("closing_minutes" BETWEEN 600 AND 1800);
