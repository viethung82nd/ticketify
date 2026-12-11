-- UC-M10: weekly shifts of a cinema's staff (morning, afternoon, evening). Expand-only.
-- The composite FK to cinema_staff (user_id, cinema_id) means a shift is always at the cinema the
-- employee works for; moving or removing the employee removes their planned shifts with it.
--
-- Undo: DROP TABLE "staff_shifts"; DROP TYPE "shift_slot";

CREATE TYPE "shift_slot" AS ENUM ('MORNING', 'AFTERNOON', 'EVENING');

CREATE TABLE "staff_shifts" (
    "id" UUID NOT NULL,
    "cinema_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "slot" "shift_slot" NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staff_shifts_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "staff_shifts_user_id_date_slot_key" ON "staff_shifts"("user_id", "date", "slot");
CREATE INDEX "staff_shifts_cinema_id_date_idx" ON "staff_shifts"("cinema_id", "date");
ALTER TABLE "staff_shifts" ADD CONSTRAINT "staff_shifts_user_id_cinema_id_fkey"
  FOREIGN KEY ("user_id", "cinema_id") REFERENCES "cinema_staff"("user_id", "cinema_id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "staff_shifts" ADD CONSTRAINT "staff_shifts_created_by_id_fkey"
  FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
