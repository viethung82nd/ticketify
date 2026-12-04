-- Movie reviews (UC-C06, docs/USE_CASES_PLAN.md, 12/2026).
--
-- One review per user per movie (unique), editable. A review whose text hits the banned-word
-- list is PENDING until an admin shows it; an admin can also HIDE one. Only VISIBLE reviews
-- count: movies.review_count and movies.rating_total are recomputed in the transaction that
-- changes a review, under the movie row lock, so the average (rating_total / review_count) is
-- exact and never drifts.
--
-- Expand only: new enum and table, two defaulted columns.
--
-- Rollback: DROP TABLE "reviews"; DROP TYPE "review_status";
--   ALTER TABLE "movies" DROP COLUMN "review_count", DROP COLUMN "rating_total";

-- CreateEnum
CREATE TYPE "review_status" AS ENUM ('VISIBLE', 'PENDING', 'HIDDEN');

-- AlterTable
ALTER TABLE "movies" ADD COLUMN     "rating_total" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "review_count" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "reviews" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "movie_id" UUID NOT NULL,
    "rating" INTEGER NOT NULL,
    "content" TEXT,
    "status" "review_status" NOT NULL DEFAULT 'VISIBLE',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reviews_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "reviews_movie_id_status_created_at_idx" ON "reviews"("movie_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "reviews_status_created_at_idx" ON "reviews"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "reviews_user_id_movie_id_key" ON "reviews"("user_id", "movie_id");

-- AddForeignKey
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_movie_id_fkey" FOREIGN KEY ("movie_id") REFERENCES "movies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hand-written (prisma/README.md).
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_rating_check" CHECK ("rating" BETWEEN 1 AND 5);
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_content_check"
  CHECK ("content" IS NULL OR char_length("content") <= 2000);
ALTER TABLE "movies" ADD CONSTRAINT "movies_rating_check"
  CHECK ("review_count" >= 0 AND "rating_total" BETWEEN "review_count" AND 5 * "review_count");
