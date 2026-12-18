-- UC-M10 roster with real hours: shift templates per cinema, assignments with their start and end
-- instants and a status (a cancelled assignment is kept, never deleted), and the counter shift
-- (pos_shifts) remembers the assignment it was opened from. A POS_STAFF opens a till only inside
-- an ACTIVE assignment (replaces MC-27 "informative only").
--
-- Times are on the cinema wall clock, Asia/Ho_Chi_Minh (CINEMA_TZ). An end_time not after
-- start_time ends on the next day. Existing staff_shifts rows keep their day; their slot maps to
-- the default template of the same meaning (MORNING Sáng, AFTERNOON Chiều, EVENING Tối).
--
-- Undo (loses templates, cancellations and the till links):
--   ALTER TABLE "pos_shifts" DROP COLUMN "shift_assignment_id";
--   CREATE TYPE "shift_slot" AS ENUM ('MORNING', 'AFTERNOON', 'EVENING');
--   DELETE FROM "staff_shifts" WHERE "status" = 'CANCELLED';
--   ALTER TABLE "staff_shifts" ADD COLUMN "slot" "shift_slot";
--   UPDATE "staff_shifts" s SET "slot" = (CASE t."name" WHEN 'Sáng' THEN 'MORNING'
--     WHEN 'Chiều' THEN 'AFTERNOON' ELSE 'EVENING' END)::"shift_slot"
--     FROM "shift_templates" t WHERE t."id" = s."shift_id";
--   ALTER TABLE "staff_shifts" ALTER COLUMN "slot" SET NOT NULL, DROP COLUMN "shift_id",
--     DROP COLUMN "start_at", DROP COLUMN "end_at", DROP COLUMN "status",
--     DROP COLUMN "cancelled_by_id", DROP COLUMN "cancelled_at";
--   CREATE UNIQUE INDEX "staff_shifts_user_id_date_slot_key" ON "staff_shifts"("user_id", "date", "slot");
--   DROP TRIGGER "cinemas_default_shift_templates" ON "cinemas";
--   DROP FUNCTION "cinema_default_shift_templates"(); DROP TABLE "shift_templates";
--   DROP TYPE "shift_assignment_status";

CREATE TYPE "shift_assignment_status" AS ENUM ('ACTIVE', 'CANCELLED');

CREATE TABLE "shift_templates" (
    "id" UUID NOT NULL,
    "cinema_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "start_time" TIME(0) NOT NULL,
    "end_time" TIME(0) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shift_templates_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "shift_templates_hours_check" CHECK ("start_time" <> "end_time")
);
CREATE UNIQUE INDEX "shift_templates_cinema_id_name_key" ON "shift_templates"("cinema_id", "name");
ALTER TABLE "shift_templates" ADD CONSTRAINT "shift_templates_cinema_id_fkey"
  FOREIGN KEY ("cinema_id") REFERENCES "cinemas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Every cinema, existing or created later (admin, seed, tests), starts with the three usual shifts.
CREATE FUNCTION "cinema_default_shift_templates"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "shift_templates" ("id", "cinema_id", "name", "start_time", "end_time")
  VALUES (gen_random_uuid(), NEW."id", 'Sáng', '08:00', '14:00'),
         (gen_random_uuid(), NEW."id", 'Chiều', '14:00', '20:00'),
         (gen_random_uuid(), NEW."id", 'Tối', '18:00', '01:00');
  RETURN NEW;
END $$;
CREATE TRIGGER "cinemas_default_shift_templates" AFTER INSERT ON "cinemas"
  FOR EACH ROW EXECUTE FUNCTION "cinema_default_shift_templates"();
INSERT INTO "shift_templates" ("id", "cinema_id", "name", "start_time", "end_time")
SELECT gen_random_uuid(), c."id", t."name", t."start_time"::time, t."end_time"::time
FROM "cinemas" c
CROSS JOIN (VALUES ('Sáng', '08:00', '14:00'), ('Chiều', '14:00', '20:00'), ('Tối', '18:00', '01:00'))
  AS t("name", "start_time", "end_time");

ALTER TABLE "staff_shifts"
  ADD COLUMN "shift_id" UUID,
  ADD COLUMN "start_at" TIMESTAMPTZ(3),
  ADD COLUMN "end_at" TIMESTAMPTZ(3),
  ADD COLUMN "status" "shift_assignment_status" NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN "cancelled_by_id" UUID,
  ADD COLUMN "cancelled_at" TIMESTAMPTZ(3);

UPDATE "staff_shifts" s
SET "shift_id" = t."id",
    "start_at" = (s."date" + t."start_time") AT TIME ZONE 'Asia/Ho_Chi_Minh',
    "end_at" = (s."date" + t."end_time"
      + CASE WHEN t."end_time" > t."start_time" THEN interval '0' ELSE interval '1 day' END)
      AT TIME ZONE 'Asia/Ho_Chi_Minh'
FROM "shift_templates" t
WHERE t."cinema_id" = s."cinema_id"
  AND t."name" = CASE s."slot" WHEN 'MORNING' THEN 'Sáng' WHEN 'AFTERNOON' THEN 'Chiều' ELSE 'Tối' END;

ALTER TABLE "staff_shifts"
  ALTER COLUMN "shift_id" SET NOT NULL,
  ALTER COLUMN "start_at" SET NOT NULL,
  ALTER COLUMN "end_at" SET NOT NULL,
  DROP COLUMN "slot",
  ADD CONSTRAINT "staff_shifts_window_check" CHECK ("end_at" > "start_at"),
  ADD CONSTRAINT "staff_shifts_cancelled_check"
    CHECK (("status" = 'CANCELLED') = ("cancelled_at" IS NOT NULL));
DROP TYPE "shift_slot";

-- One ACTIVE row per (employee, day, template); cancelled ones pile up beside it as history.
CREATE UNIQUE INDEX "staff_shifts_active_key" ON "staff_shifts"("user_id", "date", "shift_id")
  WHERE "status" = 'ACTIVE';
CREATE INDEX "staff_shifts_user_id_start_at_idx" ON "staff_shifts"("user_id", "start_at");
ALTER TABLE "staff_shifts" ADD CONSTRAINT "staff_shifts_shift_id_fkey"
  FOREIGN KEY ("shift_id") REFERENCES "shift_templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "staff_shifts" ADD CONSTRAINT "staff_shifts_cancelled_by_id_fkey"
  FOREIGN KEY ("cancelled_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "pos_shifts" ADD COLUMN "shift_assignment_id" UUID;
CREATE INDEX "pos_shifts_shift_assignment_id_idx" ON "pos_shifts"("shift_assignment_id");
ALTER TABLE "pos_shifts" ADD CONSTRAINT "pos_shifts_shift_assignment_id_fkey"
  FOREIGN KEY ("shift_assignment_id") REFERENCES "staff_shifts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
