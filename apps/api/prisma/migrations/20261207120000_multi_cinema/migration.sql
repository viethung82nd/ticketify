-- Multi-cinema (docs/MULTI_CINEMA.md, 12/2026). Supersedes D1 "one cinema, scope = rooms".
--
-- Every room now belongs to exactly one cinema. Showtimes and bookings reach their cinema through
-- the room (bookings -> showtimes -> rooms -> cinemas), so no booking row stores a cinema id a
-- client could choose. A room never moves to another cinema once it has a showtime (trigger
-- rooms_cinema_fixed), which keeps that path stable for historical bookings.
--
-- Existing data: one cinema, code MAIN, is created ACTIVE and every existing room is put in it, so
-- the booking flow keeps working as before. It has no manager until an admin assigns one.
--
-- Rollback (only after every room is back in one cinema with unique names):
--   DROP TRIGGER rooms_cinema_fixed ON rooms; DROP FUNCTION rooms_cinema_fixed();
--   DROP INDEX rooms_cinema_id_name_key; CREATE UNIQUE INDEX rooms_name_key ON rooms(name);
--   ALTER TABLE rooms DROP COLUMN cinema_id; DROP TABLE cinema_managers; DROP TABLE cinemas;
--   DROP TYPE cinema_status;

-- CreateEnum
CREATE TYPE "cinema_status" AS ENUM ('ACTIVE', 'INACTIVE');

-- CreateTable
CREATE TABLE "cinemas" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "phone" TEXT,
    "email" TEXT,
    "status" "cinema_status" NOT NULL DEFAULT 'INACTIVE',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cinemas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cinema_managers" (
    "id" UUID NOT NULL,
    "cinema_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "assigned_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "unassigned_at" TIMESTAMPTZ(3),

    CONSTRAINT "cinema_managers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "cinemas_code_key" ON "cinemas"("code");

-- CreateIndex
CREATE INDEX "cinema_managers_cinema_id_assigned_at_idx" ON "cinema_managers"("cinema_id", "assigned_at");

-- CreateIndex
CREATE INDEX "cinema_managers_user_id_idx" ON "cinema_managers"("user_id");

-- AddForeignKey
ALTER TABLE "cinema_managers" ADD CONSTRAINT "cinema_managers_cinema_id_fkey" FOREIGN KEY ("cinema_id") REFERENCES "cinemas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cinema_managers" ADD CONSTRAINT "cinema_managers_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill: the cinema every existing room is in. The address is for the admin to fill in.
INSERT INTO "cinemas" ("id", "code", "name", "address", "status")
VALUES (gen_random_uuid(), 'MAIN', 'Ticketify', 'Chưa cập nhật địa chỉ', 'ACTIVE');

-- AlterTable: expand, backfill, then contract (NOT NULL) in the same transaction.
ALTER TABLE "rooms" ADD COLUMN "cinema_id" UUID;
UPDATE "rooms" SET "cinema_id" = (SELECT "id" FROM "cinemas" WHERE "code" = 'MAIN');
ALTER TABLE "rooms" ALTER COLUMN "cinema_id" SET NOT NULL;

-- Room names were unique platform-wide; now within a cinema.
DROP INDEX "rooms_name_key";
CREATE UNIQUE INDEX "rooms_cinema_id_name_key" ON "rooms"("cinema_id", "name");

-- AddForeignKey
ALTER TABLE "rooms" ADD CONSTRAINT "rooms_cinema_id_fkey" FOREIGN KEY ("cinema_id") REFERENCES "cinemas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Hand-written (prisma/README.md) ─────────────────────────────────────────────

ALTER TABLE "cinemas" ADD CONSTRAINT "cinemas_code_check" CHECK ("code" ~ '^[A-Z0-9-]{2,20}$');

-- At most one active manager per cinema: also rules out the same user twice.
CREATE UNIQUE INDEX "cinema_managers_one_active" ON "cinema_managers"("cinema_id")
  WHERE "unassigned_at" IS NULL;

ALTER TABLE "cinema_managers" ADD CONSTRAINT "cinema_managers_period_check"
  CHECK ("unassigned_at" IS NULL OR "unassigned_at" >= "assigned_at");

-- A room that has (or had) a showtime keeps its cinema: its bookings are traced through it.
CREATE FUNCTION rooms_cinema_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.cinema_id IS DISTINCT FROM OLD.cinema_id
     AND EXISTS (SELECT 1 FROM showtimes WHERE room_id = OLD.id) THEN
    RAISE EXCEPTION 'room % has showtimes and cannot move to another cinema', OLD.id
      USING ERRCODE = 'check_violation', CONSTRAINT = 'rooms_cinema_fixed';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER rooms_cinema_fixed BEFORE UPDATE OF cinema_id ON rooms
  FOR EACH ROW EXECUTE FUNCTION rooms_cinema_fixed();
