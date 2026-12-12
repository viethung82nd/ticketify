-- UC-M12 (MC-24): customers' feedback about a cinema (not a movie: movie reviews are unchanged).
-- One per booking, from the booking's owner, after the showtime started. The cinema's manager
-- responds, resolves, flags a facility incident, reports abuse to the platform admin, or hides
-- it at once pending the admin's decision (HIDE_REQUESTED → HIDDEN or back to VISIBLE).
--
-- Undo: DROP TABLE cinema_feedback; DROP TYPE feedback_category, feedback_status,
-- feedback_visibility;

CREATE TYPE "feedback_category" AS ENUM ('SERVICE', 'FACILITY', 'CLEANLINESS', 'OTHER');
CREATE TYPE "feedback_status" AS ENUM ('OPEN', 'RESPONDED', 'RESOLVED');
CREATE TYPE "feedback_visibility" AS ENUM ('VISIBLE', 'HIDE_REQUESTED', 'HIDDEN');

CREATE TABLE "cinema_feedback" (
    "id" UUID NOT NULL,
    "cinema_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "rating" INTEGER NOT NULL,
    "category" "feedback_category" NOT NULL,
    "content" TEXT NOT NULL,
    "status" "feedback_status" NOT NULL DEFAULT 'OPEN',
    "visibility" "feedback_visibility" NOT NULL DEFAULT 'VISIBLE',
    "response" TEXT,
    "responded_by_id" UUID,
    "responded_at" TIMESTAMPTZ(3),
    "resolved_by_id" UUID,
    "resolved_at" TIMESTAMPTZ(3),
    "facility_incident" BOOLEAN NOT NULL DEFAULT false,
    "incident_note" TEXT,
    "reported_by_id" UUID,
    "reported_at" TIMESTAMPTZ(3),
    "report_reason" TEXT,
    "hide_reason" TEXT,
    "moderated_by_id" UUID,
    "moderated_at" TIMESTAMPTZ(3),
    "moderation_note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "cinema_feedback_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "cinema_feedback_rating_check" CHECK ("rating" BETWEEN 1 AND 5),
    CONSTRAINT "cinema_feedback_response_check" CHECK (
        ("response" IS NULL) = ("responded_by_id" IS NULL) AND ("response" IS NULL) = ("responded_at" IS NULL)),
    CONSTRAINT "cinema_feedback_resolved_check" CHECK (
        "status" <> 'RESOLVED' OR ("resolved_by_id" IS NOT NULL AND "resolved_at" IS NOT NULL)),
    CONSTRAINT "cinema_feedback_hide_check" CHECK ("visibility" = 'VISIBLE' OR "hide_reason" IS NOT NULL)
);

CREATE UNIQUE INDEX "cinema_feedback_booking_id_key" ON "cinema_feedback"("booking_id");
CREATE INDEX "cinema_feedback_cinema_id_rating_created_at_idx" ON "cinema_feedback"("cinema_id", "rating", "created_at");
CREATE INDEX "cinema_feedback_user_id_idx" ON "cinema_feedback"("user_id");

ALTER TABLE "cinema_feedback" ADD CONSTRAINT "cinema_feedback_cinema_id_fkey" FOREIGN KEY ("cinema_id") REFERENCES "cinemas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "cinema_feedback" ADD CONSTRAINT "cinema_feedback_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "cinema_feedback" ADD CONSTRAINT "cinema_feedback_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "cinema_feedback" ADD CONSTRAINT "cinema_feedback_responded_by_id_fkey" FOREIGN KEY ("responded_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "cinema_feedback" ADD CONSTRAINT "cinema_feedback_resolved_by_id_fkey" FOREIGN KEY ("resolved_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "cinema_feedback" ADD CONSTRAINT "cinema_feedback_reported_by_id_fkey" FOREIGN KEY ("reported_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "cinema_feedback" ADD CONSTRAINT "cinema_feedback_moderated_by_id_fkey" FOREIGN KEY ("moderated_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
