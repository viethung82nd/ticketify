-- Counters (quầy) of a cinema, and the counter a till (pos_shifts) is opened at (UC-M08, 12/2026).
-- The cashier picks the counter when opening the till; the roster only says who works when.
-- At most one OPEN till per counter (partial unique index below; the service checks first under
-- the counter's row lock to name who holds it). Tills opened before this migration, and those a
-- refund or an exchange opens by itself for a manager, have no counter (counter_id NULL).
-- Counters are never deleted, only switched off (is_active).
--
-- Every cinema, existing or created later (admin, seed, tests), starts with Q01 and Q02.
--
-- cinemas.overtime_grace_minutes: a till opened from a roster assignment sells normally until the
-- assignment's end_at, with a warning until end_at + grace, and nothing after that (no new sale,
-- refund or exchange); handing the till over stays allowed.
--
-- Undo:
--   DROP INDEX "pos_shifts_counter_id_open_key";
--   ALTER TABLE "pos_shifts" DROP COLUMN "counter_id";
--   DROP TRIGGER "cinemas_default_counters" ON "cinemas";
--   DROP FUNCTION "cinema_default_counters"(); DROP TABLE "counters";
--   ALTER TABLE "cinemas" DROP COLUMN "overtime_grace_minutes";

CREATE TABLE "counters" (
    "id" UUID NOT NULL,
    "cinema_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "counters_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "counters_code_check" CHECK ("code" ~ '^[A-Z0-9-]{1,10}$')
);
CREATE UNIQUE INDEX "counters_cinema_id_code_key" ON "counters"("cinema_id", "code");
ALTER TABLE "counters" ADD CONSTRAINT "counters_cinema_id_fkey"
  FOREIGN KEY ("cinema_id") REFERENCES "cinemas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE FUNCTION "cinema_default_counters"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "counters" ("id", "cinema_id", "code", "name")
  VALUES (gen_random_uuid(), NEW."id", 'Q01', 'Quầy 1'),
         (gen_random_uuid(), NEW."id", 'Q02', 'Quầy 2');
  RETURN NEW;
END $$;
CREATE TRIGGER "cinemas_default_counters" AFTER INSERT ON "cinemas"
  FOR EACH ROW EXECUTE FUNCTION "cinema_default_counters"();
INSERT INTO "counters" ("id", "cinema_id", "code", "name")
SELECT gen_random_uuid(), c."id", q."code", q."name"
FROM "cinemas" c
CROSS JOIN (VALUES ('Q01', 'Quầy 1'), ('Q02', 'Quầy 2')) AS q("code", "name");

ALTER TABLE "pos_shifts" ADD COLUMN "counter_id" UUID;
ALTER TABLE "pos_shifts" ADD CONSTRAINT "pos_shifts_counter_id_fkey"
  FOREIGN KEY ("counter_id") REFERENCES "counters"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- One OPEN till per counter.
CREATE UNIQUE INDEX "pos_shifts_counter_id_open_key" ON "pos_shifts"("counter_id")
  WHERE "status" = 'OPEN';

ALTER TABLE "cinemas"
  ADD COLUMN "overtime_grace_minutes" INTEGER NOT NULL DEFAULT 30,
  ADD CONSTRAINT "cinemas_overtime_grace_minutes_check"
    CHECK ("overtime_grace_minutes" BETWEEN 0 AND 240);
