-- Users and permissions (UC-A08, docs/USE_CASES_PLAN.md, 12/2026).
--
-- One cinema (D1): a scoped staff member (CINEMA_MANAGER, POS_STAFF, TICKET_CHECKER) acts only
-- on the rooms listed in staff_room_scopes. A locked account (locked_at set) cannot sign in or
-- refresh; its refresh tokens are revoked when it is locked.
--
-- Expand only: one new table, two nullable columns.
--
-- Rollback: DROP TABLE "staff_room_scopes"; ALTER TABLE "users" DROP COLUMN "locked_at",
--   DROP COLUMN "locked_reason";

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "locked_at" TIMESTAMPTZ(3),
ADD COLUMN     "locked_reason" TEXT;

-- CreateTable
CREATE TABLE "staff_room_scopes" (
    "user_id" UUID NOT NULL,
    "room_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staff_room_scopes_pkey" PRIMARY KEY ("user_id","room_id")
);

-- CreateIndex
CREATE INDEX "staff_room_scopes_room_id_idx" ON "staff_room_scopes"("room_id");

-- AddForeignKey
ALTER TABLE "staff_room_scopes" ADD CONSTRAINT "staff_room_scopes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_room_scopes" ADD CONSTRAINT "staff_room_scopes_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hand-written (prisma/README.md): a reason goes with every lock, and only with one.
ALTER TABLE "users" ADD CONSTRAINT "users_lock_check"
  CHECK (("locked_at" IS NULL) = ("locked_reason" IS NULL));
