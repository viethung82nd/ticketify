-- Movie details for the catalog use case (UC-A03, docs/USE_CASES_PLAN.md, 12/2026).
--
-- Expand only: nullable columns (cast defaults to an empty list) and two CHECKs that every row
-- already satisfies (the API has always required a duration of at least 1 minute, and no row has
-- an end date yet).
--
-- Rollback:
--   ALTER TABLE "movies" DROP CONSTRAINT "movies_duration_check",
--     DROP CONSTRAINT "movies_date_range_check", DROP COLUMN "director", DROP COLUMN "cast",
--     DROP COLUMN "language", DROP COLUMN "subtitle", DROP COLUMN "trailer_url",
--     DROP COLUMN "end_date";

-- AlterTable
ALTER TABLE "movies"
  ADD COLUMN "director" TEXT,
  ADD COLUMN "cast" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "language" TEXT,
  ADD COLUMN "subtitle" TEXT,
  ADD COLUMN "trailer_url" TEXT,
  ADD COLUMN "end_date" DATE;

-- Hand-written constraints (prisma/README.md)
ALTER TABLE "movies"
  ADD CONSTRAINT "movies_duration_check" CHECK ("duration" > 0),
  ADD CONSTRAINT "movies_date_range_check" CHECK ("end_date" IS NULL OR "end_date" >= "release_date");
